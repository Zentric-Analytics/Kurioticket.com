import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import type { ApplicationSource } from "@/lib/application-source";
import { customerPageProvenance, essentialAccountAuditPurpose, optionalAnalyticsPurpose } from "@/lib/activityTrackingContract";
import { journeyEventKey, type JourneyObservedResult } from "@/lib/search-journey";
import { getPublicEnvironment, withEnvironmentMetadata } from "@/lib/stagingSafety";
import { matchesInteractionSearch } from "@/lib/verifiedInteractionSearch";
import { hasSavedFlightDetailsPublication } from "@/services/savedFlightResultPublication";
import { savedMutationReceiptMatchesSearch } from "@/services/savedMutationSearchScope";
import { hasSavedSearchResultPublication, hasUnfinishedSavedSearchResultPublication, savedSearchResultPublicationVertical } from "@/services/savedSearchResultPublication";
import { lockConsentedVisitor } from "@/services/visitorActivityIdentity";

const receiptLifetimeMs = 5 * 60_000;
const pendingLimit = 16;
const transactionBounds = { maxWait: 400, timeout: 2_000 };

type Product = "FLIGHT" | "HOTEL" | "CAR";
type Action = "saved_item_confirmed" | "saved_item_removed";
type Environment = ReturnType<typeof getPublicEnvironment>;
type Database = Pick<PrismaClient, "$transaction">;
type Actor = { userId: string; visitorId: string; accountSessionId: string };
type Observed = { applicationSource: string; platform: string | null; observedResult?: Prisma.InputJsonValue };
type ConfirmedInteraction = {
  mutationReceipt: string;
  eventId: string;
  requestId: string;
  action: Action;
  product: Product;
  resultId: string;
  applicationSource?: ApplicationSource;
  platform: string;
  observedResult?: JourneyObservedResult;
};

const metadataRecord = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value)
  ? value as Record<string, unknown> : {};

function eventType(action: Action) {
  return action === "saved_item_confirmed" ? "RESULT_SAVED" : "RESULT_UNSAVED";
}

async function readAudit(tx: Prisma.TransactionClient, id: string, actor: Actor, requestId: string, environment: Environment, now: Date) {
  const command = await tx.savedMutationCommand.findUnique({ where: { auditId: id }, select: {
    key: true, userId: true, accountSessionId: true, environment: true, expiresAt: true,
  } });
  if (!command || command.userId !== actor.userId || command.accountSessionId !== actor.accountSessionId
    || command.environment !== environment || command.expiresAt <= now) return null;
  if (!savedMutationReceiptMatchesSearch({ key: command.key, userId: actor.userId,
    accountSessionId: actor.accountSessionId, environment }, id, requestId)) return null;
  const audit = await tx.analyticsEvent.findUnique({ where: { id }, select: {
    id: true, userId: true, visitorId: true, type: true, name: true, createdAt: true, metadata: true,
  } });
  if (!audit || audit.userId !== actor.userId || audit.visitorId !== null || audit.type !== "SAVE"
    || (audit.name !== "saved_item_confirmed" && audit.name !== "saved_item_removed")) return null;
  if (audit.createdAt > now || audit.createdAt.getTime() + receiptLifetimeMs <= now.getTime()) return null;
  const metadata = metadataRecord(audit.metadata);
  if (metadata.recordPurpose !== essentialAccountAuditPurpose || metadata.outcome !== "confirmed" || metadata.environment !== environment) return null;
  const { product, savedType, resultId } = metadata;
  if ((product !== "FLIGHT" && product !== "HOTEL" && product !== "CAR") || savedType !== product.toLowerCase()
    || typeof resultId !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(resultId)) return null;
  return { id: audit.id, action: audit.name, product, resultId, occurredAt: audit.createdAt, applicationSource: metadata.applicationSource,
    commandExpiresAt: command.expiresAt } as const;
}

type Audit = NonNullable<Awaited<ReturnType<typeof readAudit>>>;

function authorizationDeadline(audit: Audit, sessionExpiresAt: Date) {
  return new Date(Math.min(sessionExpiresAt.getTime(), audit.commandExpiresAt.getTime(), audit.occurredAt.getTime() + receiptLifetimeMs));
}

/** Called only after taking the usual account then Visitor locks. Session
 * revocation and expiry cannot be replaced with a different valid login. */
