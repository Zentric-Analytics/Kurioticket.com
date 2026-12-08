import { createHash } from "node:crypto";
import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import { getOptionalPrisma } from "@/lib/prisma";
import { pruneExpiredHandoffSearchClaims } from "@/lib/cacheMaintenance";
import { providerHandoffSourcePage } from "@/lib/providerHandoffSourcePage";
import { adminNetworkIpRecordingEnabled } from "@/lib/adminNetworkIpRecording";
import { networkLocationForStorage, type StoredNetworkLocationObservation } from "@/lib/networkLocationObservation";
import { getPublicEnvironment, withEnvironmentMetadata, type PublicEnvironment } from "@/lib/stagingSafety";
import { lockConsentedVisitor } from "@/services/visitorActivityIdentity";
import { applicationMetadata, type ApplicationAttribution } from "@/lib/application-source";
import type { OperationalGuestDeviceObservation, WebHandoffDeviceObservation } from "@/lib/operationalGuestDeviceObservation";
import { handoffSearchMaxLifetimeMs, type HandoffCorrelationReason, type VerifiedHandoffSearch } from "./handoffSearchBinding";
import { matchesAcceptedTravelHandoff, type AcceptedTravelHandoff } from "./travelResultProvenance";
import { verifiedReplacementHandoffSql } from "./historicalHandoffAuthorization";

export type ProviderHandoffActivity = {
  type: "flight" | "hotel" | "car";
  provider: string;
  route?: string;
  price?: number;
  currency?: string;
  destinationUrl: string;
  sourcePage?: string;
  resultId: string;
  /** Optional journey reference; never substitute the operational reference for it. */
  requestId?: string;
  /** Candidate for direct operational correlation, not an analytics event. */
  operationalRequestId?: string;
  /** Internal marker extracted from the verified hotel offer, never from POST data. */
  operationalHotelSnapshotId?: string;
  handoffId?: string;
};
export type AttributedHandoff = ProviderHandoffActivity & ApplicationAttribution & {
  userId: string | null;
  visitorId: string | null;
  operationalSessionId?: string | null;
  operationalSessionExpiresAtMs?: number;
  analyticsRefusalObserved?: true;
  analyticsUndecidedObserved?: true;
  guestAccess?: OperationalGuestDeviceObservation;
  handoffDevice?: WebHandoffDeviceObservation;
  networkLocation?: StoredNetworkLocationObservation;
  verifiedSearch?: VerifiedHandoffSearch;
  correlationReason?: HandoffCorrelationReason;
  requestedAt?: number;
  resultBindingId?: string;
  acceptedSearchResult?: AcceptedTravelHandoff;
  /** Original anonymous session from the exact selected result's verified binding. */
  originatingGuestSessionId?: string;
  /** Preserve the original claim deadline when a legacy request crosses session expiry. */
  guestTransferSessionExpiresAtMs?: number;
};
export type HandoffReceipt = {
  id: string;
  created: boolean;
  visitorId: string | null;
  userId: string | null;
  searchHistoryId: string | null;
  correlation: "linked" | "pending" | "unavailable" | "rejected";
  optionalSearchAssociation?: boolean;
};
type HandoffDatabase = Pick<PrismaClient, "$transaction">;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const operationalGuestSessionIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Optional analytics fields must never turn a valid provider handoff into an error. */
export function handoffTrackingId(value: unknown): string | undefined {
  return typeof value === "string" && uuidPattern.test(value) ? value.toLowerCase() : undefined;
}

export function providerHandoffKey(input: Pick<AttributedHandoff, "handoffId" | "visitorId" | "userId" | "verifiedSearch" | "resultBindingId">) {
  const id = handoffTrackingId(input.handoffId);
  if (!id) return null;
  const resultBindingId = input.resultBindingId ?? input.verifiedSearch?.bindingId;
  const owner = resultBindingId ? `result:${resultBindingId}`
    : input.visitorId ? `visitor:${input.visitorId}` : input.userId ? `user:${input.userId}` : "anonymous";
  return createHash("sha256").update(JSON.stringify(["provider-handoff-v1", owner, id])).digest("hex");
}

function metadataObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

async function hasConflictingPriorGuestClaim(tx: Prisma.TransactionClient, input: AttributedHandoff, verified: VerifiedHandoffSearch) {
  const legacyLookback = new Date((input.requestedAt ?? Date.now()) - handoffSearchMaxLifetimeMs);
  const [match] = await tx.$queryRaw<Array<{ conflicts: boolean }>>`
    SELECT EXISTS (
      SELECT 1 FROM "RedirectLog" r
      WHERE r."metadata" #>> '{verifiedSearchResult,bindingId}' = ${verified.bindingId}
        AND r."metadata" #>> '{verifiedSearchResult,owner}' = 'guest-to-registered'
        AND (r."userId" IS NULL OR r."userId" IS DISTINCT FROM ${input.userId}::text)
        AND (
          -- A mixed older writer still treats these recent rows as candidates.
          -- Do not promote ambiguous rows into a new claim.
          r."createdAt" >= ${legacyLookback}
          OR (
            (r."metadata" #> '{verifiedSearchResult,version}' = '1'::jsonb
              OR ${verifiedReplacementHandoffSql(Prisma.sql`r."metadata"`, Prisma.sql`r."createdAt"`, Prisma.sql`r."type"::text`)})
            AND r."metadata"->>'environment' = ${getPublicEnvironment()}
            AND r."metadata"->>'operationalRequestId' = ${verified.requestId}
            AND (r."metadata"->>'requestId' IS NULL OR r."metadata"->>'requestId' = ${verified.requestId})
            AND COALESCE(r."metadata"->>'correlationReason', '') IN ('', 'search_persistence_pending')
            AND r."type"::text = ${input.type.toUpperCase()}
            AND r."userType" = 'user'
          )
        )
    ) AS conflicts
  `;
  return match?.conflicts === true;
}

