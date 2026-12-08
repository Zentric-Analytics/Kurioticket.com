import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { customerPageProvenance, essentialAccountAuditPurpose, optionalAnalyticsPurpose } from "@/lib/activityTrackingContract";
import { priceAlertSnapshotMatchesRecordedSearch, readPriceAlertVerificationSnapshot } from "@/lib/priceAlertJourneyCorrelation";
import { safeSavedResultReference } from "@/lib/savedActivityMetadata";
import { journeyEventKey } from "@/lib/search-journey";
import { getPublicEnvironment, withEnvironmentMetadata } from "@/lib/stagingSafety";
import { matchesInteractionSearch } from "@/lib/verifiedInteractionSearch";
import { priceAlertReceiptMatchesSearch } from "@/services/priceAlertMutationScope";
import { priceAlertOptionalActivityEnabled } from "@/services/priceAlertOptionalActivityMode";
import { hasPriceAlertPublicationEvidence } from "@/services/priceAlertPublicationEvidence";
import { hasUnfinishedSavedSearchResultPublication, savedSearchResultPublicationVertical } from "@/services/savedSearchResultPublication";
import { lockConsentedVisitor, readRegisteredActivityWitness } from "@/services/visitorActivityIdentity";
import { priceAlertActions, type PriceAlertAction } from "@/shared/priceAlertMutationProtocol";

const lifetimeMs = 5 * 60_000;
const pendingLimit = 16;
const transactionBounds = { maxWait: 400, timeout: 2_000 };
const eventTypes = {
  price_alert_created: "PRICE_ALERT_CREATED",
  price_alert_paused: "PRICE_ALERT_PAUSED",
  price_alert_reactivated: "PRICE_ALERT_REACTIVATED",
  price_alert_deleted: "PRICE_ALERT_DELETED",
} as const satisfies Record<PriceAlertAction, string>;

type Database = Pick<PrismaClient, "$transaction">;
type Actor = { userId: string; visitorId: string; accountSessionId: string };
type Environment = ReturnType<typeof getPublicEnvironment>;
type Origin = { requestId: string; resultId?: string };
type Interaction = Origin & { mutationReceipt: string; eventId: string; action: PriceAlertAction };
type Match = "linked" | "pending" | "rejected";
type Product = "FLIGHT" | "HOTEL" | "CAR";
type CompletedSearch = { requestId: string; searchHistoryId: string; userId: string; visitorId: string; product: Product };
const object = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value)
  ? value as Record<string, unknown> : {};

function confirmedTransition(action: PriceAlertAction, from: unknown, to: unknown) {
  switch (action) {
    case "price_alert_created": return from === null && to === "ACTIVE";
    case "price_alert_paused": return from === "ACTIVE" && to === "PAUSED";
    case "price_alert_reactivated": return from === "PAUSED" && to === "ACTIVE";
    case "price_alert_deleted": return to === "DELETED" && ["ACTIVE", "PAUSED", "TRIGGERED", "EXPIRED"].some(status => status === from);
  }
}

function platformForAudit(metadata: Record<string, unknown>) {
  if (metadata.applicationSource === "IOS") return { applicationSource: "IOS", platform: "iOS app" } as const;
  if (metadata.applicationSource === "ANDROID") return { applicationSource: "ANDROID", platform: "Android app" } as const;
  if (metadata.applicationSource === "WEB") {
    const platform = metadata.platform;
    return { applicationSource: "WEB", platform: platform === "Mobile web (reported)" || platform === "Desktop web (reported)" ? platform : "Website" } as const;
  }
  const platform = metadata.platform;
  return { applicationSource: "UNKNOWN", platform: platform === "iOS app (reported)" || platform === "Android app (reported)"
    || platform === "Native app" ? platform : null } as const;
}

