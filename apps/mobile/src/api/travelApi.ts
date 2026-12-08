import { getApiBaseUrl } from "../config/apiUrl";
import { nativeHotelPerformance } from "../diagnostics/nativeHotelPerformance";
import { abortTravelRequest, travelAbortReason, describeTransportFailure, type TravelFailureCode } from "./travelTransportFailure";
import { applySessionRevocation, readSession, readStoredSession, subscribeSession, type StoredSession } from "../storage/sessionStorage";
import { Platform } from "react-native";
import type { CanonicalLocation } from "@/lib/locations/types";
import Constants from "expo-constants";
import { randomUUID } from "expo-crypto";
import type { PublicHotelProviderDetails } from "../../../../src/lib/hotels/hotelProviderDetails";
import type { NormalizedCarResult } from "../../../../src/lib/cars/types";
import type { PublicFlightResult, PublicHotelPropertyDetails, PublicHotelResult } from "../../../../src/lib/types";
import type { HotelRoomOption } from "../../../../src/lib/hotels/hotelRoomOptions";
import type { ContractResult, TravelSearchResponse } from "../../../../src/lib/travel/searchContract";
import type { FlightDetailsResponse } from "../../../../src/lib/flights/flightDetailsContract";
import { parseMobileExploreCatalogue, type MobileExploreCatalogue } from "./exploreCatalogueContract";
import { logFlightSearchCheckpoint } from "../features/search/flightSearchDiagnostics";
import { createSubmissionResults } from "../../../../src/shared/search/submissionResults";
import { createSearchDiagnostics, measureSearchPreparation } from "../../../../src/shared/search/diagnostics";
import { previewSoftwareHeaders } from "../diagnostics/softwareReport";
import { visitorIdentity } from "../features/privacy/visitorIdentity";
import type { JourneyEvent, JourneyEventResponse } from "../features/privacy/journeyEventCoordinator";
import { rememberJourneyResponseContext } from "../features/privacy/journeyResponseContext";
import { createNativeActivityDelivery } from "../features/privacy/nativeActivityDelivery";
import { reconcileOrdinarySession } from "../features/auth/authApi";
import { createProviderHandoffMetadata, type ProviderHandoffMetadataReader } from "../../../../src/lib/providerHandoffClient";
import { customerAccountActivityHeader } from "../../../../src/lib/customerAccountActivity";
import { correctedSavedMutationCommandKey, savedMutationCapability, savedMutationCapabilityHeader, savedMutationClockHeader,
  savedMutationCommandHeader, savedMutationCommandKey, savedMutationSearchHeader,
  savedMutationSearchReference } from "../../../../src/shared/savedMutationProtocol";
import { correctedPriceAlertMutationCommandKey, isPriceAlertMutationReceipt, priceAlertMutationCapability, priceAlertMutationCapabilityHeader,
  priceAlertMutationClockHeader, priceAlertMutationCommandHeader, priceAlertMutationCommandKey, priceAlertMutationResultHeader,
  priceAlertMutationResultReference, priceAlertMutationSearchHeader, priceAlertMutationSearchReference,
  type PriceAlertAction, type PriceAlertMutationScope } from "../../../../src/shared/priceAlertMutationProtocol";
import { nativePackageOriginalSessionHeader, nativePackageProtocol, nativePackageProtocolHeader,
  packageContinuityHeader, packageContinuityPattern, readResultHandoffAuthorization, resultHandoffAuthorizationHeader,
  resultHandoffProtocol, resultHandoffProtocolHeader, type NativePackageStagingHandoff } from "../../../../src/lib/resultHandoffAuthorizationWire";

export class TravelApiError extends Error {
  constructor(message: string, public status = 0, public code: TravelFailureCode = "network", public details?: Record<string, unknown>) { super(message); }
}

/** Stop awaiting cancelled search preparation; shared storage work keeps its ownership. */
function awaitSearchPreparation<T>(task: () => Promise<T>, signal: AbortSignal | undefined, cancelled: () => TravelApiError): Promise<T> {
  if (!signal) return task();
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const finish = (complete: () => void) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      complete();
    };
    const onAbort = () => finish(() => reject(cancelled()));
    if (signal.aborted) { onAbort(); return; }
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) { onAbort(); return; }
    try {
      Promise.resolve(task()).then(value => finish(() => resolve(value)), error => finish(() => reject(error)));
    } catch (error) { finish(() => reject(error)); }
  });
}

export type FlightResult = ContractResult<PublicFlightResult>;
export type NearbyFlightFare = Pick<PublicFlightResult, "price" | "currency">;
type FlightSearchResponse = TravelSearchResponse<PublicFlightResult> & { resultsCacheValidUntil?: number };
export type MobileFlightDetailsResponse = FlightDetailsResponse;
export type FlightRedirectResponse = { url: string };
export type HotelResult = ContractResult<PublicHotelResult>;
export type HotelSearchResponse = TravelSearchResponse<PublicHotelResult> & {
  warningCategory?: "provider_unavailable" | string;
  nextCursor?: string | null;
  progressive?: boolean;
  completed?: boolean;
  estimatedTotal?: number;
};
export type MobileHotelDetailsResponse = { hotel: PublicHotelResult; propertyDetails: PublicHotelPropertyDetails | null; locationDetails?: PublicHotelPropertyDetails | null; providerDetails?: PublicHotelProviderDetails | null; propertyOffers?: Array<{ hotel: PublicHotelResult; providerDetails: PublicHotelProviderDetails | null }>; roomOptions: HotelRoomOption[]; relatedHotels: PublicHotelResult[]; relatedHotelsHasMore?: boolean };
export type MobileHotelDetailsRequest = { id: string; destination: string; checkIn: string; checkOut: string; guests: number; rooms: number };
export type CarResult = ContractResult<NormalizedCarResult>;
export type PackageComponent = { status: "success" | "partial" | "empty" | "unavailable"; results: ((FlightResult & { providerHandoffAvailable?: boolean }) | HotelResult | CarResult)[]; warnings: string[]; warningCategory?: "unsupported_search"; source: string; requestId: string; nativeStagingHandoffs?: NativePackageStagingHandoff[] };
export type PackageSearchResponse = { mode: string; status: "success" | "partial" | "empty" | "unavailable"; requestId?: string; components: Partial<Record<"flight" | "hotel" | "car", PackageComponent>>; packageOffers: unknown[] };
export type MobileTrip = { id: string; providerConfirmationCode: string; providerName: string; tripType: string; status: "upcoming" | "past" | "cancelled"; origin: string | null; destination: string; departureDate: string; returnDate: string | null; travelerCount: number; currency: string; totalAmount: number | null; providerAction: { url: string; label: string; external: true } | null; providerConfirmed: boolean; providerConfirmedAt: string | null };
export type MobileFlightStatus =
  | { dataAvailable: false; providerName: string }
  | { dataAvailable: true; providerName: string; status: "scheduled" | "delayed" | "departed" | "arrived" | "cancelled" | "unknown"; flight: { flightNumber: string; carrierCode: string; originAirport: string; destinationAirport: string; scheduledDepartureAt: string; scheduledArrivalAt: string | null }; timing: { estimatedDepartureAt: string | null; actualDepartureAt: string | null; estimatedArrivalAt: string | null; actualArrivalAt: string | null }; lastUpdatedAt: string; freshness: "current" | "stale" };