async function correlate(tx: Prisma.TransactionClient, input: AttributedHandoff, visitorId: string | null) {
  if (input.verifiedSearch) {
    const verified = input.verifiedSearch;
    const originatingGuestSessionId = verified.owner === "guest" && input.resultBindingId === verified.bindingId
      && !input.userId && input.originatingGuestSessionId
      && operationalGuestSessionIdPattern.test(input.originatingGuestSessionId) ? input.originatingGuestSessionId : undefined;
    const search = await tx.searchHistory.findUnique({ where: { requestId: verified.requestId },
      select: { id: true, visitorId: true, userId: true, type: true, query: true } });
    if (!search) return { searchHistoryId: null, correlation: "pending" as const, originatingGuestSessionId };
    const query = metadataObject(search.query);
    const ownerMatches = verified.owner === "registered" ? Boolean(input.userId && search.userId === input.userId)
      : search.userId === null && Boolean(input.userId) === (verified.owner === "guest-to-registered");
    if (!ownerMatches || query.handoffBindingId !== verified.bindingId || query.environment !== getPublicEnvironment()
      || search.type !== input.type.toUpperCase()
      || (originatingGuestSessionId && query.operationalSessionId !== originatingGuestSessionId)) {
      return { searchHistoryId: null, correlation: "rejected" as const };
    }
    if (visitorId && search.visitorId && search.visitorId !== visitorId) {
      const originalVisitor = await tx.visitor.findUnique({ where: { id: search.visitorId },
        select: { consentStatus: true, trackingDisabledAt: true } });
      const authorizedAt = input.acceptedSearchResult?.authorization ? input.acceptedSearchResult.acceptedAtMs : input.requestedAt;
      if (originalVisitor?.consentStatus !== "WITHDRAWN" || !originalVisitor.trackingDisabledAt
        || originalVisitor.trackingDisabledAt.getTime() > (authorizedAt ?? Date.now())) {
        return { searchHistoryId: null, correlation: "rejected" as const };
      }
    }
    return { searchHistoryId: search.id, correlation: "linked" as const, originatingGuestSessionId,
      optionalSearchAssociation: Boolean(visitorId && search.visitorId === visitorId && input.requestId === verified.requestId) };
  }
  const requestId = handoffTrackingId(input.requestId);
  if (!requestId || (!visitorId && !input.operationalSessionId)) return { searchHistoryId: null, correlation: "unavailable" as const };
  const search = await tx.searchHistory.findUnique({
    where: { requestId }, select: { id: true, visitorId: true, userId: true, type: true, query: true },
  });
  if (!search) return { searchHistoryId: null, correlation: "pending" as const };
  const searchQuery = metadataObject(search.query);
  if (searchQuery.environment !== getPublicEnvironment()) return { searchHistoryId: null, correlation: "rejected" as const };
  const sameOperationalSession = Boolean(input.operationalSessionId && searchQuery.operationalSessionId === input.operationalSessionId);
  const sameConsentedVisitor = Boolean(visitorId && search.visitorId === visitorId);
  if (input.operationalHotelSnapshotId && (!sameOperationalSession || search.userId !== input.userId ||
      searchQuery.operationalHotelSnapshotId !== input.operationalHotelSnapshotId ||
      requestId !== input.operationalRequestId)) return { searchHistoryId: null, correlation: "rejected" as const };
  if ((!sameOperationalSession && !sameConsentedVisitor)
    || (sameOperationalSession && search.userId !== input.userId)
    || (search.userId && search.userId !== input.userId)
    || search.type !== (input.type === "flight" ? "FLIGHT" : input.type === "hotel" ? "HOTEL" : "CAR")) {
    return { searchHistoryId: null, correlation: "rejected" as const };
  }
  return { searchHistoryId: search.id, correlation: "linked" as const };
}