async function readAudit(tx: Prisma.TransactionClient, receipt: string, actor: Actor, origin: Origin, environment: Environment, now: Date) {
  const command = await tx.priceAlertMutationCommand.findUnique({ where: { auditId: receipt }, select: {
    userId: true, environment: true, key: true, accountSessionId: true, alertId: true,
    expiresAt: true, evidenceExpiresAt: true, evidence: true, outcome: true,
  } });
  if (!command?.alertId || command.outcome !== "success" || command.userId !== actor.userId || command.environment !== environment
    || command.accountSessionId !== actor.accountSessionId || command.expiresAt <= now
    || !command.evidenceExpiresAt || command.evidenceExpiresAt <= now
    || !priceAlertReceiptMatchesSearch(command, receipt, origin.requestId, origin.resultId)) return null;

  const evidence = object(command.evidence);
  const snapshot = readPriceAlertVerificationSnapshot(evidence.snapshot);
  if (!snapshot || (snapshot.type !== "FLIGHT" && (!origin.resultId || safeSavedResultReference(snapshot.resultEvidence?.resultId) !== origin.resultId))) return null;
  const audit = await tx.analyticsEvent.findUnique({ where: { id: receipt }, select: {
    id: true, userId: true, visitorId: true, type: true, name: true, createdAt: true, metadata: true,
  } });
  if (!audit || audit.userId !== actor.userId || audit.visitorId !== null || audit.type !== "ALERT_CREATED"
    || audit.createdAt > now || audit.createdAt.getTime() + lifetimeMs <= now.getTime()
    || !(priceAlertActions as readonly string[]).includes(audit.name)) return null;
  const action = audit.name as PriceAlertAction;
  const metadata = object(audit.metadata);
  if (metadata.recordPurpose !== essentialAccountAuditPurpose || metadata.outcome !== "confirmed" || metadata.environment !== environment
    || metadata.alertId !== command.alertId || metadata.product !== snapshot.type || metadata.mode !== snapshot.mode
    || !confirmedTransition(action, evidence.previousStatus, evidence.status)) return null;
  return { id: audit.id, alertId: command.alertId, action, snapshot, occurredAt: audit.createdAt,
    commandExpiresAt: new Date(Math.min(command.expiresAt.getTime(), command.evidenceExpiresAt.getTime())), ...platformForAudit(metadata) };
}

type Audit = NonNullable<Awaited<ReturnType<typeof readAudit>>>;
type Witness = NonNullable<Awaited<ReturnType<typeof readRegisteredActivityWitness>>>;

function deadlineFor(audit: Audit, witness: Witness, pendingExpiresAt?: Date) {
  return new Date(Math.min(audit.occurredAt.getTime() + lifetimeMs, audit.commandExpiresAt.getTime(),
    witness.expiresAt.getTime(), pendingExpiresAt?.getTime() ?? Infinity));
}

function matchesSessionTransport(audit: Audit, witness: Witness) {
  if (audit.applicationSource === "WEB") return witness.client === "WEB";
  if (audit.applicationSource === "IOS" || audit.applicationSource === "ANDROID") return witness.client === "MOBILE";
  return !audit.platform || witness.client === "MOBILE";
}

async function findSearch(tx: Prisma.TransactionClient, actor: Actor, requestId: string, audit: Audit, environment: Environment, now: Date) {
  const search = await tx.searchHistory.findUnique({ where: { requestId }, select: {
    id: true, countAsSearch: true, origin: true, destination: true, checkIn: true, checkOut: true,
    userId: true, visitorId: true, type: true, status: true, query: true, createdAt: true,
  } });
  if (!search) return { state: "pending" } as const;
  if (!search.countAsSearch || search.status === "FAILED" || search.userId !== actor.userId
    || !matchesInteractionSearch(search, actor, audit.snapshot.type, environment, now)
    || !priceAlertSnapshotMatchesRecordedSearch(search, audit.snapshot)) return { state: "rejected" } as const;

  const journeys = await tx.journeyEvent.findMany({ where: {
    type: "SEARCH_COMPLETED", searchHistoryId: search.id, journey: { visitorId: actor.visitorId },
    metadata: { path: ["environment"], equals: environment },
  }, distinct: ["journeyId"], take: 2, select: { journeyId: true } });
  if (!journeys.length) return { state: "pending" } as const;
  if (journeys.length !== 1) return { state: "rejected" } as const;
  const canonical = await tx.journeyEvent.findUnique({ where: { eventKey: journeyEventKey("search", search.id) }, select: {
    type: true, product: true, journeyId: true, searchHistoryId: true, metadata: true,
  } });
  if (!canonical || canonical.type !== "SEARCH_COMPLETED" || canonical.product !== audit.snapshot.type
    || canonical.journeyId !== journeys[0].journeyId || canonical.searchHistoryId !== search.id
    || object(canonical.metadata).environment !== environment) return { state: "rejected" } as const;
  return { state: "ready", searchHistoryId: search.id, journeyId: canonical.journeyId, query: search.query } as const;
}

