import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { getOptionalPrisma } from "@/lib/prisma";
import { providerHandoffSourcePage } from "@/lib/providerHandoffSourcePage";
import { getPublicEnvironment, withEnvironmentMetadata } from "@/lib/stagingSafety";
import { lockConsentedVisitor } from "@/services/visitorActivityIdentity";
import { applicationMetadata, type ApplicationAttribution } from "@/lib/application-source";
import type { OperationalGuestDeviceObservation } from "@/lib/operationalGuestDeviceObservation";
import { handoffSearchMaxLifetimeMs, type HandoffCorrelationReason, type VerifiedHandoffSearch } from "./handoffSearchBinding";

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
export type AttributedHandoff = ProviderHandoffActivity & ApplicationAttribution & { userId: string | null; visitorId: string | null; operationalSessionId?: string | null; operationalSessionExpiresAtMs?: number; analyticsRefusalObserved?: true; analyticsUndecidedObserved?: true; guestAccess?: OperationalGuestDeviceObservation;
  verifiedSearch?: VerifiedHandoffSearch; correlationReason?: HandoffCorrelationReason; requestedAt?: number; resultBindingId?: string };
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

function metadataObject(value: Prisma.JsonValue | null): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

async function correlate(tx: Prisma.TransactionClient, input: AttributedHandoff, visitorId: string | null) {
  if (input.verifiedSearch) {
    const verified = input.verifiedSearch;
    const search = await tx.searchHistory.findUnique({ where: { requestId: verified.requestId },
      select: { id: true, visitorId: true, userId: true, type: true, query: true } });
    if (!search) return { searchHistoryId: null, correlation: "pending" as const };
    const query = metadataObject(search.query);
    const ownerMatches = verified.owner === "registered" ? Boolean(input.userId && search.userId === input.userId)
      : search.userId === null && Boolean(input.userId) === (verified.owner === "guest-to-registered");
    if (!ownerMatches || query.handoffBindingId !== verified.bindingId || query.environment !== getPublicEnvironment()
      || search.type !== input.type.toUpperCase()) {
      return { searchHistoryId: null, correlation: "rejected" as const };
    }
    if (visitorId && search.visitorId && search.visitorId !== visitorId) {
      const originalVisitor = await tx.visitor.findUnique({ where: { id: search.visitorId },
        select: { consentStatus: true, trackingDisabledAt: true } });
      if (originalVisitor?.consentStatus !== "WITHDRAWN" || !originalVisitor.trackingDisabledAt
        || originalVisitor.trackingDisabledAt.getTime() > (input.requestedAt ?? Date.now())) {
        return { searchHistoryId: null, correlation: "rejected" as const };
      }
    }
    return { searchHistoryId: search.id, correlation: "linked" as const,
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
      let requestId = handoffTrackingId(input.requestId);
      // Only record a candidate when the server verified a short-lived session.
      // Admin verifies the exact original search against session, owner, product
      // and environment even if SearchHistory is committed after this handoff.
      let operationalRequestId = input.verifiedSearch?.requestId
        ?? (input.operationalSessionId ? handoffTrackingId(input.operationalRequestId) : undefined);
      const operationalHotelSnapshotId = handoffTrackingId(input.operationalHotelSnapshotId);
      let correlationInput: AttributedHandoff = { ...input, requestId };
      let receipt: HandoffReceipt | null = await db.$transaction(async tx => {
        const visitorId = input.visitorId && await lockConsentedVisitor(tx, input.visitorId, input.userId)
          ? input.visitorId : null;
        if (input.verifiedSearch && input.verifiedSearch.owner !== "registered") {
          const bindingId = input.verifiedSearch.bindingId;
          // A proven guest result may cross sign-in once. Concurrent handoffs
          // from two accounts cannot both claim the same original guest search.
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('handoff-search-owner'), hashtext(${bindingId}))`;
          const previousOwner = await tx.redirectLog.findFirst({ where: { createdAt: {
            gte: new Date((input.requestedAt ?? Date.now()) - handoffSearchMaxLifetimeMs),
          }, AND: [
            { metadata: { path: ["verifiedSearchResult", "bindingId"], equals: bindingId } },
            { metadata: { path: ["verifiedSearchResult", "owner"], equals: "guest-to-registered" } },
          ] }, select: { userId: true } });
          if (previousOwner && previousOwner.userId !== input.userId) {
            input = { ...input, verifiedSearch: undefined, operationalRequestId: undefined, requestId: undefined,
              correlationReason: "identity_mismatch" };
            correlationInput = input;
            requestId = undefined;
            operationalRequestId = undefined;
          }
        }
        const handoffKey = providerHandoffKey({ ...input, visitorId });
        // The visitor lock serializes consenting activity; this key also covers
        // unconsented/anonymous retries without inventing a visitor identity.
        if (handoffKey) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('provider-handoff'), hashtext(${handoffKey}))`;
        const existing = handoffKey ? await tx.redirectLog.findUnique({ where: { handoffKey } }) : null;
        if (existing) {
          const metadata = metadataObject(existing.metadata);
          if (metadata.environment !== getPublicEnvironment()
            || (existing.visitorId !== visitorId && (!input.verifiedSearch || Boolean(existing.visitorId && visitorId)))
            || (input.resultBindingId || input.verifiedSearch ? existing.userId !== input.userId : existing.userId && existing.userId !== input.userId)
            || existing.type !== (input.type === "flight" ? "FLIGHT" : input.type === "hotel" ? "HOTEL" : "CAR")
            || existing.provider !== input.provider || metadata.resultId !== input.resultId
            || (visitorId && requestId && metadata.requestId !== requestId)
            || (operationalRequestId && metadata.operationalRequestId !== operationalRequestId)
            || (operationalHotelSnapshotId && metadata.operationalHotelSnapshotId !== operationalHotelSnapshotId)
            || (!input.verifiedSearch && input.operationalSessionId && metadata.operationalSessionId !== input.operationalSessionId)) return null;
          // Context changes may omit optional correlation on a retry. Preserve
          // the original attempt's reference, then recheck its current owner.
          correlationInput = { ...input, requestId: handoffTrackingId(metadata.requestId) };
          const retainedVisitor = existing.visitorId === visitorId ? visitorId : null;
          return { id: existing.id, created: false, visitorId: retainedVisitor, userId: input.userId,
            ...await correlate(tx, correlationInput, retainedVisitor) };
        }
        const correlation = await correlate(tx, input, visitorId);
        const reason = input.correlationReason ?? (correlation.correlation === "pending" ? "search_persistence_pending"
          : input.verifiedSearch && correlation.correlation === "rejected" ? "conflicting_evidence" : undefined);
        const redirect = await tx.redirectLog.create({ data: {
          handoffKey, userId: input.userId, visitorId,
          type: input.type === "flight" ? "FLIGHT" : input.type === "hotel" ? "HOTEL" : "CAR",
          provider: input.provider, route: input.route, price: input.price, currency: input.currency,
          destinationUrl: input.destinationUrl, userType: input.userId ? "user" : "guest",
          sourcePage: providerHandoffSourcePage(input.type, input.sourcePage) ?? "unknown",
          metadata: withEnvironmentMetadata({ ...applicationMetadata(input), resultId: input.resultId, ...(requestId && (visitorId || (!input.verifiedSearch && !operationalHotelSnapshotId && input.operationalSessionId)) ? { requestId } : {}), ...(operationalRequestId ? { operationalRequestId } : {}), ...(operationalHotelSnapshotId ? { operationalHotelSnapshotId } : {}), ...(input.operationalSessionId ? { operationalSessionId: input.operationalSessionId, ...(Number.isSafeInteger(input.operationalSessionExpiresAtMs) ? { operationalSessionExpiresAtMs: input.operationalSessionExpiresAtMs } : {}) } : {}),
            ...(input.verifiedSearch ? { verifiedSearchResult: { version: 1, bindingId: input.verifiedSearch.bindingId,
              owner: input.verifiedSearch.owner, ...(input.requestedAt !== undefined ? { acceptedAtMs: input.requestedAt } : {}) } } : {}),
            ...(!input.userId && !visitorId && input.operationalSessionId && input.analyticsRefusalObserved === true ? { analyticsRefusalObserved: true } : {}),
            ...(!input.userId && !visitorId && input.operationalSessionId && input.analyticsUndecidedObserved === true && input.analyticsRefusalObserved !== true ? { analyticsUndecidedObserved: true } : {}),
            ...(reason ? { correlationReason: reason } : {}),
            ...(!input.userId && !visitorId && input.operationalSessionId && getPublicEnvironment() === "staging" && input.guestAccess ? { guestAccess: input.guestAccess } : {}) }),
        }, select: { id: true } });
        return { id: redirect.id, created: true, visitorId, userId: input.userId,
          ...correlation };
      });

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