export type MobileProfile = { fullName?: string | null; phoneNumber?: string | null; phoneCountryCode?: string | null; dateOfBirth?: string | null; gender?: string | null; nationality?: string | null; address?: string | null };
export type MobilePriceAlertStatus = "ACTIVE" | "PAUSED" | "TRIGGERED" | "EXPIRED";
export type MobilePriceAlert = { id: string; type: "FLIGHT" | "HOTEL" | "CAR"; origin: string | null; destination: string; targetPrice: string | null; mode?: "AUTOMATIC" | "TARGET"; currency: string | null; status: MobilePriceAlertStatus; createdAt: string; updatedAt: string; lastSeenPrice: string | null; lastCheckedAt: string | null; query: Record<string, unknown> };
export type CreateFlightPriceAlert = { type: "FLIGHT"; origin: string; destination: string; currency: string; query: Record<string, unknown> } & ({ mode: "AUTOMATIC"; baselinePrice: number } | { mode?: "TARGET"; targetPrice: number });
export type CreateHotelPriceAlert = { type: "HOTEL"; destination: string; targetPrice: number; mode: "TARGET"; currency: string; query: Record<string, unknown> };
export type CreateCarPriceAlert = { type: "CAR"; origin: string; destination: string; currency: string; query: Record<string, unknown> } & ({ mode: "AUTOMATIC"; baselinePrice: number } | { mode: "TARGET"; targetPrice: number });
export type NativePriceAlertSearchIntent = NativeSavedSearchIntent & { readResultId?: () => string | undefined };
type NativePriceAlertMutation = { expectedAccountEpoch: number; scope?: NativePriceAlertSearchIntent };
export type CurrencyRates = { base: string; rates: Record<string, number>; fetchedAt: string; source: string; stale?: boolean; cacheExpiresAt?: string };
export type MobileLocation = { source: "ipinfo-lite" | "fallback"; countryCode: string | null; country: string | null; continentCode: string | null; continent: string | null; ipDetected: boolean };
export type MobileNotificationType = "PRICE_ALERT" | "SUPPORT_UPDATE" | "ACCOUNT_UPDATE" | "SECURITY_UPDATE" | "SYSTEM" | "TRAVEL_INSIGHT";
export type MobileNotificationActionPath = "/price-alerts" | "/saved" | "/settings" | "/personal-information" | "/security" | "/support";
export type MobileNotification = { id: string; type: MobileNotificationType; title: string; body: string; actionPath: MobileNotificationActionPath | null; metadata: Record<string, unknown> | null; readAt: string | null; createdAt: string };
export type MobileNotificationPage = { items: MobileNotification[]; nextCursor: string | null };
export type CustomizationPreferences = { locale: string; currency: string; region: string; personalizeRecommendations: boolean };
export type SupportCategory = "search-help" | "price-alerts" | "redirect" | "account";
export type SupportTicketInput = { email: string; subject: string; category: SupportCategory; body: string; sourceContext?: { page: "mobile_support"; platform: "ios" | "android" } };
export type EmailPreferences = { receiveOptionalEmails: boolean; priceAlerts: boolean; travelInspiration: boolean; productUpdates: boolean; dealsRecommendations: boolean };
export type TravelPreferences = { homeAirport: string; preferredAirlines: string[]; notificationPreferences: { emailUpdates: boolean; priceAlertEmails: boolean; travelInspirationEmails: boolean } };
export type TravelPreferencesPatch = Partial<Pick<TravelPreferences, "homeAirport" | "preferredAirlines">>;
export type MobileSavedItem = { id: string; type: "flight" | "hotel" | "car" | "search"; [key: string]: unknown };
export type CreateMobileSavedItem = { type: "flight" | "hotel" | "car" | "search"; [key: string]: unknown };
export type SavedMutationReceipt = { mutationReceipt?: string };
export type NativeSavedSearchIntent = { context: number; requestId: string };
export type CreateMobileSavedItemResponse = { item: MobileSavedItem } & SavedMutationReceipt;
export type DeleteMobileSavedItemResponse = { success: true } & SavedMutationReceipt;
export type MobileRecentSearch = { id: string; type: "flight" | "hotel" | "car" | "package"; label: string; subtitle: string; href: string; params: unknown; createdAt: string; updatedAt: string };
export type CreateMobileRecentSearch = Omit<MobileRecentSearch, "createdAt" | "updatedAt">;
export type FeatureAvailability = { flightSearch: boolean; hotelSearch: boolean; carSearch: boolean; deals: boolean; priceAlerts: boolean };
export type MobilePasskey = { id:string; name:string; createdAt:string; lastUsedAt:string|null; deviceType:string|null; backedUp:boolean|null; label:string };
export type PasskeyRegistrationOptions = Record<string, unknown>;
export type SecurityOverview = { hasPassword: boolean; twoFactorEnabled: boolean; securityEmailAlerts: boolean };
export type SecuritySession = { id:string; client:string; platform:string|null; deviceLabel:string; browser:string|null; os:string|null; maskedIp:string|null; lastSeenAt:string; isCurrent:boolean };
export type TwoFactorSetup = { otpauthUri:string; manualSetupKey:string; expiresAt:string };
export type TwoFactorStatus = { enabled:boolean; method:string|null; enabledAt:string|null; disabledAt:string|null; recoveryCodesRemaining:number };
export type AccountDeletionRequest = { id:string; status:string; requestedAt:string; deletionScheduledAt:string; cancelledAt:string|null; completedAt:string|null; canReactivate:boolean };
export type HotelDestinationKind = "city" | "district" | "landmark" | "airport-area" | "custom";
export type HotelDestinationSuggestion = {
  id: string;
  name: string;
  country: string;
  countryCode: string;
  region?: string;
  kind: HotelDestinationKind;
  searchValue: string;
  aliases?: string[];
  canonical?: CanonicalLocation;
};
/** Allows the shared server orchestrator to finish polling slower providers. */
export const METASEARCH_REQUEST_TIMEOUT_MS = 35_000;

function apiErrorMessage(data: Record<string, unknown>) {
  if (typeof data.error === "string") return data.error;
  if (
    typeof data.error === "object" &&
    data.error !== null &&
    !Array.isArray(data.error) &&
    typeof (data.error as Record<string, unknown>).message === "string"
  ) {
    return (data.error as { message: string }).message;
  }
  return "Kurioticket could not complete this request.";
}

// Ephemeral operational search continuity; never persisted as analytics tracking.
const packageResults = createSubmissionResults<PackageSearchResponse>(5 * 60_000);
const packageContinuity = new Map<string, { credential: string; originalSession: string; expiresAt: number }>();
let packageContinuityOwner: string | null = null;
let operationalSearchCredential: string | null = null;
let operationalSearchActor: string | null = null;
const operationalCredentialListeners = new Set<() => void>();
export function subscribeOperationalSearchCredential(listener: () => void) {
  operationalCredentialListeners.add(listener);
  return () => { operationalCredentialListeners.delete(listener); };
}
function setOperationalSearchCredential(credential: string | null) {
  if (operationalSearchCredential === credential) return;
  operationalSearchCredential = credential;
  for (const listener of operationalCredentialListeners) {
    try { listener(); } catch { /* Optional presence observers cannot interrupt a search. */ }
  }
}
const operationalPaths = new Set(["/api/packages/search", "/api/flights/search", "/api/hotels/search", "/api/cars/search", "/api/mobile/v1/hotels/progressive", "/api/redirect", "/api/cars/handoff"]);
/** Identify the real Android application and transport, never a browser. */
export function carSearchClientHeaders(platform: string, version?: string): Record<string, string> {
  if (platform !== "android" || !version || !/^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?$/.test(version)) return {};
  return { "User-Agent": `KurioticketMobile/${version} (Android; Native) OkHttp` };
}
const operationalCredentialPattern = /^v(?:1\.[0-9a-f-]{36}\.[0-9]{10,13}\.(?:staging|production)|2\.[0-9a-f-]{36}\.[0-9]{10,13}\.(?:staging|production)\.(?:ios|android))\.[A-Za-z0-9_-]{43}$/;

/** New searches must not send near-expiry continuity: the server would
 * replace an expired credential without attributing that first request.
 * Provider handoffs do not mint replacements. Keep their existing, signed
 * correlation credential valid until its actual expiry. This never changes
 * account authorization, visitor consent or server-side signature checks. */
function usableOperationalSearchCredential(
  credential: string | null, platform: string, forSearch: boolean, now = Date.now(),
): string | null {
  if (!credential || !operationalCredentialPattern.test(credential)) return null;
  const parts = credential.split(".");
  const expiresAt = Number(parts[2]);
  const earliestExpiry = now + (forSearch ? 30_000 : 0);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= earliestExpiry) return null;
  if (parts[0] === "v2" && parts[4] !== platform) return null;
  return credential;
}
// Only successful first-party search responses can supply this temporary
// handoff context. No analytics identity, event queue or disk persistence.
const operationalSearchReferences = new Map<string, { epoch: number; credential: string; expiresAt: number }>();
const operationalRequestPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
type OperationalProduct = "flight" | "hotel" | "car";
const operationalSearchProducts = new Map<string, OperationalProduct>([
  ["/api/flights/search", "flight"], ["/api/hotels/search", "hotel"],
  ["/api/cars/search", "car"], ["/api/mobile/v1/hotels/progressive", "hotel"],
]);
type ResultHandoffProof = { proof: string; expiresAt: number; searchCredential: string | null };
const resultHandoffProofMaxLifetimeMs = 60 * 60_000;
// Results already carry their canonical request ID through native navigation.
// Keep the proof in memory, outside route parameters and optional journey data.
const resultHandoffProofs = new Map<string, ResultHandoffProof>();
type ResultAuthorizationGroup = ResultHandoffProof & {
  product: OperationalProduct; ids: Set<string>; requestId?: string; serverClockOffsetMs: number;
};
let resultAuthorizations: ResultAuthorizationGroup[] = [];
let resultHandoffOwner: string | null = null;
function observeResultHandoffOwner(owner: string | null) {
  // A direct guest sign-in may present the guest proof and original session.
  // Logout, account switch and loss of authenticated state clear all proofs.
  if (resultHandoffOwner !== null && resultHandoffOwner !== owner) {
    resultHandoffProofs.clear();
    resultAuthorizations = [];
  }
  resultHandoffOwner = owner;
}

function rememberResultAuthorization(
  product: OperationalProduct, data: Record<string, unknown>, values: unknown[], credential: string | null,
  responseDate: string | null, requestId?: string, progressive = false, source?: ResultAuthorizationGroup,
) {
  const authorization = readResultHandoffAuthorization(data);
  if (!authorization) return;
  const now = Date.now();
  resultAuthorizations = resultAuthorizations.filter(group => group.expiresAt > now);
  const original = source ?? (progressive && requestId
    ? resultAuthorizations.find(group => group.product === product && group.requestId === requestId) : undefined);
  const responseTime = Date.parse(responseDate ?? "");
  const serverClockOffsetMs = Number.isFinite(responseTime) ? responseTime - now : original?.serverClockOffsetMs ?? 0;
  const remainingMs = authorization.expiresAt - (now + serverClockOffsetMs);
  if (remainingMs <= 0) return;
  const ids = new Set(values.filter((id): id is string => typeof id === "string" && id.length > 0 && id.length <= 4096));
  if (progressive && requestId) {
    // An admitted continuation republishes the complete original snapshot.
    for (const group of resultAuthorizations) {
      if (group.product === product && group.requestId === requestId) {
        for (const id of group.ids) ids.add(id);
      }
    }
  }
  if (!ids.size) return;
  resultAuthorizations = resultAuthorizations.flatMap(group => {
    if (group.product !== product) return [group];
    const remaining = new Set([...group.ids].filter(id => !ids.has(id)));
    return remaining.size === group.ids.size ? [group] : remaining.size ? [{ ...group, ids: remaining }] : [];
  });
  resultAuthorizations.push({ product, ids, requestId, proof: authorization.proof,
    expiresAt: now + remainingMs, searchCredential: original?.searchCredential ?? credential, serverClockOffsetMs });
  resultAuthorizations = resultAuthorizations.slice(-64);
}

