import { trackAnalyticsEvent } from "@/services/analyticsService";
import { readOperationalSearchSession, operationalSessionMetadata } from "@/lib/operationalSearchSession";
import { applicationMetadata, type ApplicationSource } from "@/lib/application-source";
import { operationalGuestDeviceObservation, webHandoffDeviceObservation } from "@/lib/operationalGuestDeviceObservation";
import { providerHandoffSourcePage } from "@/lib/providerHandoffSourcePage";
import { resolveObservedActivityIdentity } from "@/services/requestActivityIdentity";
import { journeyEventKey, recordJourneyEvent } from "@/services/searchJourneyService";
import { kayakHotelSnapshot, resolveHotelOperationalBinding } from "@/services/travel/hotelOperationalBinding";
import { resolveRecordedHotelSnapshotRequest } from "@/services/travel/hotelHandoffSnapshotEvidence";
import { recordProviderRedirect, type AttributedHandoff, type HandoffReceipt, type ProviderHandoffActivity } from "./providerHandoffStore";
import { verifyHandoffSearchBinding, type HandoffSearchBinding, type HandoffCorrelationReason } from "./handoffSearchBinding";
import { acceptTravelResult, captureTravelResultProvenance, type TravelResultProvenance, type TravelResultSelection } from "./travelResultProvenance";
import { canIssueResultHandoffAuthorization, verifyResultHandoffAuthorization } from "./resultHandoffAuthorization";

export type { ProviderHandoffActivity } from "./providerHandoffStore";
type SearchEvidence = {
  binding?: HandoffSearchBinding;
  proof?: unknown;
  resultHandoffAuthorization?: unknown;
  authorizationScope?: string;
  references: readonly unknown[];
  requestedAt: number;
  acceptedAt?: number;
  authorizationExpiresAt?: number;
  selection?: TravelResultSelection;
  requireVerified?: boolean;
  requireDurable?: boolean;
  legacyExact?: boolean;
};
type PreparedSearchEvidence = SearchEvidence & {
  prepared?: {
    provenance: TravelResultProvenance;
    identity: ReturnType<typeof resolveObservedActivityIdentity>;
    startOptionalVisitor: () => void;
  };
};
type ActivityDependencies = {
  identity: typeof resolveObservedActivityIdentity;
  redirect: (input: AttributedHandoff) => Promise<unknown>;
  event: typeof trackAnalyticsEvent;
  journey?: typeof recordJourneyEvent;
  hotelBinding?: typeof resolveHotelOperationalBinding;
  hotelSnapshotSearch?: typeof resolveRecordedHotelSnapshotRequest;
};

const dependencies: ActivityDependencies = {
  identity: resolveObservedActivityIdentity,
  redirect: recordProviderRedirect,
  event: trackAnalyticsEvent,
  journey: recordJourneyEvent,
  hotelBinding: resolveHotelOperationalBinding,
  hotelSnapshotSearch: resolveRecordedHotelSnapshotRequest,
};

function handoffIdentity(request: Request, resolve: ActivityDependencies["identity"], beforeVisitor?: Promise<void>) {
  return resolve(request, undefined, beforeVisitor, true)
    .catch(() => ({ userId: null, visitorId: null, applicationSource: "UNKNOWN" as const }));
}

/** Capture the selected result and start ownership verification before deferring the write. */
export function prepareProviderHandoffEvidence(
  request: Request,
  input: Pick<ProviderHandoffActivity, "type" | "resultId">,
  evidence: SearchEvidence,
  resolve = dependencies.identity,
): PreparedSearchEvidence {
  const independentAuthorization = evidence.resultHandoffAuthorization !== undefined || Boolean(evidence.binding?.userId
    && evidence.authorizationScope && evidence.selection?.generation && evidence.proof === undefined
    && canIssueResultHandoffAuthorization(request));
  const provenance = evidence.acceptedAt === undefined || (!independentAuthorization && evidence.authorizationExpiresAt !== undefined
    && (!Number.isSafeInteger(evidence.authorizationExpiresAt) || evidence.authorizationExpiresAt <= evidence.acceptedAt)) ? undefined
    : captureTravelResultProvenance(evidence.binding, evidence.selection, input.type, input.resultId, evidence.acceptedAt);
  if (!provenance) return evidence;
  const visitor = Promise.withResolvers<void>();
  return { ...evidence, prepared: {
    provenance, identity: handoffIdentity(request, resolve, visitor.promise), startOptionalVisitor: visitor.resolve,
  } };
}