/** Persist optional attribution under its consent lock; retries never rewrite the original attempt. */
export function createProviderHandoffStore(
  getDatabase: () => HandoffDatabase | null,
  pause: (milliseconds: number) => Promise<void> = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)),
) {
  async function recordRedirect(input: AttributedHandoff): Promise<HandoffReceipt | null> {
    try {
      const db = getDatabase();
      if (!db) return null;
      const accepted = input.acceptedSearchResult;
      const acceptedMatches = accepted && input.verifiedSearch
        && matchesAcceptedTravelHandoff(accepted, input.verifiedSearch, input.type, input.resultId, input.requestedAt);
      // Replacement ownership always comes with matching authoritative acceptance.
      if (accepted?.authorization && !acceptedMatches) return null;
      let requestId = handoffTrackingId(input.requestId);
      // Only record a candidate from verified result ownership or a current session.
      // Admin verifies the exact original search against session, owner, product
      // and environment even if SearchHistory is committed after this handoff.
      let operationalRequestId = input.verifiedSearch?.requestId
        ?? (input.operationalSessionId ? handoffTrackingId(input.operationalRequestId) : undefined);
      const operationalHotelSnapshotId = handoffTrackingId(input.operationalHotelSnapshotId);
      let correlationInput: AttributedHandoff = { ...input, requestId };
      let insertedClaim = false;
      let receipt: HandoffReceipt | null = await db.$transaction(async tx => {
        const visitorId = input.visitorId && await lockConsentedVisitor(tx, input.visitorId, input.userId)
          ? input.visitorId : null;
        const verified = input.verifiedSearch;
        const claimKey = verified && verified.owner !== "registered"
          ? { environment: getPublicEnvironment(), bindingId: verified.bindingId } : undefined;
        let existingClaim = null;
        if (claimKey && verified) {
          // Keep the exact legacy lock namespace and key so mixed writers cannot
          // claim sibling results concurrently. The unique key is a second guard.
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('handoff-search-owner'), hashtext(${claimKey.bindingId}))`;
          existingClaim = await tx.handoffSearchOwnerClaim.findUnique({
            where: { environment_bindingId: claimKey },
            select: { redirectLog: { select: { userId: true } } },
          });
          if ((existingClaim && (!existingClaim.redirectLog.userId || existingClaim.redirectLog.userId !== input.userId))
            || await hasConflictingPriorGuestClaim(tx, input, verified)) {
            input = { ...input, verifiedSearch: undefined, operationalRequestId: undefined, requestId: undefined,
              correlationReason: "identity_mismatch" };
            correlationInput = input;
            requestId = undefined;
            operationalRequestId = undefined;
          }
        }
        const acceptedSearchResult = input.verifiedSearch && acceptedMatches ? accepted : undefined;
        const handoffKey = providerHandoffKey({ ...input, visitorId });
        // The visitor lock serializes consenting activity; this key also covers
        // unconsented/anonymous retries without inventing a visitor identity.
        if (handoffKey) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('provider-handoff'), hashtext(${handoffKey}))`;
        const existing = handoffKey ? await tx.redirectLog.findUnique({ where: { handoffKey } }) : null;
        if (existing) {
          const metadata = metadataObject(existing.metadata);
          const originalAcceptance = metadataObject(metadata.acceptedSearchResult);
          if (metadata.environment !== getPublicEnvironment()
            || (existing.visitorId !== visitorId && (!input.verifiedSearch || Boolean(existing.visitorId && visitorId)))
            || (input.resultBindingId || input.verifiedSearch ? existing.userId !== input.userId : existing.userId && existing.userId !== input.userId)
            || existing.type !== (input.type === "flight" ? "FLIGHT" : input.type === "hotel" ? "HOTEL" : "CAR")
            || existing.provider !== input.provider || metadata.resultId !== input.resultId
            || (input.type === "car" && originalAcceptance.version === 2 && acceptedSearchResult
              && metadataObject(originalAcceptance.selection).rateId !== acceptedSearchResult.selection.rateId)
            || (visitorId && requestId && metadata.requestId !== requestId)
            || (operationalRequestId && metadata.operationalRequestId !== operationalRequestId)
            || (operationalHotelSnapshotId && metadata.operationalHotelSnapshotId !== operationalHotelSnapshotId)
            || (!input.verifiedSearch && input.operationalSessionId && metadata.operationalSessionId !== input.operationalSessionId)) return null;
          // Context changes may omit optional correlation on a retry. Preserve
          // the original attempt's reference, then recheck its current owner.
          const originalVerification = metadataObject(metadata.verifiedSearchResult);
          const originalAt = typeof originalVerification.acceptedAtMs === "number" && Number.isSafeInteger(originalVerification.acceptedAtMs)
            ? Math.min(existing.createdAt?.getTime() ?? originalVerification.acceptedAtMs, originalVerification.acceptedAtMs)
            : existing.createdAt?.getTime() ?? input.requestedAt;
          correlationInput = { ...input, requestId: handoffTrackingId(metadata.requestId), requestedAt: originalAt, acceptedSearchResult: undefined };
          const retainedVisitor = existing.visitorId === visitorId ? visitorId : null;
          return { id: existing.id, created: false, visitorId: retainedVisitor, userId: input.userId,
            ...await correlate(tx, correlationInput, retainedVisitor) };
        }
        const { originatingGuestSessionId, ...correlation } = await correlate(tx, input, visitorId);
        const reason = input.correlationReason ?? (correlation.correlation === "pending" ? "search_persistence_pending"
          : input.verifiedSearch && correlation.correlation === "rejected" ? "conflicting_evidence" : undefined);
        // Keep contradicted evidence out of verified history and transfer claims.
        if ((input.verifiedSearch?.owner === "guest-to-registered" || input.originatingGuestSessionId || acceptedSearchResult?.authorization)
          && correlation.correlation === "rejected") {
          input = { ...input, verifiedSearch: undefined };
          requestId = undefined;
          operationalRequestId = undefined;
        }
        const recordedAcceptance = correlation.correlation === "linked" || correlation.correlation === "pending" ? acceptedSearchResult : undefined;
        const replacement = recordedAcceptance?.authorization ? recordedAcceptance : undefined;
        const handoffDevice = input.verifiedSearch && input.applicationSource === "WEB" && getPublicEnvironment() === "staging"
          && (correlation.correlation === "linked" || correlation.correlation === "pending") && input.handoffDevice?.version === 1
          && (input.handoffDevice.platform === "desktop" || input.handoffDevice.platform === "mobile")
          ? { version: 1, platform: input.handoffDevice.platform } : undefined;
        const retainPublicIp = Boolean(input.userId || visitorId) && adminNetworkIpRecordingEnabled();
        const networkLocation = networkLocationForStorage(input.networkLocation, retainPublicIp);
        const redirect = await tx.redirectLog.create({ data: {
          handoffKey, userId: input.userId, visitorId,
          type: input.type === "flight" ? "FLIGHT" : input.type === "hotel" ? "HOTEL" : "CAR",
          provider: input.provider, route: input.route, price: input.price, currency: input.currency,
          destinationUrl: input.destinationUrl, userType: input.userId ? "user" : "guest",
          sourcePage: providerHandoffSourcePage(input.type, input.sourcePage) ?? "unknown",
          metadata: withEnvironmentMetadata({ ...applicationMetadata(input), resultId: input.resultId, ...(requestId && (visitorId || (!input.verifiedSearch && !operationalHotelSnapshotId && input.operationalSessionId)) ? { requestId } : {}), ...(operationalRequestId ? { operationalRequestId } : {}), ...(operationalHotelSnapshotId ? { operationalHotelSnapshotId } : {}), ...(input.operationalSessionId ? { operationalSessionId: input.operationalSessionId, ...(Number.isSafeInteger(input.operationalSessionExpiresAtMs) ? { operationalSessionExpiresAtMs: input.operationalSessionExpiresAtMs } : {}) } : {}),
            ...(originatingGuestSessionId ? { originatingGuestSessionId } : {}),
            ...(handoffDevice ? { handoffDevice } : {}),
            ...(networkLocation ? { networkLocation } : {}),
            ...(input.verifiedSearch ? { verifiedSearchResult: { version: replacement ? 2 : 1, bindingId: input.verifiedSearch.bindingId,
              owner: input.verifiedSearch.owner, ...(replacement ? { acceptedAtMs: replacement.acceptedAtMs }
                : input.requestedAt !== undefined ? { acceptedAtMs: input.requestedAt } : {}) } } : {}),
            ...(recordedAcceptance ? { acceptedSearchResult: recordedAcceptance } : {}),
            ...(!input.userId && !visitorId && input.operationalSessionId && input.analyticsRefusalObserved === true ? { analyticsRefusalObserved: true } : {}),
            ...(!input.userId && !visitorId && input.operationalSessionId && input.analyticsUndecidedObserved === true && input.analyticsRefusalObserved !== true ? { analyticsUndecidedObserved: true } : {}),
            ...(reason ? { correlationReason: reason } : {}),
            ...(!input.userId && !visitorId && input.operationalSessionId && getPublicEnvironment() === "staging" && input.guestAccess ? { guestAccess: input.guestAccess } : {}) }),
        }, select: { id: true } });
        const claimExpiresAt = input.guestTransferSessionExpiresAtMs ?? input.operationalSessionExpiresAtMs;
        // Claim only for an accepted transfer. Pending means the exact result
        // was verified and only the asynchronous SearchHistory write remains.
        if (claimKey && !existingClaim && input.userId && input.verifiedSearch?.owner === "guest-to-registered"
          && (correlation.correlation === "linked" || correlation.correlation === "pending")
          && typeof claimExpiresAt === "number" && Number.isSafeInteger(claimExpiresAt)
          && claimExpiresAt > (replacement?.acceptedAtMs ?? input.requestedAt ?? Date.now())) {
          await tx.handoffSearchOwnerClaim.create({ data: {
            ...claimKey, redirectLogId: redirect.id, expiresAt: new Date(claimExpiresAt),
          } });
          insertedClaim = true;
        }
        return { id: redirect.id, created: true, visitorId, userId: input.userId,
          ...correlation };
      }, { isolationLevel: "ReadCommitted" });

      // Product writes also prune claims outside the staging maintenance worker.
      // Pruning runs after the durable transaction and may be retried separately.
      if (insertedClaim) await pruneExpiredHandoffSearchClaims(db);

      // History is saved after the search response. Wait only in this background
      // task, outside transactions, then recheck consent and ownership each time.
      const persistedVisitor = receipt?.visitorId ?? null;
      for (const delay of [120, 350, 900]) {
        if (!receipt || receipt.correlation !== "pending") break;
        await pause(delay);
        const previous: HandoffReceipt = receipt;
        receipt = await db.$transaction(async tx => {
          if (!previous.visitorId && !input.operationalSessionId && !input.verifiedSearch) {
            return { ...previous, searchHistoryId: null, correlation: "unavailable" as const };
          }
          const activeVisitor = previous.visitorId && await lockConsentedVisitor(tx, previous.visitorId, input.userId) ? previous.visitorId : null;
          if (previous.visitorId && !activeVisitor && !input.verifiedSearch) {
            return { ...previous, visitorId: null, searchHistoryId: null, correlation: "unavailable" as const };
          }
          const saved = await tx.redirectLog.findUnique({ where: { id: previous.id }, select: { visitorId: true, userId: true } });
          if (!saved || saved.visitorId !== persistedVisitor || (saved.userId && saved.userId !== input.userId)) return null;
          return { ...previous, visitorId: activeVisitor, ...await correlate(tx, correlationInput, activeVisitor) };
        });
      }
      if (receipt?.correlation === "pending") console.warn("[journey:handoff]", { outcome: "history_retry_exhausted" });
      return receipt;
    } catch {
      // No URLs, tokens, account identifiers, or database error payloads in diagnostics.
      console.warn("[journey:handoff]", { outcome: "storage_unavailable" });
      return null;
    }
  }
  return { recordRedirect };
}