function readResultAuthorization(product: OperationalProduct, id: string) {
  const now = Date.now();
  resultAuthorizations = resultAuthorizations.filter(group => group.expiresAt > now);
  return resultAuthorizations.find(group => group.product === product && group.ids.has(id));
}

function returnedResultIds(results: unknown) {
  return Array.isArray(results) ? results.flatMap(result => result && typeof result === "object" && !result.sandboxDisplayOnly ? [result.id] : []) : [];
}
function rememberResultHandoffProof(
  product: OperationalProduct, data: Record<string, unknown>, credential: string | null, responseDate: string | null,
) {
  const { requestId, correlationProof, correlationProofExpiresAt } = data;
  const now = Date.now();
  if (typeof requestId !== "string" || !operationalRequestPattern.test(requestId)
      || typeof correlationProof !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(correlationProof)
      || typeof correlationProofExpiresAt !== "number" || !Number.isSafeInteger(correlationProofExpiresAt)) return;
  const serverNow = Date.parse(responseDate ?? "");
  const remainingMs = correlationProofExpiresAt - (Number.isFinite(serverNow) ? serverNow : now);
  if (remainingMs <= 0) return;
  for (const [key, entry] of resultHandoffProofs) {
    if (entry.expiresAt <= now) resultHandoffProofs.delete(key);
  }
  const key = `${product}:${requestId.toLowerCase()}`;
  const previous = resultHandoffProofs.get(key);
  // Preserve the first grant and original session through progressive pages.
  if (previous) return;
  while (resultHandoffProofs.size >= 64) resultHandoffProofs.delete(resultHandoffProofs.keys().next().value!);
  resultHandoffProofs.set(key, {
    proof: correlationProof, expiresAt: now + Math.min(remainingMs, resultHandoffProofMaxLifetimeMs), searchCredential: credential,
  });
}
function rememberOperationalSearchResponse(product: OperationalProduct, value: unknown, epoch: number, credential: string | null) {
  if (epoch !== accountEpoch || !credential || typeof value !== "string" || !operationalRequestPattern.test(value)) return;
  const now = Date.now();
  const expiresAt = Number(credential.split(".")[2]);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= now) return;
  for (const [id, reference] of operationalSearchReferences) {
    if (reference.expiresAt <= now) operationalSearchReferences.delete(id);
  }
  const id = `${product}:${value.toLowerCase()}`;
  operationalSearchReferences.delete(id);
  while (operationalSearchReferences.size >= 64) operationalSearchReferences.delete(operationalSearchReferences.keys().next().value!);
  operationalSearchReferences.set(id, { epoch, credential, expiresAt });
}

let accountEpoch = 0;
let observedSessionToken: string | null | undefined;
/** Consent may reuse a valid anonymous search credential in the configured
 * environment. Never mint a credential, extend its expiry or carry it across
 * account boundaries. The server verifies the actual signature. */
export function readExistingGuestConsentCredential(): string | null {
  const platform = Platform.OS;
  if ((platform !== "ios" && platform !== "android") || observedSessionToken !== null
      || operationalSearchActor !== null || !operationalSearchCredential) return null;
  const base = getApiBaseUrl(platform, __DEV__);
  if (!base.ok) return null;
  const environment = base.baseUrl === "https://staging.kurioticket.com" ? "staging"
    : base.baseUrl === "https://kurioticket.com" ? "production" : null;
  if (!environment) return null;
  const credential = operationalSearchCredential;
  if (!operationalCredentialPattern.test(credential)) return null;
  const parts = credential.split(".");
  const expiresAt = Number(parts[2]);
  const now = Date.now();
  return parts[0] === "v2" && parts[3] === environment && parts[4] === platform
    && Number.isSafeInteger(expiresAt) && expiresAt > now && expiresAt <= now + 30 * 60_000
    ? credential : null;
}

/** Presence remains deliberately staging-only. */
export function readExistingGuestOperationalSearchCredential(): string | null {
  const base = getApiBaseUrl(Platform.OS, __DEV__);
  return base.ok && base.baseUrl === "https://staging.kurioticket.com"
    ? readExistingGuestConsentCredential() : null;
}
const accountPath = /^\/api\/mobile\/v1\/(?:profile|email-change|saved|recent-searches|price-alerts|trips|travel-preferences|customization-preferences|email-preferences|notifications|security)(?:[/?]|$)/;
function observeTravelSession(session: StoredSession | null) {
  const token = session?.token ?? null;
  if (token === observedSessionToken) return;
  if (observedSessionToken !== undefined) {
    accountEpoch++;
    packageResults.clear();
  }
  observedSessionToken = token;
  const nextOwner = session?.user?.id ?? null;
  if (nextOwner !== packageContinuityOwner) packageContinuity.clear();
  packageContinuityOwner = nextOwner;
  observeResultHandoffOwner(session?.user?.id ?? null);
  setOperationalSearchCredential(null);
  operationalSearchReferences.clear();
}
subscribeSession?.(observeTravelSession);

export type NativeAccountActivityIntent = { context: number; eventId: string };

/** Capture optional account activity before an explicit action enters any
 * debounce or synchronization queue. No analytics choice blocks the mutation. */
export function captureNativeAccountActivity(): NativeAccountActivityIntent | undefined {
  if (Platform.OS !== "ios" && Platform.OS !== "android") return;
  const context = visitorIdentity.trackingContext();
  if (context === null) return;
  try { return { context, eventId: randomUUID() }; }
  catch { return; }
}

/** Keep Price Alerts confirmed from a control on the same signed-in session. */
export function captureNativePriceAlertMutation(scope?: NativePriceAlertSearchIntent): NativePriceAlertMutation {
  return { expectedAccountEpoch: accountEpoch, scope };
}

type HandoffTransport = { body: unknown; searchCredential?: string | null; serverClockOffsetMs?: number };
type HandoffIdentity = { current: boolean; registered: boolean };
const mobileSavedPath = "/api/mobile/v1/saved";
const mobilePriceAlertsPath = "/api/mobile/v1/price-alerts";
type AccountMutationProtocol = {
  path: string;
  commandHeader: string;
  searchHeader: string;
  resultHeader?: string;
  capabilityHeader: string;
  clockHeader: string;
  capability: string;
  commandKey: (uuid: string) => string;
  correctedCommandKey: (key: string, hint: string | null) => string | null;
  searchReference: (value: unknown) => string | undefined;
};

const savedMutationProtocol: AccountMutationProtocol = {
  path: mobileSavedPath, commandHeader: savedMutationCommandHeader, searchHeader: savedMutationSearchHeader,
  capability: savedMutationCapability, capabilityHeader: savedMutationCapabilityHeader, clockHeader: savedMutationClockHeader,
  commandKey: savedMutationCommandKey, correctedCommandKey: correctedSavedMutationCommandKey, searchReference: savedMutationSearchReference,
};
const priceAlertMutationProtocol: AccountMutationProtocol = {
  path: mobilePriceAlertsPath, commandHeader: priceAlertMutationCommandHeader, searchHeader: priceAlertMutationSearchHeader,
  resultHeader: priceAlertMutationResultHeader, capability: priceAlertMutationCapability,
  capabilityHeader: priceAlertMutationCapabilityHeader, clockHeader: priceAlertMutationClockHeader,
  commandKey: priceAlertMutationCommandKey, correctedCommandKey: correctedPriceAlertMutationCommandKey,
  searchReference: priceAlertMutationSearchReference,
};

type AccountMutationBinding = {
  protocol: AccountMutationProtocol;
  owner?: { userId: string; epoch: number };
  canReplay?: boolean;
  clockHint?: string | null;
  searchIntent?: NativePriceAlertSearchIntent;
  submittedScope?: PriceAlertMutationScope | null;
};

function bindMutationScope(binding: AccountMutationBinding) {
  const intent = binding.searchIntent;
  const requestId = intent && visitorIdentity.trackingContext() === intent.context
    ? binding.protocol.searchReference(intent.requestId) : undefined;
  const resultId = requestId && intent?.readResultId ? priceAlertMutationResultReference(intent.readResultId()) : undefined;
  const current = requestId && (!intent?.readResultId || resultId) ? { requestId, ...(resultId ? { resultId } : {}) } : null;
  if (binding.submittedScope === undefined) binding.submittedScope = current;
  if (binding.submittedScope && (binding.submittedScope.requestId !== current?.requestId || binding.submittedScope.resultId !== current?.resultId)) {
    // Changing the scope of an already submitted command would replace its
    // original intent. A stale consent generation cannot replay that command.
    throw new TravelApiError("Request cancelled.", 0, "cancelled");
  }
  return binding.submittedScope;
}