async function consentWitness(tx: Prisma.TransactionClient, actor: Actor, audit: Audit, clock: () => Date) {
  const sessions = await tx.$queryRaw<Array<{ client: "WEB" | "MOBILE"; expiresAt: Date; consentRevision: number }>>`
    SELECT session."client"::text AS client, session."expiresAt", account."analyticsConsentRevision" AS "consentRevision"
    FROM "AccountSession" AS session JOIN "User" AS account ON account."id" = session."userId"
    WHERE session."id" = ${actor.accountSessionId} AND session."userId" = ${actor.userId}
      AND session."revokedAt" IS NULL AND session."expiresAt" > clock_timestamp()
      AND session."createdAt" <= ${audit.occurredAt} AND session."sessionVersion" = account."sessionVersion"
      AND (session."assuranceLevel" != 'PRIMARY' OR NOT EXISTS (
        SELECT 1 FROM "UserSecuritySettings" AS security
        WHERE security."userId" = session."userId" AND security."twoFactorEnabled"
      ))
    FOR SHARE OF session
  `;
  const session = sessions[0];
  if (!session || session.expiresAt <= clock()) return null;
  const link = await tx.visitorIdentityLink.findUnique({ where: { visitorId_userId: { visitorId: actor.visitorId, userId: actor.userId } }, select: { linkedAt: true } });
  if (!link || link.linkedAt > audit.occurredAt) return null;
  const grant = await tx.visitorConsent.findFirst({ where: { visitorId: actor.visitorId, purpose: "ANALYTICS" },
    orderBy: [{ recordedAt: "desc" }, { id: "desc" }], select: { id: true, status: true, recordedAt: true } });
  if (!grant || grant.status !== "GRANTED" || grant.recordedAt > audit.occurredAt) return null;
  return { ...session, consentGrantId: grant.id };
}

function observe(input: ConfirmedInteraction, audit: Audit, client: "WEB" | "MOBILE"): Observed | null {
  const recorded = audit.applicationSource;
  const observed = input.applicationSource ?? "UNKNOWN";
  const isNative = observed === "IOS" || observed === "ANDROID";
  if ((observed === "WEB" && client !== "WEB") || (isNative && client !== "MOBILE")) return null;
  if ((recorded === "WEB" || recorded === "IOS" || recorded === "ANDROID") && recorded !== observed) return null;
  return { applicationSource: observed, platform: input.platform, observedResult: input.observedResult };
}

type SearchState = { state: "pending" | "invalid" } | {
  state: "linked"; searchHistoryId: string; journeyId: string; handoffBindingId?: string;
};

async function findSearch(tx: Prisma.TransactionClient, id: string, actor: Pick<Actor, "userId" | "visitorId">, product: Product, environment: Environment, now: Date): Promise<SearchState> {
  const search = await tx.searchHistory.findUnique({ where: { requestId: id }, select: {
    id: true, visitorId: true, userId: true, type: true, query: true, createdAt: true, status: true, countAsSearch: true,
  } });
  if (!search) return { state: "pending" };
  if (!search.countAsSearch || search.status === "FAILED" || !matchesInteractionSearch(search, actor, product, environment, now)) return { state: "invalid" };
  const candidates = await tx.journeyEvent.findMany({ where: {
    type: "SEARCH_COMPLETED", searchHistoryId: search.id, journey: { visitorId: actor.visitorId },
    metadata: { path: ["environment"], equals: environment },
  }, distinct: ["journeyId"], take: 2, select: { journeyId: true } });
  if (!candidates.length) return { state: "pending" };
  if (candidates.length > 1) return { state: "invalid" };
  const canonical = await tx.journeyEvent.findUnique({ where: { eventKey: journeyEventKey("search", search.id) }, select: {
    journeyId: true, searchHistoryId: true, type: true, metadata: true,
  } });
  if (!canonical || canonical.searchHistoryId !== search.id || canonical.journeyId !== candidates[0].journeyId
    || canonical.type !== "SEARCH_COMPLETED" || metadataRecord(canonical.metadata).environment !== environment) return { state: "invalid" };
  const bindingId = metadataRecord(search.query).handoffBindingId;
  return { state: "linked", journeyId: canonical.journeyId, searchHistoryId: search.id,
    handoffBindingId: typeof bindingId === "string" ? bindingId : undefined };
}

type LinkOutcome = "linked" | "wait_for_publication" | "rejected";