async function linkActivity(tx: Prisma.TransactionClient, actor: Actor, audit: Audit, eventId: string, origin: Origin,
  environment: Environment, deadline: Date, clock: () => Date, expectedSearchHistoryId?: string): Promise<Match> {
  const now = clock();
  if (deadline <= now) return "rejected";
  const search = await findSearch(tx, actor, origin.requestId, audit, environment, now);
  if (search.state !== "ready") return search.state;
  if (expectedSearchHistoryId && search.searchHistoryId !== expectedSearchHistoryId) return "rejected";
  const scope = { searchHistoryId: search.searchHistoryId, requestId: origin.requestId, product: audit.snapshot.type,
    environment, userId: actor.userId, visitorId: actor.visitorId, occurredAt: audit.occurredAt, now };
  const published = await hasPriceAlertPublicationEvidence(tx, { ...scope, searchQuery: search.query,
    resultEvidence: audit.snapshot.resultEvidence, observedResultId: origin.resultId });
  if (deadline <= clock()) return "rejected";
  if (!published) {
    return await hasUnfinishedSavedSearchResultPublication(tx, { ...scope, now: clock() }) && deadline > clock()
      ? "pending" : "rejected";
  }
  await tx.journeyEvent.create({ data: {
    eventKey: "price-alert:" + audit.id, type: eventTypes[audit.action], product: audit.snapshot.type,
    journeyId: search.journeyId, searchHistoryId: search.searchHistoryId, createdAt: audit.occurredAt,
    metadata: withEnvironmentMetadata({
      ...customerPageProvenance(actor.userId), recordPurpose: optionalAnalyticsPurpose,
      alertId: audit.alertId, auditEventId: audit.id, action: audit.action, interactionEventId: eventId, requestId: origin.requestId,
      applicationSource: audit.applicationSource, ...(audit.platform ? { platform: audit.platform } : {}),
      alertCurrency: audit.snapshot.currency, alertMode: audit.snapshot.mode,
      ...(audit.snapshot.targetPrice === null ? {} : { alertTargetPrice: audit.snapshot.targetPrice }),
      ...(audit.snapshot.baselinePrice === null ? {} : { alertBaselinePrice: audit.snapshot.baselinePrice }),
    }) as Prisma.InputJsonValue,
  } });
  return "linked";
}

async function existingLink(tx: Prisma.TransactionClient, actor: Actor, audit: Audit, eventId: string, requestId: string, environment: Environment) {
  const prior = await tx.journeyEvent.findUnique({ where: { eventKey: "price-alert:" + audit.id }, select: {
    type: true, product: true, searchHistoryId: true, metadata: true, journey: { select: { visitorId: true } },
  } });
  if (!prior) return null;
  const metadata = object(prior.metadata);
  return prior.type === eventTypes[audit.action] && prior.product === audit.snapshot.type && Boolean(prior.searchHistoryId)
    && prior.journey.visitorId === actor.visitorId && metadata.environment === environment
    && metadata.auditEventId === audit.id && metadata.alertId === audit.alertId
    && metadata.requestId === requestId && metadata.interactionEventId === eventId;
}