async function request<T>(path: string, init: RequestInit = {}, options: { signal?: AbortSignal; timeoutMs?: number; requestId?: string; diagnosticRequestId?: string; sandboxDisplay?: boolean; visitorContext?: number; accountActivity?: NativeAccountActivityIntent; handoff?: (identity: HandoffIdentity) => HandoffTransport; continuationRequestId?: string | null; expectedUserId?: string; expectedAccountEpoch?: number; session?: StoredSession; flightDetailsResultId?: string; nativePackageStage?: boolean; nativePackageStaging?: boolean; mutationBinding?: AccountMutationBinding } = {}) {
  const requestStartedAt = Date.now();
  const product = path === "/api/flights/search" ? "flight" : path === "/api/cars/search" ? "car" : "hotel";
  const searchProduct = operationalSearchProducts.get(path);
  const packageSearch = path === "/api/packages/search";
  const packageSubmission = packageSearch && options.nativePackageStage && options.requestId && operationalRequestPattern.test(options.requestId)
    ? options.requestId : undefined;
  const diagnosticId = searchProduct ? options.requestId : undefined;
  const diagnosticStartedAt = performance.now();
  let trace = createSearchDiagnostics(product, diagnosticId, "native", { platform: Platform.OS, span: "transport", startedAt: diagnosticStartedAt });
  trace("initiation");
  const base = getApiBaseUrl(Platform.OS, __DEV__);
  if (!base.ok) { trace("terminal", { category: "configuration" }); throw new TravelApiError(base.message, 0, "configuration"); }
  const startingEpoch = accountEpoch;
  if (options.expectedAccountEpoch !== undefined && options.expectedAccountEpoch !== startingEpoch) throw new TravelApiError("Account changed. Discarding the previous request.", 0, "cancelled");
  const preparationSignal = searchProduct || packageSearch ? options.signal : undefined;
  let preparationCancellation: TravelApiError | undefined;
  const cancelledPreparation = () => {
    const reason = travelAbortReason(preparationSignal);
    const code = reason === "ui-deadline" || reason === "superseded" ? reason : "cancelled";
    return preparationCancellation ??= new TravelApiError(code === "ui-deadline" ? "Flight search took too long. Please try again." : "Request cancelled.", 0, code);
  };
  const prepare = async <V,>(stage: "session" | "visitor-headers", task: () => Promise<V>, fallback: V): Promise<V> => {
    try { return await measureSearchPreparation(trace, stage, () => awaitSearchPreparation(task, preparationSignal, cancelledPreparation)); }
    catch (error) {
      if (preparationCancellation && error === preparationCancellation) { trace("terminal", { category: preparationCancellation.code }); throw error; }
      return fallback;
    }
  };
  const restoredSession = options.session ?? await prepare<StoredSession | null | undefined>("session", () => {
    const hotelRequest = path === "/api/hotels/search" || path === "/api/mobile/v1/hotels/progressive" || path.startsWith("/api/hotels/details?");
    if (!hotelRequest) return readSession();
    const observation = nativeHotelPerformance(options.diagnosticRequestId ?? options.requestId, "request", options.signal);
    return observation.prepare(() => readSession()).finally(() => observation.dispose());
  }, undefined);
  const session = restoredSession ?? null;
  const ordinarySession = session?.recovery ? null : session;
  const actor = ordinarySession?.user?.id ?? null;
  if (restoredSession === undefined && startingEpoch === accountEpoch) visitorIdentity.sessionUnavailable();
  if (!options.session && restoredSession !== undefined && startingEpoch === accountEpoch) observeTravelSession(ordinarySession);
  const epoch = accountEpoch;
  const accountOwned = accountPath.test(path);
  if (options.expectedAccountEpoch !== undefined && options.expectedAccountEpoch !== epoch) {
    if (!actor && restoredSession === null) throw new TravelApiError("Authentication required.", 401, "http");
    throw new TravelApiError("Account changed. Discarding the previous request.", 0, "cancelled");
  }
  if (options.expectedUserId && actor !== options.expectedUserId) throw new TravelApiError("Account changed. Refresh before trying again.", 0, "cancelled");
  if (options.visitorContext !== undefined && (startingEpoch !== epoch || (ordinarySession?.token ?? null) !== observedSessionToken)) {
    throw new TravelApiError("Account changed. Discarding the previous activity.", 0, "cancelled");
  }
  const currentIdentity = () => restoredSession !== undefined && epoch === accountEpoch
    && (ordinarySession?.token ?? null) === observedSessionToken;
  const mutationBinding = options.mutationBinding;
  if (mutationBinding?.owner && (mutationBinding.owner.userId !== actor || mutationBinding.owner.epoch !== epoch || !currentIdentity())) {
    throw new TravelApiError("Account changed. Discarding the previous request.", 0, "cancelled");
  }
  if (currentIdentity() && operationalSearchActor !== actor) {
    operationalSearchActor = actor;
    setOperationalSearchCredential(null);
    operationalSearchReferences.clear();
  }
  const accountActivity = options.accountActivity;
  const prepareAccountActivity = Boolean(accountActivity && accountOwned && actor && startingEpoch === epoch
    && ordinarySession?.token === observedSessionToken && visitorIdentity.trackingContext() === accountActivity.context);
  const preparedVisitorHeaders = currentIdentity()
    ? await prepare("visitor-headers", () => visitorIdentity.headers(path, ordinarySession, prepareAccountActivity, currentIdentity), {})
    : {};
  const requestVisitorContext = "x-kt-visitor" in preparedVisitorHeaders && currentIdentity()
    ? visitorIdentity.trackingContextForHeaders(preparedVisitorHeaders) : null;
  const visitorHeaders = requestVisitorContext === null ? {} : preparedVisitorHeaders;
  const confirmedAccountActivity = accountActivity && prepareAccountActivity && epoch === accountEpoch && requestVisitorContext === accountActivity.context
    ? accountActivity.eventId : undefined;
  // Session/storage work may have changed consent or account ownership since an
  // optional event was queued. Never send it under the replacement identity.
  if (options.signal?.aborted || (options.visitorContext !== undefined && (requestVisitorContext !== options.visitorContext || epoch !== accountEpoch))) {
    trace("terminal", { category: "cancelled" });
    throw new TravelApiError("Request cancelled.", 0, "cancelled");
  }
  if (accountOwned && epoch !== accountEpoch) throw new TravelApiError("Account changed. Discarding the previous request.", 0, "cancelled");
  const controller = new AbortController();
  const onAbort = () => { trace("cancelled", { category: typeof travelAbortReason(options.signal) === "string" ? String(travelAbortReason(options.signal)) : "cancelled" }); abortTravelRequest(controller, String(travelAbortReason(options.signal) ?? "cancelled")); };
  options.signal?.addEventListener("abort", onAbort, { once: true });
  const deadlineMs = options.timeoutMs ?? 20000;
  const timerStartedAt = performance.now();
  trace("timer-start", { deadlineMs });
  const timeout = setTimeout(() => { trace("timer-expired", { deadlineMs, category: "timeout" }); abortTravelRequest(controller, "timeout"); }, deadlineMs);
  const detailsObservation = path.startsWith("/api/hotels/details?")
    ? nativeHotelPerformance(options.diagnosticRequestId, "request", options.signal) : null;
  try {
    const continuation = options.continuationRequestId !== undefined;
    const continuationKey = options.continuationRequestId ? `hotel:${options.continuationRequestId.toLowerCase()}` : null;
    const continuationCredential = continuationKey ? operationalSearchReferences.get(continuationKey)?.credential ?? null : null;
    const cachedOperationalCredential = operationalPaths.has(path) && currentIdentity() && actor === operationalSearchActor
      ? continuation ? continuationCredential : operationalSearchCredential
      : null;
    const activeSearchCredential = usableOperationalSearchCredential(
      cachedOperationalCredential, Platform.OS, Boolean(searchProduct || packageSubmission) && !continuation,
    );
    const previousPackageContinuity = packageSubmission && currentIdentity() ? packageContinuity.get(packageSubmission) : undefined;
    const packageContinuation = previousPackageContinuity && previousPackageContinuity.expiresAt > Date.now()
      ? previousPackageContinuity : undefined;
    // Only a new search uses the pre-expiry refresh margin; provider handoffs
    // retain the credential and its search references until actual expiry.
    if (cachedOperationalCredential && !activeSearchCredential && cachedOperationalCredential === operationalSearchCredential) {
      setOperationalSearchCredential(null);
    }
    // Read the handoff after storage and consent have settled. A proof-backed
    // handoff may use its original credential while valid, never a replacement.
    const handoffIdentity = (!options.handoff && !options.flightDetailsResultId) || currentIdentity();
    const handoff = options.handoff?.({ current: handoffIdentity, registered: Boolean(actor) });
    const detailsAuthorization = options.flightDetailsResultId && currentIdentity()
      ? readResultAuthorization("flight", options.flightDetailsResultId) : undefined;
    const selectedCredential = handoff?.searchCredential ?? detailsAuthorization?.searchCredential;
    const sentOperationalCredential = handoff?.searchCredential === undefined && !detailsAuthorization ? activeSearchCredential
      : usableOperationalSearchCredential(selectedCredential ?? null, Platform.OS, false,
        Date.now() + (handoff?.serverClockOffsetMs ?? detailsAuthorization?.serverClockOffsetMs ?? 0));
    // Report a local choice only on an already requested guest operation. This
    // header is not an identity, consent grant, or permission for analytics.
    const choice = visitorIdentity.snapshot();
    const observedChoice = operationalPaths.has(path) && currentIdentity() && !actor && handoffIdentity
      && choice.loaded && !choice.tracking && !("x-kt-visitor" in visitorHeaders)
      ? choice.choice === "declined" ? "declined" : choice.choice === "unknown" ? "undecided" : null
      : null;
    detailsObservation?.mark("fetch-start", "hotel-details");
    if (mutationBinding && actor && currentIdentity()) mutationBinding.owner ??= { userId: actor, epoch };
    const mutationMethod = init.method === "POST" || init.method === "PATCH" || init.method === "DELETE";
    const mutationScope = mutationBinding?.owner && mutationMethod && currentIdentity() ? bindMutationScope(mutationBinding) : null;
    const response = await fetch(`${base.baseUrl}${path}`, {
      ...init,
      ...(handoff ? { body: JSON.stringify(handoff.body) } : {}),
      signal: controller.signal,
      headers: {
        ...(options.sandboxDisplay ? {"x-sandbox-results-policy":"1"} : {}),
        Accept: "application/json",
        "Content-Type": "application/json",
        ...((path === "/api/cars/search" || (/^https:\/\/(?:www\.)?kurioticket\.com$/.test(base.baseUrl) && ["/api/flights/search","/api/hotels/search","/api/mobile/v1/hotels/progressive"].includes(path))) ? carSearchClientHeaders(Platform.OS, Constants.expoConfig?.version) : {}),
        "X-Mobile-Platform": Platform.OS,
        ...(operationalPaths.has(path) && (Platform.OS === "android" || Platform.OS === "ios") ? { "X-Kt-Search-Protocol": "v2" } : {}),
        ...((operationalPaths.has(path) || options.flightDetailsResultId) && (Platform.OS === "android" || Platform.OS === "ios")
          ? { [resultHandoffProtocolHeader]: resultHandoffProtocol } : {}),
        ...(packageSubmission || options.nativePackageStaging ? { [nativePackageProtocolHeader]: nativePackageProtocol } : {}),
        ...(packageContinuation ? { [packageContinuityHeader]: packageContinuation.credential,
          [nativePackageOriginalSessionHeader]: packageContinuation.originalSession } : {}),
        ...(detailsAuthorization ? { [resultHandoffAuthorizationHeader]: detailsAuthorization.proof } : {}),
        ...(Constants.expoConfig?.version ? { "X-Mobile-App-Version": Constants.expoConfig.version } : {}),
        ...previewSoftwareHeaders(path, base.baseUrl),
        ...(handoffIdentity && session?.token ? { Authorization: `Bearer ${session.token}` } : {}),
        ...(handoffIdentity && (!accountOwned || confirmedAccountActivity) ? visitorHeaders : {}),
        ...(confirmedAccountActivity ? { [customerAccountActivityHeader]: confirmedAccountActivity } : {}),
        ...(sentOperationalCredential ? { "X-Kt-Search-Session": sentOperationalCredential } : {}),
        ...(observedChoice ? { "X-Kt-Analytics-Choice": observedChoice } : {}),
        ...(options.requestId ? { "X-Search-Request-Id": options.requestId } : {}),
        ...(mutationScope && mutationBinding ? { [mutationBinding.protocol.searchHeader]: mutationScope.requestId } : {}),
        ...(mutationScope?.resultId && mutationBinding?.protocol.resultHeader ? { [mutationBinding.protocol.resultHeader]: mutationScope.resultId } : {}),
        ...init.headers,
      },
    });
    if (mutationBinding?.owner && currentIdentity()) {
      if (response.ok) mutationBinding.canReplay = response.headers.get(mutationBinding.protocol.capabilityHeader) === mutationBinding.protocol.capability;
      if (response.status === 400) mutationBinding.clockHint = response.headers.get(mutationBinding.protocol.clockHeader);
    }
    detailsObservation?.mark("response-received", "hotel-details");
    trace("response-received", { status: response.status, bytes: Number(response.headers.get("content-length")) || undefined });
    let responseOperationalCredential = sentOperationalCredential;
    if ((searchProduct || packageSearch) && currentIdentity() && actor === operationalSearchActor) {
      const credential = response.headers.get("X-Kt-Search-Session");
      if (credential && operationalCredentialPattern.test(credential)) {
        setOperationalSearchCredential(credential);
        responseOperationalCredential = credential;
      }
    }
    if (path === "/api/flights/search") {
      logFlightSearchCheckpoint("flight-search:response-received", {
        requestId: options.requestId,
        responseBytes: response.headers.get("content-length"),
        elapsedMs: Date.now() - requestStartedAt,
        platform: Platform.OS,
      });
    }
    const jsonStartedAt = performance.now();
    trace("body-start");
    let parsed: unknown;
    try {
      parsed = await response.json();
    } catch (error) {
      const failure = describeTransportFailure(error, controller.signal, options.signal, "body");
      throw new TravelApiError(failure.message, failure.code === "invalid-json" ? response.status : 0, failure.code);
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new TravelApiError("The search provider returned an invalid response.", response.status, "invalid-schema");
    }
    const data = parsed as Record<string, unknown>;
    // Progressive responses may establish a canonical server search ID distinct
    // from the first-party client attempt ID. Neither ID is a supplier track ID.
    if (diagnosticId && typeof data.requestId === "string" && data.requestId !== diagnosticId && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(data.requestId)) {
      trace = createSearchDiagnostics(product, data.requestId, "native", { platform: Platform.OS, span: "transport", startedAt: diagnosticStartedAt });
      trace("correlation", { relatedRequestId: diagnosticId });
    }
    if (response.ok && ((searchProduct && !Array.isArray(data.results))
      || (packageSearch && (!data.components || typeof data.components !== "object"
        || Array.isArray(data.components) || !Array.isArray(data.packageOffers))))) {
      throw new TravelApiError("The search provider returned an invalid response.", response.status, "invalid-schema");
    }
    if ((accountOwned || options.expectedUserId) && epoch !== accountEpoch) throw new TravelApiError("Account changed. Discarding the previous response.", 0, "cancelled");
    const responseJsonMs = performance.now() - jsonStartedAt;
    trace("body-complete", { durationMs: responseJsonMs, count: Array.isArray(data.results) ? data.results.length : undefined });
    if (path === "/api/flights/search") {
      logFlightSearchCheckpoint("flight-search:parsed", {
        requestId: options.requestId,
        resultCount: Array.isArray(data.results) ? data.results.length : undefined,
        elapsedMs: Date.now() - requestStartedAt,
        platform: Platform.OS,
      });
    }
    if (!response.ok) {
      if (response.status === 401 && accountOwned && ordinarySession) {
        await reconcileOrdinarySession(ordinarySession).catch(() => undefined);
        if (epoch !== accountEpoch) throw new TravelApiError("Account changed. Discarding the previous response.", 0, "cancelled");
      }
      const code = response.status === 400 ? "validation" : response.status === 429 ? "rate-limit" : response.status === 503 ? "unavailable" : response.status >= 500 ? "server" : "http";
      throw new TravelApiError(apiErrorMessage(data), response.status, code, data);
    }
    if (path === "/api/flights/search") {
      const mobileRoundTripMs = Date.now() - requestStartedAt;
      data.mobileRoundTripMs = mobileRoundTripMs;
    }
    if (searchProduct) {
      if (currentIdentity()) {
        if (!continuation) rememberOperationalSearchResponse(searchProduct, data.requestId, epoch, responseOperationalCredential);
        rememberResultHandoffProof(searchProduct, data, continuation ? sentOperationalCredential : responseOperationalCredential, response.headers.get("Date"));
        rememberResultAuthorization(searchProduct, data, returnedResultIds(data.results),
          continuation ? sentOperationalCredential : responseOperationalCredential, response.headers.get("Date"),
          typeof data.requestId === "string" && operationalRequestPattern.test(data.requestId) ? data.requestId.toLowerCase() : undefined, continuation);
      }
      delete data.correlationProof;
      delete data.correlationProofExpiresAt;
    }
    if (options.flightDetailsResultId && currentIdentity() && Array.isArray(data.resultHandoffAuthorizationResultIds)) {
      rememberResultAuthorization("flight", data, data.resultHandoffAuthorizationResultIds,
        detailsAuthorization?.searchCredential ?? null, response.headers.get("Date"), detailsAuthorization?.requestId, false, detailsAuthorization);
    }
    if (searchProduct || options.flightDetailsResultId) {
      delete data.resultHandoffAuthorization;
      delete data.resultHandoffAuthorizationExpiresAt;
      delete data.resultHandoffAuthorizationResultIds;
    }
    if (packageSearch) {
      const responseDate = response.headers.get("Date");
      const now = Date.now();
      const serverNow = Date.parse(responseDate ?? "");
      const packageCredential = packageSubmission ? response.headers.get(packageContinuityHeader) : null;
      const packageExpiry = packageCredential
        ? now + Number(packageContinuityPattern.exec(packageCredential)?.[1]) - (Number.isFinite(serverNow) ? serverNow : now)
        : NaN;
      if (packageSubmission && currentIdentity() && data.requestId === packageSubmission && packageCredential &&
          responseOperationalCredential?.startsWith("v2.") && packageExpiry > Date.now()) {
        for (const [id, entry] of packageContinuity) if (entry.expiresAt <= Date.now()) packageContinuity.delete(id);
        if (packageContinuity.size >= 16) packageContinuity.delete(packageContinuity.keys().next().value!);
        packageContinuity.set(packageSubmission, { credential: packageCredential, originalSession: responseOperationalCredential, expiresAt: packageExpiry });
      }
      const components = data.components as Partial<Record<OperationalProduct, Record<string, unknown>>>;
      for (const product of ["flight", "hotel", "car"] as const) {
        const component = components[product];
        if (!component || typeof component !== "object") continue;
        const componentRequestId = component.requestId;
        if (currentIdentity() && typeof componentRequestId === "string" && operationalRequestPattern.test(componentRequestId)) {
          rememberResultHandoffProof(product, component, responseOperationalCredential, responseDate);
          rememberResultAuthorization(product, component, returnedResultIds(component.results),
            responseOperationalCredential, responseDate, componentRequestId.toLowerCase());
        }
        delete component.correlationProof;
        delete component.correlationProofExpiresAt;
        delete component.resultHandoffAuthorization;
        delete component.resultHandoffAuthorizationExpiresAt;
      }
    }
    if (searchProduct || path === "/api/packages/search") rememberJourneyResponseContext(data, requestVisitorContext);
    trace("terminal", { category: "success", count: Array.isArray(data.results) ? data.results.length : undefined, completed: data.completed !== false && !data.nextCursor });
    return data as T;
  } catch (error) {
    if (error instanceof TravelApiError) { trace("terminal", { category: error.code }); throw error; }
    const failure = describeTransportFailure(error, controller.signal, options.signal, "fetch");
    trace("terminal", { category: failure.code });
    throw new TravelApiError(failure.message, 0, failure.code);
  } finally { detailsObservation?.dispose(); clearTimeout(timeout); options.signal?.removeEventListener("abort", onAbort); trace("timer-stop", { durationMs: performance.now() - timerStartedAt }); }
}