async function linkActivity(tx: Prisma.TransactionClient, actor: Actor, audit: Audit, eventId: string, requestId: string,
  observation: Observed, search: Extract<SearchState, { state: "linked" }>,
  { environment, deadline, clock, mayWaitForPublication }: {
    environment: Environment; deadline: Date; clock: () => Date; mayWaitForPublication: boolean;
  }): Promise<LinkOutcome> {
  const now = clock();
  if (deadline <= now) return "rejected";
  const scope = { searchHistoryId: search.searchHistoryId, requestId, product: audit.product, environment,
    userId: actor.userId, visitorId: actor.visitorId };
  const published = await hasSavedSearchResultPublication(tx, { ...scope, resultId: audit.resultId, occurredAt: audit.occurredAt, now })
    || (audit.product === "FLIGHT" && search.handoffBindingId !== undefined && deadline > clock()
      && await hasSavedFlightDetailsPublication(tx, { requestId, userId: actor.userId, environment,
        handoffBindingId: search.handoffBindingId, resultId: audit.resultId, occurredAt: audit.occurredAt, now: clock() }));
  if (deadline <= clock()) return "rejected";
  if (!published) {
    if (mayWaitForPublication && await hasUnfinishedSavedSearchResultPublication(tx, { ...scope, now: clock() }) && deadline > clock()) {
      return "wait_for_publication";
    }
    return "rejected";
  }
  await tx.journeyEvent.create({ data: {
    eventKey: `saved-audit:${audit.id}`, type: eventType(audit.action), product: audit.product,
    createdAt: audit.occurredAt, journeyId: search.journeyId, searchHistoryId: search.searchHistoryId,
    metadata: withEnvironmentMetadata({
      ...customerPageProvenance(actor.userId), recordPurpose: optionalAnalyticsPurpose,
      action: audit.action, resultId: audit.resultId, auditEventId: audit.id, interactionEventId: eventId, requestId,
      applicationSource: observation.applicationSource, platform: observation.platform,
      ...(observation.observedResult ? { observedResult: observation.observedResult, observedSource: "customer_display" } : {}),
    }) as Prisma.InputJsonValue,
  } });
  return "linked";
}

/** Replayed events can acknowledge only the original verified search and occurrence. */
async function existingLink(tx: Prisma.TransactionClient, actor: Actor, audit: Audit, eventId: string, requestId: string, environment: Environment) {
  const prior = await tx.journeyEvent.findUnique({ where: { eventKey: `saved-audit:${audit.id}` }, select: {
    type: true, product: true, searchHistoryId: true, metadata: true, journey: { select: { visitorId: true } },
  } });
  if (!prior) return null;
  const metadata = metadataRecord(prior.metadata);
  return prior.type === eventType(audit.action) && prior.product === audit.product && Boolean(prior.searchHistoryId)
    && prior.journey.visitorId === actor.visitorId && metadata.environment === environment
    && metadata.auditEventId === audit.id && metadata.resultId === audit.resultId
    && metadata.requestId === requestId && metadata.interactionEventId === eventId;
}