export async function recordConfirmedPriceAlertActivity(db: Database, actor: Actor, input: Interaction, clock = () => new Date()) {
  if (!priceAlertOptionalActivityEnabled()) return false;
  const environment = getPublicEnvironment();
  const { mutationReceipt, action, eventId, requestId, resultId } = input;
  return db.$transaction(async tx => {
    if (!await lockConsentedVisitor(tx, actor.visitorId, actor.userId, { requireExclusiveLink: true })) return false;
    const now = clock();
    const audit = await readAudit(tx, mutationReceipt, actor, input, environment, now);
    if (!audit || audit.action !== action) return false;
    const witness = await readRegisteredActivityWitness(tx, actor, audit.occurredAt, clock);
    if (!witness || !matchesSessionTransport(audit, witness)) return false;
    const alreadyLinked = await existingLink(tx, actor, audit, eventId, requestId, environment);
    if (alreadyLinked !== null) return alreadyLinked;
    const pending = await tx.priceAlertActivityPending.findUnique({ where: { auditId: audit.id } });
    if (pending && (pending.userId !== actor.userId || pending.visitorId !== actor.visitorId || pending.accountSessionId !== actor.accountSessionId
      || pending.environment !== environment || pending.eventId !== eventId || pending.requestId !== requestId || pending.resultId !== (resultId ?? null)
      || pending.consentRevision !== witness.consentRevision || pending.consentGrantId !== witness.consentGrantId || pending.expiresAt <= now)) return false;
    if (!pending && (await tx.priceAlertActivityPending.findUnique({ where: { visitorId_eventId: { visitorId: actor.visitorId, eventId } } })
      || await tx.journeyEvent.findFirst({ where: { journey: { visitorId: actor.visitorId }, AND: [
        { metadata: { path: ["environment"], equals: environment } }, { metadata: { path: ["interactionEventId"], equals: eventId } },
      ] }, select: { id: true } }))) return false;

    const deadline = deadlineFor(audit, witness, pending?.expiresAt);
    const match = await linkActivity(tx, actor, audit, eventId, input, environment, deadline, clock);
    if (match !== "pending") {
      if (pending) await tx.priceAlertActivityPending.deleteMany({ where: { auditId: audit.id } });
      return match === "linked";
    }
    if (deadline <= clock()) return false;
    if (pending) return true;
    const active = await tx.priceAlertActivityPending.findMany({
      where: { environment, userId: actor.userId, expiresAt: { gt: now } }, select: { auditId: true }, take: pendingLimit,
    });
    if (active.length >= pendingLimit) return false;
    await tx.priceAlertActivityPending.create({ data: {
      ...actor, auditId: audit.id, eventId, requestId, resultId, environment, expiresAt: deadline,
      consentRevision: witness.consentRevision, consentGrantId: witness.consentGrantId,
    } });
    return true;
  }, transactionBounds);
}

/** Called after a canonical completion or a late final-generation publication. */
export async function drainPendingPriceAlertActivity(db: Database, completion: CompletedSearch, clock = () => new Date()) {
  if (!priceAlertOptionalActivityEnabled()) return;
  const { requestId, searchHistoryId, userId, visitorId, product } = completion;
  const environment = getPublicEnvironment();
  await db.$transaction(async tx => {
    const scope = { environment, requestId, userId, visitorId };
    const active = await tx.priceAlertActivityPending.findFirst({ where: { ...scope, expiresAt: { gt: clock() } }, select: { auditId: true } });
    if (!active || !await lockConsentedVisitor(tx, visitorId, userId, { requireExclusiveLink: true })) return;
    const now = clock();
    const pending = await tx.priceAlertActivityPending.findMany({ where: { ...scope, expiresAt: { gt: now } },
      orderBy: [{ createdAt: "asc" }, { auditId: "asc" }], take: pendingLimit });
    for (const item of pending) {
      const actor = { userId, visitorId, accountSessionId: item.accountSessionId };
      const origin = { requestId, resultId: item.resultId ?? undefined };
      const audit = await readAudit(tx, item.auditId, actor, origin, environment, now);
      let match: Match = "rejected";
      if (audit?.snapshot.type === product) {
        const witness = await readRegisteredActivityWitness(tx, actor, audit.occurredAt, clock);
        if (witness?.consentRevision === item.consentRevision && witness.consentGrantId === item.consentGrantId
          && matchesSessionTransport(audit, witness) && await existingLink(tx, actor, audit, item.eventId, requestId, environment) === null) {
          match = await linkActivity(tx, actor, audit, item.eventId, origin, environment,
            deadlineFor(audit, witness, item.expiresAt), clock, searchHistoryId);
        }
      }
      if (match !== "pending") await tx.priceAlertActivityPending.deleteMany({ where: { auditId: item.auditId } });
    }
  }, transactionBounds);
}