function requestAccountMutation<T>(protocol: AccountMutationProtocol, path: string, method: "POST" | "PATCH" | "DELETE", payload: unknown,
  expectedUserId?: string, searchIntent?: NativePriceAlertSearchIntent, expectedAccountEpoch?: number) {
  let key: string | undefined;
  if (Platform.OS === "ios" || Platform.OS === "android") {
    try { key = protocol.commandKey(randomUUID()) || undefined; }
    catch { /* A command key is optional on a working legacy mutation. */ }
  }
  const mutationBinding: AccountMutationBinding | undefined = key ? { protocol, searchIntent } : undefined;
  const body = JSON.stringify(payload);
  const attempt = (command?: string) => request<T>(path, {
    method, body, ...(command ? { headers: { [protocol.commandHeader]: command } } : {}),
  }, { expectedUserId, expectedAccountEpoch, mutationBinding });
  const response = (async () => {
    try { return await attempt(key); }
    catch (error) {
      const owner = mutationBinding?.owner;
      if (!key || !mutationBinding || !owner || owner.epoch !== accountEpoch || !(error instanceof TravelApiError)) throw error;

      // The server only supplies this hint on a definitive rejection before any
      // mutation. Never replace a key after an ambiguous loss or a repeat attempt.
      if (error.status === 400 && error.code === "validation" && mutationBinding.clockHint) {
        const corrected = protocol.correctedCommandKey(key, mutationBinding.clockHint);
        if (corrected) return attempt(corrected);
      }
      if (error.code !== "network" && error.code !== "timeout") throw error;

      // Only replay on a server that understands this command key. An ambiguous
      // loss may occur before headers, so verify with a bounded, same-session read.
      if (!mutationBinding.canReplay) {
        try { await request(protocol.path, { cache: "no-store" }, { expectedUserId: owner.userId, expectedAccountEpoch, mutationBinding, timeoutMs: 4000 }); }
        catch { throw error; }
      }
      if (!mutationBinding.canReplay || owner.epoch !== accountEpoch) throw error;
      return attempt(key);
    }
  })();
  return { response, submittedScope: () => mutationBinding?.submittedScope };
}