/** Schedule only after a verified provider URL is ready; this does not confirm a booking. */
export async function recordProviderHandoffActivity(
  request: Request,
  input: ProviderHandoffActivity,
  record: ActivityDependencies = dependencies,
  evidence?: PreparedSearchEvidence,
) {
  const prepared = evidence?.prepared ?? (evidence && prepareProviderHandoffEvidence(request, input, evidence, record.identity).prepared);
  prepared?.startOptionalVisitor();
  const identity = await (prepared?.identity ?? handoffIdentity(request, record.identity));
  const acceptedAt = evidence?.acceptedAt;
  const useResultAuthorization = evidence?.resultHandoffAuthorization !== undefined || Boolean(prepared?.provenance.selection.generation
    && evidence?.authorizationScope && evidence.binding?.userId && evidence.binding.userId === identity.userId
    && evidence.proof === undefined && canIssueResultHandoffAuthorization(request));
  const currentOperationalSession = readOperationalSearchSession(request, acceptedAt ?? evidence?.requestedAt);
  const verificationSession = useResultAuthorization || acceptedAt === undefined || acceptedAt === evidence?.requestedAt
    ? currentOperationalSession : readOperationalSearchSession(request, evidence?.requestedAt);
  const trustedTransport = identity.applicationSource === "IOS" ? "ios" : identity.applicationSource === "ANDROID" ? "android"
    : identity.applicationSource === "WEB" ? "web" : undefined;
  const resultVerification = useResultAuthorization && evidence?.binding && evidence.authorizationScope
    && prepared?.provenance.selection.generation && acceptedAt !== undefined && evidence.proof === undefined
    ? verifyResultHandoffAuthorization({
      request, binding: evidence.binding, scope: evidence.authorizationScope, proof: evidence.resultHandoffAuthorization,
      product: input.type, resultExpiresAt: prepared.provenance.selection.expiresAt, userId: identity.userId,
      session: currentOperationalSession, references: evidence.references, trustedTransport, now: acceptedAt,
    }) : undefined;
  const legacyPrivateExpired = evidence?.authorizationExpiresAt !== undefined
    && (!Number.isSafeInteger(evidence.authorizationExpiresAt) || evidence.authorizationExpiresAt <= evidence.requestedAt);
  const legacyVerification = !useResultAuthorization && evidence?.binding ? legacyPrivateExpired
    ? { reason: "expired_result_reference" as const } : verifyHandoffSearchBinding({
    request, binding: evidence.binding, proof: evidence.proof, references: evidence.references,
    product: input.type, userId: identity.userId, session: verificationSession, now: evidence.requestedAt,
  }) : undefined;
  const legacyAcceptance = prepared && evidence?.binding && legacyVerification && "verified" in legacyVerification
    && acceptedAt !== undefined ? verifyHandoffSearchBinding({
    request, binding: evidence.binding, proof: evidence.proof, references: evidence.references, product: input.type,
    userId: identity.userId, session: currentOperationalSession, now: acceptedAt,
  }) : undefined;
  const acceptedResultAuthorization = prepared && evidence?.authorizationScope && acceptedAt !== undefined
    && resultVerification && "verified" in resultVerification
    ? acceptTravelResult(prepared.provenance, resultVerification.verified, evidence.requestedAt, acceptedAt,
      { scope: evidence.authorizationScope, expiresAtMs: resultVerification.authorizationExpiresAt }) : undefined;
  const acceptedSearchResult = acceptedResultAuthorization ?? (prepared && evidence && acceptedAt !== undefined
    && legacyAcceptance && "verified" in legacyAcceptance
    ? acceptTravelResult(prepared.provenance, legacyAcceptance.verified, evidence.requestedAt, acceptedAt) : undefined);
  const verification = resultVerification ?? legacyVerification;
  const verifiedSearch = verification && "verified" in verification && (!useResultAuthorization || acceptedResultAuthorization)
    ? verification.verified : undefined;
  if ((evidence?.requireVerified || evidence?.requireDurable) && !verifiedSearch) return false;
  let correlationReason: HandoffCorrelationReason | undefined;
  if (verifiedSearch) {
    input = { ...input, operationalRequestId: verifiedSearch.requestId,
      requestId: identity.visitorId && input.requestId === verifiedSearch.requestId ? input.requestId : undefined };
  } else if (useResultAuthorization || (verification && "reason" in verification) || evidence?.proof !== undefined) {
    // A conflicting or unverified result proof cannot be replaced by a weaker reference.
    correlationReason = verification && "reason" in verification ? verification.reason : "invalid_result_reference";
    input = { ...input, requestId: undefined, operationalRequestId: undefined, operationalHotelSnapshotId: undefined };
  } else if (input.operationalHotelSnapshotId) {
    // The redirect route extracted this snapshot from its already validated,
    // server-cached selected offer. Do not manufacture Analytics attribution.
    const snapshot = input.type === "hotel" ? kayakHotelSnapshot({ id: input.resultId, provider: input.provider }) : undefined;
    let verified: string | undefined;
    if (snapshot === input.operationalHotelSnapshotId && verificationSession) {
      verified = await record.hotelBinding?.(snapshot, verificationSession, identity.userId).catch(() => undefined)
        ?? await record.hotelSnapshotSearch?.(snapshot, verificationSession, identity.userId, identity.visitorId).catch(() => undefined);
    }
    input = { ...input, operationalRequestId: verified,
      requestId: identity.visitorId && verified && input.requestId === verified ? input.requestId : undefined };
  } else if (evidence && !evidence.legacyExact) {
    // Legacy client references only identify a search. Without exact cached
    // offer evidence they cannot establish that it produced this result.
    input = { ...input, requestId: undefined, operationalRequestId: undefined };
  }
  if (evidence && !verifiedSearch && !input.requestId && !input.operationalRequestId && !correlationReason) {
    correlationReason = "missing_search_reference";
  }
  // The exact accepted result proves its transport even when the original
  // session has expired. Legacy proofs do not establish a native platform.
  const verifiedTransport = verifiedSearch && evidence?.binding?.transport;
  const verifiedApplicationSource: ApplicationSource | undefined = verifiedTransport === "web" ? "WEB"
    : acceptedResultAuthorization?.transport === "ios" ? "IOS"
    : acceptedResultAuthorization?.transport === "android" ? "ANDROID" : undefined;
  const attribution = verifiedApplicationSource && (!identity.applicationSource || identity.applicationSource === "UNKNOWN")
    ? { ...identity, applicationSource: verifiedApplicationSource } : identity;
  const originatingGuestSessionId = verifiedSearch?.owner === "guest" ? evidence?.binding?.sessionId : undefined;
  const guestAccess = operationalGuestDeviceObservation(request, attribution, currentOperationalSession?.id);
  const handoffDevice = verifiedTransport === "web" && attribution.applicationSource === "WEB"
    ? webHandoffDeviceObservation(request) : undefined;
  const guestTransferSessionExpiresAtMs = verifiedSearch?.owner === "guest-to-registered" ? verificationSession?.expiresAt.getTime() : undefined;
  const redirect = await record.redirect({ ...input, ...attribution,
    ...(verifiedSearch ? { verifiedSearch, requestedAt: evidence?.requestedAt } : {}),
    ...(acceptedSearchResult ? { acceptedSearchResult } : {}),
    ...(evidence?.binding ? { resultBindingId: evidence.binding.bindingId } : {}),
    ...(correlationReason ? { correlationReason } : {}),
    ...(currentOperationalSession ? operationalSessionMetadata(currentOperationalSession, request) : {}),
    ...(originatingGuestSessionId ? { originatingGuestSessionId } : {}),
    ...(guestTransferSessionExpiresAtMs ? { guestTransferSessionExpiresAtMs } : {}),
    ...(guestAccess ? { guestAccess } : {}),
    ...(handoffDevice ? { handoffDevice } : {}) }).catch(() => null);
  // A rejected/reused key or unavailable durable write must not create a
  // second, independent redirect count in the legacy analytics table.
  const receipt = redirect && typeof redirect === "object" && "id" in redirect
    ? redirect as HandoffReceipt : null;
  if (evidence?.requireDurable && receipt?.correlation !== "linked" && receipt?.correlation !== "pending") return false;
  if (redirect === null) return;
  const optionalAttribution = receipt ? { userId: receipt.userId, visitorId: receipt.visitorId }
    : { userId: identity.userId, visitorId: identity.visitorId };
  // The operational redirect is complete; only a consented visitor may produce optional events.
  if (!optionalAttribution.visitorId) return;
  if (receipt?.created !== false) {
    await Promise.allSettled([record.event({
      ...optionalAttribution,
      ...applicationMetadata(attribution),
      type: "REDIRECT",
      name: `${input.type}_partner_redirect`,
      metadata: { applicationSource: attribution.applicationSource ?? "UNKNOWN", provider: input.provider, route: input.route },
    })]);
  }

  const redirectLogId = receipt?.id ?? (typeof redirect === "string" ? redirect : null);
  if (redirectLogId) {
    const sourcePage = providerHandoffSourcePage(input.type, input.sourcePage);
    await record.journey?.({
      ...optionalAttribution,
      type: "PROVIDER_HANDOFF_STARTED",
      eventKey: journeyEventKey("redirect", redirectLogId),
      product: input.type === "flight" ? "FLIGHT" : input.type === "hotel" ? "HOTEL" : "CAR",
      provider: input.provider,
      redirectLogId,
      ...(receipt?.searchHistoryId && receipt.optionalSearchAssociation !== false ? { searchHistoryId: receipt.searchHistoryId } : {}),
      metadata: { applicationSource: attribution.applicationSource ?? "UNKNOWN", ...(sourcePage ? { sourcePage } : {}), resultId: input.resultId },
    });
  }
}