export async function recordConfirmedSavedInteraction(db: Database, actor: Actor, input: ConfirmedInteraction, clock = () => new Date()) {
  const environment = getPublicEnvironment();
  return db.$transaction(async tx => {
    if (!await lockConsentedVisitor(tx, actor.visitorId, actor.userId, { requireExclusiveLink: true })) return false;
    const now = clock();
    const audit = await readAudit(tx, input.mutationReceipt, actor, input.requestId, environment, now);
    if (!audit || audit.action !== input.action || audit.product !== input.product || audit.resultId !== input.resultId) return false;
    const witness = await consentWitness(tx, actor, audit, clock);
    if (!witness) return false;
    const observation = observe(input, audit, witness.client);
    if (!observation) return false;
    const replay = await existingLink(tx, actor, audit, input.eventId, input.requestId, environment);
    if (replay !== null) return replay;
    const pending = await tx.savedActivityPending.findUnique({ where: { auditId: audit.id } });
    if (pending && (pending.environment !== environment || pending.userId !== actor.userId || pending.visitorId !== actor.visitorId
      || pending.accountSessionId !== actor.accountSessionId || pending.requestId !== input.requestId || pending.eventId !== input.eventId
      || pending.consentRevision !== witness.consentRevision || pending.consentGrantId !== witness.consentGrantId || pending.expiresAt <= now)) return false;
    if (!pending) {
      const claimedOccurrence = await tx.savedActivityPending.findUnique({ where: { visitorId_eventId: { visitorId: actor.visitorId, eventId: input.eventId } }, select: { auditId: true } });
      if (claimedOccurrence || await tx.journeyEvent.findFirst({ where: { journey: { visitorId: actor.visitorId }, AND: [
        { metadata: { path: ["environment"], equals: environment } }, { metadata: { path: ["interactionEventId"], equals: input.eventId } },
      ] }, select: { id: true } })) return false;
    }
    const search = await findSearch(tx, input.requestId, actor, audit.product, environment, now);
    const deadline = authorizationDeadline(audit, witness.expiresAt);
    if (search.state === "invalid" || deadline <= clock()) {
      if (pending) await tx.savedActivityPending.delete({ where: { auditId: audit.id } });
      return false;
    }
    if (search.state === "linked") {
      const recorded = pending ? { applicationSource: pending.applicationSource, platform: pending.platform,
        observedResult: pending.observedResult ?? undefined } : observation;
      const outcome = await linkActivity(tx, actor, audit, input.eventId, input.requestId, recorded, search, {
        environment, deadline: pending && pending.expiresAt < deadline ? pending.expiresAt : deadline,
        clock, mayWaitForPublication: Boolean(pending),
      });
      if (pending && outcome !== "wait_for_publication") await tx.savedActivityPending.delete({ where: { auditId: audit.id } });
      return outcome !== "rejected";
    }
    // The original command receipt commits to this exact request. Only the
    // server's asynchronous publication/completion can supply membership.
    if (pending) return true;
    const active = await tx.savedActivityPending.findMany({ where: { environment, userId: actor.userId, expiresAt: { gt: now } },
      select: { auditId: true }, take: pendingLimit });
    if (active.length >= pendingLimit) return false;
    await tx.savedActivityPending.create({ data: {
      ...actor, auditId: audit.id, eventId: input.eventId, requestId: input.requestId, environment,
      consentRevision: witness.consentRevision, consentGrantId: witness.consentGrantId,
      ...observation, expiresAt: deadline,
    } });
    return true;
  }, transactionBounds);
}

type CompletedSearch = { requestId: string; searchHistoryId: string; userId: string; visitorId: string; product: Product };

/** Search completion already committed before this bounded optional transaction. */
export async function drainPendingSavedInteractions(db: Database, completion: CompletedSearch, clock = () => new Date()) {
  const { requestId, searchHistoryId, userId, visitorId, product } = completion;
  const environment = getPublicEnvironment();
  await db.$transaction(async tx => {
    const scope = { environment, requestId, userId, visitorId };
    // No registered search takes additional identity locks for an empty queue.
    // After a canonical completion commits, a concurrent new receipt can link directly.
    const active = await tx.savedActivityPending.findFirst({ where: { ...scope, expiresAt: { gt: clock() } }, select: { auditId: true } });
    if (!active) return;
    if (!await lockConsentedVisitor(tx, visitorId, userId, { requireExclusiveLink: true })) return;
    const now = clock();
    const pending = await tx.savedActivityPending.findMany({ where: {
      ...scope, expiresAt: { gt: now },
    }, orderBy: [{ createdAt: "asc" }, { auditId: "asc" }], take: pendingLimit });
    if (!pending.length) return;
    const search = await findSearch(tx, requestId, { userId, visitorId }, product, environment, now);
    if (search.state === "invalid") {
      await tx.savedActivityPending.deleteMany({ where: { auditId: { in: pending.map(item => item.auditId) } } });
      return;
    }
    if (search.state !== "linked" || search.searchHistoryId !== searchHistoryId) return;
    for (const item of pending) {
      const actor = { userId, visitorId, accountSessionId: item.accountSessionId };
      const audit = await readAudit(tx, item.auditId, actor, requestId, environment, now);
      let outcome: LinkOutcome = "rejected";
      if (audit && audit.product === product) {
        const witness = await consentWitness(tx, actor, audit, clock);
        if (witness?.consentRevision === item.consentRevision && witness.consentGrantId === item.consentGrantId
          && await existingLink(tx, actor, audit, item.eventId, requestId, environment) === null) {
          const deadline = authorizationDeadline(audit, witness.expiresAt);
          outcome = await linkActivity(tx, actor, audit, item.eventId, requestId, { applicationSource: item.applicationSource,
            platform: item.platform, observedResult: item.observedResult ?? undefined }, search, {
            environment, deadline: item.expiresAt < deadline ? item.expiresAt : deadline, clock, mayWaitForPublication: true,
          });
        }
      }
      if (outcome !== "wait_for_publication") await tx.savedActivityPending.delete({ where: { auditId: item.auditId } });
    }
  }, transactionBounds);
}