function requestSavedMutation<T>(method: "POST" | "DELETE", payload: CreateMobileSavedItem,
  expectedUserId?: string, searchIntent?: NativeSavedSearchIntent) {
  return requestAccountMutation<T>(savedMutationProtocol, mobileSavedPath, method, payload, expectedUserId,
    payload.type === "search" ? undefined : searchIntent).response;
}

type NativePriceAlertEvent = PriceAlertMutationScope & { eventId: string; mutationReceipt: string; action: PriceAlertAction };
const priceAlertActivity = createNativeActivityDelivery<NativePriceAlertEvent>({
  context: visitorIdentity.trackingContext,
  send: (event, visitorContext, signal) => request<{ accepted: boolean; retryable?: boolean }>("/api/activity/price-alerts", {
    method: "POST", body: JSON.stringify(event),
  }, { visitorContext, signal, timeoutMs: 4000 }),
});
visitorIdentity.subscribe?.(priceAlertActivity.contextChanged);

async function requestPriceAlertMutation<T>(path: string, method: "POST" | "PATCH" | "DELETE", payload: unknown,
  action: PriceAlertAction, options?: NativePriceAlertMutation) {
  const operation = requestAccountMutation<T & { mutationReceipt?: string }>(priceAlertMutationProtocol, path, method, payload,
    undefined, options?.scope, options?.expectedAccountEpoch);
  const response = await operation.response;
  const scope = operation.submittedScope();
  if (scope && options?.scope && isPriceAlertMutationReceipt(response.mutationReceipt)) {
    try { priceAlertActivity.deliver({ ...scope, eventId: randomUUID(), action, mutationReceipt: response.mutationReceipt }, options.scope.context); }
    catch { /* The acknowledged alert remains independent of optional activity. */ }
  }
  return response;
}

type RedirectOptions = { signal?: AbortSignal; sourcePage?: string; handoff?: ProviderHandoffMetadataReader; operationalRequestId?: string; nativePackageStaging?: boolean };

function captureOperationalHandoffReference(product: OperationalProduct, requestId: string | undefined, resultId: string) {
  const idFromSearch = typeof requestId === "string" && operationalRequestPattern.test(requestId)
    ? requestId.toLowerCase() : null;
  const key = idFromSearch ? `${product}:${idFromSearch}` : null;
  const reference = key ? operationalSearchReferences.get(key) : undefined;
  const proof = key ? resultHandoffProofs.get(key) : undefined;
  const authorization = readResultAuthorization(product, resultId);
  // Recheck after async identity/session restoration. Missing context is fine:
  // the customer's verified provider link must still work.
  return ({ current, registered }: HandoffIdentity) => {
    if (!current) return {};
    if (authorization && readResultAuthorization(product, resultId) === authorization) {
      return { operationalRequestId: idFromSearch ?? authorization.requestId,
        resultHandoffAuthorization: authorization.proof, searchCredential: authorization.searchCredential,
        serverClockOffsetMs: authorization.serverClockOffsetMs };
    }
    if (!idFromSearch || !key) return {};
    const now = Date.now();
    if (proof && resultHandoffProofs.get(key) === proof && proof.expiresAt > now) {
      return { operationalRequestId: idFromSearch, correlationProof: proof.proof, searchCredential: proof.searchCredential };
    }
    if (reference && operationalSearchReferences.get(key) === reference
        && reference.epoch === accountEpoch && reference.expiresAt > now) {
      return { operationalRequestId: idFromSearch, searchCredential: reference.credential };
    }
    // The server may recover from its own exact offer binding for the current
    // registered owner. This ID selects the candidate and proves no ownership.
    if (registered) return { operationalRequestId: idFromSearch, searchCredential: null };
    return { searchCredential: null };
  };
}

function providerRedirect(id: string, type: "flight" | "hotel", options: RedirectOptions = {}) {
  const handoff = options.handoff ?? createProviderHandoffMetadata(() => null, randomUUID);
  const readOperationalReference = captureOperationalHandoffReference(type, options.operationalRequestId, id);
  return request<FlightRedirectResponse>("/api/redirect", { method: "POST" }, {
    signal: options.signal,
    nativePackageStaging: options.nativePackageStaging,
    handoff: identity => {
      const { searchCredential, serverClockOffsetMs, ...reference } = readOperationalReference(identity);
      const { handoffId, requestId } = handoff();
      return { searchCredential, serverClockOffsetMs, body: { id, type, sourcePage: options.sourcePage ?? `native_${type}_details`, handoffId,
        ...(identity.current ? { requestId } : {}), ...reference,
        ...(options.nativePackageStaging ? { nativePackageStaging: true } : {}) } };
    },
  });
}

/** The provider URL remains on the result. A verified click is recorded separately on Kurioticket. */
function recordCarHandoff(resultId: string, offerId: string, options: Pick<RedirectOptions, "handoff" | "operationalRequestId" | "nativePackageStaging">) {
  if ((!options.operationalRequestId || !operationalRequestPattern.test(options.operationalRequestId)) && !readResultAuthorization("car", resultId)) return Promise.resolve();
  const readOperationalReference = captureOperationalHandoffReference("car", options.operationalRequestId, resultId);
  const handoff = options.handoff ?? createProviderHandoffMetadata(() => null, randomUUID);
  return request<{ accepted: boolean; url?: string }>("/api/cars/handoff", { method: "POST" }, {
    timeoutMs: 4_000,
    nativePackageStaging: options.nativePackageStaging,
    handoff: identity => {
      const { searchCredential, serverClockOffsetMs, ...reference } = readOperationalReference(identity);
      if (!reference.operationalRequestId && !reference.resultHandoffAuthorization) throw new TravelApiError("The car search context is unavailable.", 0, "cancelled");
      return { searchCredential, serverClockOffsetMs, body: { resultId, offerId, ...handoff(), ...reference,
        ...(options.nativePackageStaging ? { nativePackageStaging: true } : {}) } };
    },
  });
}

async function fetchExploreCatalogue(): Promise<MobileExploreCatalogue> {
  const response = await request<{ data?: unknown }>("/api/mobile/v1/explore/catalogue");
  const catalogue = parseMobileExploreCatalogue(response.data);
  if (!catalogue) {
    throw new TravelApiError("Explore returned an invalid catalogue.", 200, "invalid-response");
  }
  return catalogue;
}