export async function drainReadyPriceAlertActivity(db: Database, now = new Date(), limit = 4) {
  if (!priceAlertOptionalActivityEnabled()) return;
  const environment = getPublicEnvironment();
  const take = Number.isSafeInteger(limit) ? Math.max(1, Math.min(limit, pendingLimit)) : 4;
  const ready = await db.$transaction(tx => tx.$queryRaw<CompletedSearch[]>`
    SELECT pending."requestId", search."id" AS "searchHistoryId", pending."userId", pending."visitorId", search."type"::text AS product
    FROM "PriceAlertActivityPending" AS pending
    JOIN "AnalyticsEvent" AS audit ON audit."id" = pending."auditId"
    JOIN "SearchHistory" AS search ON search."requestId" = pending."requestId" AND search."visitorId" = pending."visitorId" AND search."userId" = pending."userId"
    JOIN "JourneyEvent" AS completed ON completed."eventKey" = 'search:' || search."id" AND completed."searchHistoryId" = search."id"
    JOIN "SearchJourney" AS journey ON journey."id" = completed."journeyId" AND journey."visitorId" = pending."visitorId"
    JOIN "Visitor" AS visitor ON visitor."id" = pending."visitorId" AND visitor."currentUserId" = pending."userId"
    JOIN "User" AS account ON account."id" = pending."userId" AND account."analyticsConsentRevision" = pending."consentRevision"
    JOIN "AccountSession" AS session ON session."id" = pending."accountSessionId" AND session."userId" = pending."userId"
    LEFT JOIN "ProviderResultCache" AS publication ON publication."cacheKey" = ${savedSearchResultPublicationVertical} || ':' || search."id"
      AND publication."vertical" = ${savedSearchResultPublicationVertical} AND publication."expiresAt" > ${now}
    LEFT JOIN LATERAL (
      SELECT publication."normalizedResult"->'members'->encode(sha256(convert_to(pending."resultId", 'UTF8')), 'hex') AS "issuedAt"
    ) AS publication_match ON TRUE
    WHERE pending."environment" = ${environment} AND pending."expiresAt" > ${now}
      AND visitor."consentStatus" = 'GRANTED' AND visitor."trackingDisabledAt" IS NULL
      AND EXISTS (SELECT 1 FROM "VisitorIdentityLink" WHERE "visitorId" = pending."visitorId" AND "userId" = pending."userId")
      AND NOT EXISTS (SELECT 1 FROM "VisitorIdentityLink" WHERE "visitorId" = pending."visitorId" AND "userId" <> pending."userId")
      AND account."status" = 'ACTIVE' AND account."emailVerified" IS NOT NULL AND account."analyticsConsentChoice" IS DISTINCT FROM 'declined'
      AND session."revokedAt" IS NULL AND session."expiresAt" > ${now} AND session."sessionVersion" = account."sessionVersion"
      AND search."countAsSearch" AND search."type" IN ('FLIGHT', 'HOTEL', 'CAR') AND search."status" != 'FAILED'
      AND search."query"->>'environment' = ${environment}
      AND completed."type" = 'SEARCH_COMPLETED' AND completed."metadata"->>'environment' = ${environment}
      AND (publication."normalizedResult"->>'unfinished' IS DISTINCT FROM 'true'
        OR (jsonb_typeof(publication_match."issuedAt") = 'number'
          AND publication_match."issuedAt" <= to_jsonb(EXTRACT(EPOCH FROM audit."createdAt") * 1000)))
    GROUP BY pending."requestId", search."id", pending."userId", pending."visitorId", search."type"
    ORDER BY min(pending."createdAt"), pending."requestId"
    LIMIT ${take}
  `, transactionBounds).catch(() => []);
  for (const completion of ready) await drainPendingPriceAlertActivity(db, completion).catch(() => undefined);
}