/** Bounded recovery for a committed search whose post-commit drain failed or
 * never ran. In unfinished progressive generations, only already published
 * members may take periodic recovery slots. The write rechecks all proofs. */
export async function drainReadySavedActivity(db: Database, now = new Date(), limit = 4) {
  const environment = getPublicEnvironment();
  const take = Number.isSafeInteger(limit) ? Math.max(1, Math.min(limit, pendingLimit)) : 4;
  const ready = await db.$transaction(tx => tx.$queryRaw<CompletedSearch[]>`
    SELECT pending."requestId", search."id" AS "searchHistoryId", pending."userId", pending."visitorId", search."type"::text AS product
    FROM "SavedActivityPending" AS pending
    JOIN "AnalyticsEvent" AS audit ON audit."id" = pending."auditId"
    JOIN "SearchHistory" AS search ON search."requestId" = pending."requestId" AND search."visitorId" = pending."visitorId"
    JOIN "JourneyEvent" AS complete ON complete."eventKey" = 'search:' || search."id" AND complete."searchHistoryId" = search."id"
    JOIN "SearchJourney" AS journey ON journey."id" = complete."journeyId" AND journey."visitorId" = pending."visitorId"
    JOIN "Visitor" AS visitor ON visitor."id" = pending."visitorId" AND visitor."currentUserId" = pending."userId"
    JOIN "VisitorIdentityLink" AS link ON link."visitorId" = pending."visitorId" AND link."userId" = pending."userId"
    JOIN "User" AS account ON account."id" = pending."userId" AND account."analyticsConsentRevision" = pending."consentRevision"
    JOIN "AccountSession" AS session ON session."id" = pending."accountSessionId" AND session."userId" = pending."userId"
    LEFT JOIN "ProviderResultCache" AS publication ON publication."cacheKey" = ${savedSearchResultPublicationVertical} || ':' || search."id"
      AND publication."vertical" = ${savedSearchResultPublicationVertical} AND publication."expiresAt" > ${now}
    LEFT JOIN LATERAL (
      SELECT publication."normalizedResult"->'members'->encode(sha256(convert_to(audit."metadata"->>'resultId', 'UTF8')), 'hex') AS "issuedAt"
    ) AS publication_match ON TRUE
    WHERE pending."environment" = ${environment} AND pending."expiresAt" > ${now}
      AND visitor."consentStatus" = 'GRANTED' AND visitor."trackingDisabledAt" IS NULL
      AND NOT EXISTS (SELECT 1 FROM "VisitorIdentityLink" AS other WHERE other."visitorId" = pending."visitorId" AND other."userId" <> pending."userId")
      AND account."status" = 'ACTIVE' AND account."emailVerified" IS NOT NULL AND account."analyticsConsentChoice" IS DISTINCT FROM 'declined'
      AND session."revokedAt" IS NULL AND session."expiresAt" > ${now} AND session."sessionVersion" = account."sessionVersion"
      AND search."countAsSearch" AND search."type" IN ('FLIGHT', 'HOTEL', 'CAR') AND search."status" != 'FAILED'
      AND (search."userId" IS NULL OR search."userId" = pending."userId")
      AND search."query"->>'environment' = ${environment}
      AND complete."type" = 'SEARCH_COMPLETED' AND complete."metadata"->>'environment' = ${environment}
      AND (publication."normalizedResult"->>'unfinished' IS DISTINCT FROM 'true'
        OR (jsonb_typeof(publication_match."issuedAt") = 'number'
          AND publication_match."issuedAt" <= to_jsonb(EXTRACT(EPOCH FROM audit."createdAt") * 1000)))
    GROUP BY pending."requestId", search."id", pending."userId", pending."visitorId", search."type"
    ORDER BY min(pending."createdAt"), pending."requestId"
    LIMIT ${take}
  `, transactionBounds).catch(() => []);
  for (const completion of ready) {
    await drainPendingSavedInteractions(db, completion).catch(() => undefined);
  }
}