export const travelApi = {
  featureAvailability: () => request<FeatureAvailability>("/api/feature-availability"),
  homepageContent: (market: string, locale: string) => request<unknown>(`/api/content/homepage?market=${encodeURIComponent(market)}&locale=${encodeURIComponent(locale)}`),
  faqContent: (locale: string) => request<unknown>(`/api/content/faqs?locale=${encodeURIComponent(locale)}`),
  journeyEvent: (body: JourneyEvent, options: { signal: AbortSignal; visitorContext: number }) => request<JourneyEventResponse>("/api/journey/events", { method: "POST", body: JSON.stringify(body) }, { ...options, timeoutMs: 4000 }),
  pageView: (body: { eventId: string; pageKey: string; previousPageKey?: string; requestId?: string }, options: { visitorContext: number; signal?: AbortSignal }) =>
    request<{ accepted: boolean; retryable?: boolean }>("/api/activity/page-views", { method: "POST", body: JSON.stringify(body) }, { ...options, timeoutMs: 4000 }),
  customerInteraction: (body: {
    action: "share_sheet_completed" | "share_sheet_requested" | "saved_item_confirmed" | "saved_item_removed"; product: "FLIGHT" | "HOTEL" | "CAR";
    resultId: string; eventId: string; requestId?: string;
    mutationReceipt?: string;
    observedResult?: { label: string; provider: string; amount: number; currency: string;
      priceBasis: "total" | "per_night" | "per_day"; totalAmount?: number };
  }, options: { visitorContext: number; signal?: AbortSignal }) =>
    request<{ accepted: boolean; retryable?: boolean }>("/api/activity/interactions", {
      method: "POST", body: JSON.stringify(body),
    }, { ...options, timeoutMs: 4000 }),
  searchFlights: (body: Record<string, unknown>, options?: { signal?: AbortSignal; requestId?: string; sandboxDisplay?: boolean }) => request<FlightSearchResponse>("/api/flights/search", { method: "POST", body: JSON.stringify(body) }, { ...options, timeoutMs: METASEARCH_REQUEST_TIMEOUT_MS }),
  lookupNearbyFlightFare: (body: Record<string, unknown>, options?: { signal?: AbortSignal }) => request<{ fares: NearbyFlightFare[]; requestId: string; resultsCacheValidUntil?: number }>("/api/flights/nearby-fare", { method: "POST", body: JSON.stringify(body) }, { ...options, timeoutMs: METASEARCH_REQUEST_TIMEOUT_MS }),
  flightDetails: (id: string, options: { signal?: AbortSignal } = {}) => request<FlightDetailsResponse>(`/api/flights/details?id=${encodeURIComponent(id)}`, {}, { ...options, flightDetailsResultId: id }),
  flightRedirect: (id: string, options: RedirectOptions = {}) => providerRedirect(id, "flight", options),
  searchHotels: (body: Record<string, unknown>, options?: { signal?: AbortSignal; requestId?: string; sandboxDisplay?: boolean }) => request<HotelSearchResponse>("/api/hotels/search", { method: "POST", body: JSON.stringify(body) }, { ...options, timeoutMs: METASEARCH_REQUEST_TIMEOUT_MS }),
  searchHotelsProgressive: (body: Record<string, unknown>, cursor: string | null, options?: { signal?: AbortSignal; requestId?: string; sandboxDisplay?: boolean; continuationRequestId?: string }) => request<HotelSearchResponse>("/api/mobile/v1/hotels/progressive", { method: "POST", body: JSON.stringify(cursor ? { cursor } : { search: body }) }, {
    ...options, continuationRequestId: cursor ? options?.continuationRequestId ?? null : undefined, timeoutMs: METASEARCH_REQUEST_TIMEOUT_MS,
  }),
  hotelRedirect: (id: string, options: RedirectOptions = {}) => providerRedirect(id, "hotel", options),
  hotelDetails: (input: MobileHotelDetailsRequest, options: { signal?: AbortSignal; diagnosticRequestId?: string } = {}) => {
    const params = new URLSearchParams({ id: input.id, destination: input.destination, checkIn: input.checkIn, checkOut: input.checkOut, guests: String(input.guests), rooms: String(input.rooms), relatedLimit: "12" });
    return request<MobileHotelDetailsResponse>(`/api/hotels/details?${params.toString()}`, {}, options);
  },
  searchHotelDestinations: (query: string, options: { signal?: AbortSignal; countryCode?: string; locale?: string; limit?: number } = {}) => {
    const params = new URLSearchParams({ q: query.trim(), limit: String(options.limit ?? 8) });
    if (options.countryCode) params.set("countryCode", options.countryCode);
    if (options.locale) params.set("locale", options.locale);
    return request<{ suggestions?: HotelDestinationSuggestion[] }>(`/api/hotels/destinations?${params.toString()}`, {}, { signal: options.signal, sandboxDisplay: true });
  },
  carDetails: (id: string, options?: { signal?: AbortSignal; sandboxDisplay?: boolean }) => request<{results: CarResult[]}>(`/api/cars/details?id=${encodeURIComponent(id)}`, {}, options),
  recordCarHandoff,
  searchCars: (body: Record<string, unknown>, options?: { signal?: AbortSignal; requestId?: string; sandboxDisplay?: boolean }) => request<TravelSearchResponse<NormalizedCarResult>>("/api/cars/search", { method: "POST", body: JSON.stringify(body) }, { ...options, timeoutMs: METASEARCH_REQUEST_TIMEOUT_MS }),
  searchPackages: (body: Record<string, unknown>, options?: { signal?: AbortSignal; requestId?: string; sandboxDisplay?: boolean; retry?: boolean }) => {
    const init = { method: "POST", body: JSON.stringify(body) };
    if (!options?.requestId) return request<PackageSearchResponse>("/api/packages/search", init, { ...options, timeoutMs: METASEARCH_REQUEST_TIMEOUT_MS });
    const { requestId, signal, retry, sandboxDisplay } = options;
    const scope = body.journey === "staged" ? String(body.stage ?? "hotel") : "all";
    return awaitSearchPreparation(() => packageResults.get(`${requestId}:${scope}`,
      () => request<PackageSearchResponse>("/api/packages/search", init, { requestId, sandboxDisplay,
        nativePackageStage: body.journey === "staged" && (body.stage === "flight" || body.stage === "hotel" || body.stage === "car"),
        timeoutMs: METASEARCH_REQUEST_TIMEOUT_MS }),
      () => true, retry), signal, () => new TravelApiError("Request cancelled.", 0, "cancelled"));
  },
  trips: (status?: "upcoming" | "past" | "cancelled") => request<{ trips: MobileTrip[]; summary: Record<string, number> }>(`/api/mobile/v1/trips${status ? `?status=${status}` : ""}`),
  flightStatus: (tripId: string) => request<MobileFlightStatus>(`/api/mobile/v1/trips/${encodeURIComponent(tripId)}/flight-status`),
  hotelWorkProbeAccess: (session: StoredSession, signal: AbortSignal) => request<{ data: { allowed: true; version: 1; fixtureCounts: [3710, 10204]; maximumRunMs: 60000 } }>(
    "/api/mobile/v1/diagnostics/hotel-work", {}, { session, expectedUserId: session.user.id, signal, timeoutMs: 8000 }),
  profile: () => request<{ profile: MobileProfile | null; user: { id: string; email: string; name?: string | null; role?: string } }>("/api/mobile/v1/profile"),
  securityOverview: () => request<{ overview: SecurityOverview }>("/api/mobile/v1/security/overview"),
  passkeys: () => request<{passkeys:MobilePasskey[]}>("/api/mobile/v1/security/passkeys"),
  passkeyReauth: (body:{action?:"send-email-code"|"verify";purpose:"setup"|"removal";code?:string;password?:string}) => request<{ok?:true;method:string;purpose:string;reauthToken?:string;expiresAt?:string}>("/api/mobile/v1/security/passkeys/reauth",{method:"POST",body:JSON.stringify(body)}),
  passkeyRegistrationOptions: (reauthToken:string) => request<{options:PasskeyRegistrationOptions}>("/api/mobile/v1/security/passkeys/register/options",{method:"POST",body:JSON.stringify({reauthToken})}),
  verifyPasskeyRegistration: (body:{name:string;response:Record<string,unknown>}) => request<{ok:true}>("/api/mobile/v1/security/passkeys/register/verify",{method:"POST",body:JSON.stringify(body)}),
  renamePasskey: (id:string,name:string) => request<{ok:true}>(`/api/mobile/v1/security/passkeys/${encodeURIComponent(id)}`,{method:"PATCH",body:JSON.stringify({name})}),
  removePasskey: (id:string,reauthToken:string) => request<{ok:true}>(`/api/mobile/v1/security/passkeys/${encodeURIComponent(id)}`,{method:"DELETE",body:JSON.stringify({reauthToken})}),
  updateSecurityPreference: (securityEmailAlerts:boolean) => request<{preferences:{securityEmailAlerts:boolean}}>("/api/mobile/v1/security/preferences",{method:"PATCH",body:JSON.stringify({securityEmailAlerts})}, { accountActivity: captureNativeAccountActivity() }),
  changePassword: (body:{currentPassword:string;newPassword:string;confirmPassword:string}) => request<{success:true}>("/api/mobile/v1/security/password",{method:"PATCH",body:JSON.stringify(body)}),
  requestAccountPasswordReset: () => request<{ok:true}>("/api/mobile/v1/security/password",{method:"POST"}),
  securitySessions: () => request<{sessions:SecuritySession[]}>("/api/mobile/v1/security/sessions"),
  revokeSecuritySession: (sessionId:string) => request<{success:true}>("/api/mobile/v1/security/sessions/revoke",{method:"PATCH",body:JSON.stringify({sessionId})}),
  revokeAllSecuritySessions: () => request<{success:true}>("/api/mobile/v1/security/sessions/revoke-all",{method:"POST"}),
  revokeOtherSecuritySessions: () => request<{success:true}>("/api/mobile/v1/security/sessions/revoke-others",{method:"POST"}),
  startTwoFactorSetup: () => request<{setup:TwoFactorSetup}>("/api/mobile/v1/security/two-factor/setup",{method:"POST"}),
  confirmTwoFactor: (code:string) => request<{ok:true;twoFactor:TwoFactorStatus;recoveryCodes:string[]}>("/api/mobile/v1/security/two-factor/confirm",{method:"POST",body:JSON.stringify({code})}),
  disableTwoFactor: (verification:{code?:string;password?:string}) => request<{ok:true;twoFactor:TwoFactorStatus}>("/api/mobile/v1/security/two-factor/disable",{method:"POST",body:JSON.stringify(verification)}),
  getDeletionRequest: () => request<{request:AccountDeletionRequest|null}>("/api/mobile/v1/security/deletion-request"),
  requestDeletion: async () => {
    const session = await readSession();
    if (!session) throw new TravelApiError("Authentication required.", 401);
    const result = await request<{ request: AccountDeletionRequest; created: boolean }>(
      "/api/mobile/v1/security/deletion-request",
      { method: "POST", body: JSON.stringify({ confirmed: true }) },
      { session },
    );
    const deletion = result.request;
    if (!deletion?.id || !["PENDING", "READY_FOR_REVIEW"].includes(deletion.status) || !Number.isFinite(Date.parse(deletion.deletionScheduledAt))) {
      throw new TravelApiError("Unable to confirm the account deletion request.", 0, "invalid-response");
    }
    await applySessionRevocation(session.token, { deadline: deletion.deletionScheduledAt });
    return result;
  },
  reactivateDeletion: async (verifiedToken: string) => {
    const session = await readStoredSession();
    if (!session?.recovery || session.token !== verifiedToken || !(Math.min(Date.parse(session.expires), Date.parse(session.recovery.deadline)) > Date.now())) {
      throw new TravelApiError("Recovery sign-in expired. Sign in again.", 401);
    }
    const result = await request<{ success: true; request: { id: string; status: string; cancelledAt: string | null } }>(
      "/api/mobile/v1/security/deletion-request/reactivate",
      { method: "POST", body: JSON.stringify({ confirmed: true }) },
      { session },
    );
    if (result.success !== true || result.request?.status !== "CANCELLED") {
      throw new TravelApiError("Unable to confirm account recovery.", 0, "invalid-response");
    }
    if ((await readStoredSession())?.token !== verifiedToken) {
      throw new TravelApiError("Account changed. Discarding the previous response.", 0, "cancelled");
    }
    return result;
  },
  updateProfile: (profile: MobileProfile) => request<{ profile: MobileProfile }>("/api/mobile/v1/profile", { method: "PATCH", body: JSON.stringify(profile) }, { accountActivity: captureNativeAccountActivity() }),
  requestCurrentEmailCode: () => request<{ cooldownSeconds: number; resendLimitReached?: boolean }>("/api/mobile/v1/email-change/current-request", { method: "POST", body: JSON.stringify({}) }),
  verifyCurrentEmailCode: (code: string) => request<{ ownershipProof: string }>("/api/mobile/v1/email-change/current-confirm", { method: "POST", body: JSON.stringify({ code }) }),
  requestEmailChange: (newEmail: string, ownershipProof: string) => request<{ cooldownSeconds: number; resendLimitReached?: boolean }>("/api/mobile/v1/email-change/request", { method: "POST", body: JSON.stringify({ newEmail, ownershipProof }) }),
  confirmEmailChange: (newEmail: string, code: string, ownershipProof: string) => request<{ email: string; userId: string }>("/api/mobile/v1/email-change/confirm", { method: "POST", body: JSON.stringify({ newEmail, code, ownershipProof }) }),
  customizationPreferences: (expectedUserId?: string) => request<{ hasPreferences: boolean; preferences: CustomizationPreferences }>("/api/mobile/v1/customization-preferences", {}, { expectedUserId }),
  updateCustomizationPreferences: (preferences: Partial<CustomizationPreferences> & { initializeIfAbsent?: boolean }, expectedUserId?: string, accountActivity?: NativeAccountActivityIntent) => request<{ preferences: CustomizationPreferences }>("/api/mobile/v1/customization-preferences", { method: "PATCH", body: JSON.stringify(preferences) }, { expectedUserId, accountActivity: preferences.initializeIfAbsent ? undefined : accountActivity }),
  createSupportTicket: (input: SupportTicketInput) => request<{ ticket: { id: string; subject: string } }>("/api/mobile/v1/support/tickets", { method: "POST", body: JSON.stringify(input) }),
  emailPreferences: () => request<{ hasPreferences: boolean; preferences: EmailPreferences }>("/api/mobile/v1/email-preferences"),
  updateEmailPreferences: (preferences: EmailPreferences, accountActivity?: NativeAccountActivityIntent) => request<{ preferences: EmailPreferences }>("/api/mobile/v1/email-preferences", { method: "PATCH", body: JSON.stringify(preferences) }, { accountActivity }),
  travelPreferences: () => request<{ hasPreferences: boolean; preferences: TravelPreferences }>("/api/mobile/v1/travel-preferences"),
  updateTravelPreferences: (preferences: TravelPreferencesPatch) => request<{ preferences: TravelPreferences }>("/api/mobile/v1/travel-preferences", { method: "PATCH", body: JSON.stringify(preferences) }, { accountActivity: captureNativeAccountActivity() }),
  savedItems: (expectedUserId?: string) => request<{ items: MobileSavedItem[]; summary: Record<string, number> }>(mobileSavedPath, {}, { expectedUserId }),
  createSavedItem: (input: CreateMobileSavedItem, expectedUserId?: string, intent?: NativeSavedSearchIntent) =>
    requestSavedMutation<CreateMobileSavedItemResponse>("POST", input, expectedUserId, intent),
  deleteSavedItem: (type: MobileSavedItem["type"], id: string, expectedUserId?: string, intent?: NativeSavedSearchIntent) =>
    requestSavedMutation<DeleteMobileSavedItemResponse>("DELETE", { type, id }, expectedUserId, intent),
  recentSearches: () => request<{ items: MobileRecentSearch[] }>("/api/mobile/v1/recent-searches"),
  createRecentSearch: (input: CreateMobileRecentSearch) => request<{ item: MobileRecentSearch }>("/api/mobile/v1/recent-searches", { method: "POST", body: JSON.stringify(input) }),
  deleteRecentSearch: (id: string) => request<{ success: true }>("/api/mobile/v1/recent-searches", { method: "DELETE", body: JSON.stringify({ id }) }),
  clearRecentSearches: () => request<{ success: true }>("/api/mobile/v1/recent-searches?clear=all", { method: "DELETE" }),
  priceAlerts: (options?: NativePriceAlertMutation) => request<{ alerts: MobilePriceAlert[] }>(mobilePriceAlertsPath, {},
    { expectedAccountEpoch: options?.expectedAccountEpoch }),
  createPriceAlert: (body: CreateFlightPriceAlert | CreateHotelPriceAlert | CreateCarPriceAlert, options?: NativePriceAlertMutation) =>
    requestPriceAlertMutation<{ alert: MobilePriceAlert }>(mobilePriceAlertsPath, "POST", body, "price_alert_created", options),
  updatePriceAlertStatus: (id: string, status: "ACTIVE" | "PAUSED", options?: NativePriceAlertMutation) =>
    requestPriceAlertMutation<{ alert: MobilePriceAlert }>(`${mobilePriceAlertsPath}/${encodeURIComponent(id)}`, "PATCH", { status },
      status === "ACTIVE" ? "price_alert_reactivated" : "price_alert_paused", options),
  deletePriceAlert: (id: string) => requestPriceAlertMutation<{ deleted: true; id: string }>(
    `${mobilePriceAlertsPath}/${encodeURIComponent(id)}`, "DELETE", undefined, "price_alert_deleted"),
  notifications: (cursor?: string) => request<MobileNotificationPage>(`/api/mobile/v1/notifications${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`),
  notificationUnreadCount: () => request<{ count: number }>("/api/mobile/v1/notifications/unread-count"),
  markNotificationRead: (id: string) => request<{ notification: MobileNotification; changed: boolean }>(`/api/mobile/v1/notifications/${encodeURIComponent(id)}`, { method: "PATCH" }, { accountActivity: captureNativeAccountActivity() }),
  deleteNotification: (id: string) => request<{ deleted: true; changed: boolean }>(`/api/mobile/v1/notifications/${encodeURIComponent(id)}`, { method: "DELETE" }, { accountActivity: captureNativeAccountActivity() }),
  markAllNotificationsRead: () => request<{ updated: number }>("/api/mobile/v1/notifications", { method: "PATCH" }, { accountActivity: captureNativeAccountActivity() }),
  location: () => request<MobileLocation>("/api/location"),
  currencyRates: () => request<CurrencyRates>("/api/currency/rates"),
  exploreCatalogue: fetchExploreCatalogue,
};