export const { recordRedirect: recordProviderRedirect } = createProviderHandoffStore(getOptionalPrisma);

export async function enrichRecordedHandoffLocation(
  receipt: HandoffReceipt,
  environment: PublicEnvironment,
  previous: StoredNetworkLocationObservation | null,
  observation: StoredNetworkLocationObservation,
) {
  const db = getOptionalPrisma();
  const retainPublicIp = Boolean(receipt.userId || receipt.visitorId) && adminNetworkIpRecordingEnabled();
  const location = networkLocationForStorage(observation, retainPublicIp);
  const previousLocation = networkLocationForStorage(previous, retainPublicIp);
  if (!db || !receipt.created || !location || (previous && previous.observedAt !== location.observedAt)) return 0;
  return db.$executeRaw`
    UPDATE "RedirectLog"
    SET "metadata" = jsonb_set("metadata", '{networkLocation}', ${JSON.stringify(location)}::jsonb)
    WHERE "id" = ${receipt.id}
      AND "metadata"->>'environment' = ${environment}
      AND "userId" IS NOT DISTINCT FROM ${receipt.userId}::text
      AND "visitorId" IS NOT DISTINCT FROM ${receipt.visitorId}::text
      AND COALESCE("metadata"->'networkLocation', 'null'::jsonb) = ${JSON.stringify(previousLocation)}::jsonb
  `;
}
