import { withOperationalGuestDevice } from "@/lib/operationalGuestDeviceObservation";
import { diagnosticSearchResponse } from "@/lib/search/diagnosticResponse";
import { withSearchDiagnosticContext } from "@/lib/search/diagnosticContext";
import { withBotSearch } from "@/lib/botSecurity";
import { carUnsupportedCategory, carUnsupportedSearchMessage } from "@/shared/cars/carSearchFeedback";
import { withProductionSandboxRequest, captureFinalSearchHistory } from "@/lib/productionSandboxPolicy";
import { searchNetworkObservation } from "@/lib/searchNetworkObservation";
import { applicationMetadata } from "@/lib/application-source";
import { after } from "next/server";
import { attachOperationalSearchSession, prepareOperationalSearchSession, operationalSessionMetadata, operationalSearchTransport } from "@/lib/operationalSearchSession";
import { searchCrawlerMetadata } from "@/lib/searchCrawlerGate";
import { resolveSearchRequestId } from "@/lib/search-journey";
import { resolveRequestActivityIdentity } from "@/services/requestActivityIdentity";
import { logProviderCall, logSearchHistory as persistSearchHistory } from "@/services/operationalActivityService";
import { trackAnalyticsEvent } from "@/services/analyticsService";
import { validateCarsForm, type CarsFormValues } from "@/lib/cars/carsSearchUtils";
import type { LocationBoundCarSearchParams } from "@/lib/cars/types";
import { searchCars } from "@/services/travel/carAggregator";
import { classifyCars } from "@/lib/travel/searchContract";
import { isFeatureEnabled } from "@/lib/feature-controls/service";
import { getKayakClientIp } from "@/lib/kayak-client-ip";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { searchLocationSchema } from "@/lib/locations/searchTargetSchema";
import { createHandoffSearchBinding, handoffSearchHistoryMetadata, handoffSearchProof } from "@/services/handoffSearchBinding";
import { issueResultHandoffAuthorization } from "@/services/resultHandoffAuthorization";

const noStore = { "Cache-Control": "no-store" };
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";

function canonicalSearch(value: unknown): LocationBoundCarSearchParams | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  const pickupTarget = searchLocationSchema.safeParse(body.pickupLocationTarget);
  const dropoffTarget = searchLocationSchema.safeParse(body.dropoffLocationTarget);
  const search: LocationBoundCarSearchParams = { pickupLocation: text(body.pickupLocation), dropoffLocation: text(body.dropoffLocation), pickupDate: text(body.pickupDate), pickupTime: text(body.pickupTime), dropoffDate: text(body.dropoffDate), dropoffTime: text(body.dropoffTime), driverAge: text(body.driverAge), ...(pickupTarget.success ? { pickupLocationTarget: pickupTarget.data } : {}), ...(dropoffTarget.success ? { dropoffLocationTarget: dropoffTarget.data } : {}) };
  const values: CarsFormValues = {
    pickupLocation: search.pickupLocation,
    pickupDate: search.pickupDate,
    pickupTime: search.pickupTime,
    dropoffDate: search.dropoffDate,
    dropoffTime: search.dropoffTime,
    driverAge: search.driverAge,
    returnToDifferentLocation:
      search.dropoffLocation !== search.pickupLocation,
    dropoffLocation: search.dropoffLocation,
  };
  const today = new Date().toISOString().slice(0, 10);
  if (Object.keys(validateCarsForm(values, today)).length) return null;
  return search;
}

export async function POST(request: Request) {
 return withBotSearch(request, async bot => {
 return withProductionSandboxRequest(request, async () => {
  const projectHistory=captureFinalSearchHistory();
  const logSearchHistory=(input:Parameters<typeof persistSearchHistory>[0])=>persistSearchHistory(projectHistory(withOperationalGuestDevice(request, input)));

  const crawler = bot?.crawler ?? null;
  const requestId = bot?.requestId ?? resolveSearchRequestId(request.headers.get("x-search-request-id"));
  if (!(await isFeatureEnabled("CAR_SEARCH_ENABLED"))) return Response.json({ error: "Car search is temporarily unavailable.", code: "FEATURE_DISABLED", results: [], status: "unavailable", requestId }, { status: 503, headers: noStore });
  // Match ordinary flight/hotel load-control policy. Forwarded addresses are
  // untrusted hints, not customer authentication or a service-wide quota.
  // Recognized crawlers retain their separate database-backed reservation.
  const rate = bot ? null : checkRateLimit(`car-search:${getClientIp(request)}`, 35, 60_000);
  if (rate && !rate.allowed) return Response.json({ error: "Too many searches. Please pause for a moment.", requestId }, {
    status: 429, headers: { ...noStore, "Retry-After": String(Math.max(1, Math.min(60, Math.ceil((rate.resetAt - Date.now()) / 1000)))) },
  });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "Invalid JSON request body.", requestId }, { status: 400, headers: noStore }); }
  const search = canonicalSearch(body);
  if (!search) return Response.json({ error: "Invalid car search parameters.", requestId }, { status: 400, headers: noStore });
  const operationalSession = crawler ? null : prepareOperationalSearchSession(request);
  const network = searchNetworkObservation(request);
  const recordedSearch = { ...search,
    ...(operationalSession ? operationalSessionMetadata(operationalSession.reference, request) : {}),
    ...searchCrawlerMetadata(crawler) };
  const started = performance.now();
  let activityIdentity: ReturnType<typeof resolveRequestActivityIdentity> | undefined;
  const requestActivityIdentity = () => activityIdentity ??= crawler
    ? Promise.resolve({ userId: null, visitorId: null, applicationSource: "BOT" as const })
    : resolveRequestActivityIdentity(request, undefined, operationalSession);
  let handoffSearchBinding: ReturnType<typeof createHandoffSearchBinding>;
  const recordSearch = (resultCount: number, status: "SUCCESS" | "PARTIAL" | "FAILED", admitted?: ReturnType<typeof classifyCars>["results"]) => {
    const publishedAt = new Date();
    after(async () => {
      try {
        const { userId, visitorId, ...application } = await requestActivityIdentity();
        await Promise.all([
          logSearchHistory({ ...application, ...network,
            userId, visitorId, requestId, type: "CAR",
            origin: search.pickupLocation, destination: search.dropoffLocation,
            query: { ...recordedSearch, ...handoffSearchHistoryMetadata(handoffSearchBinding) },
            resultCount, latencyMs: Math.max(0, Math.round(performance.now() - started)), status,
            ...(admitted && userId && visitorId ? { savedResultPublication: {
              results: admitted.filter(result => !("sandboxDisplayOnly" in result && result.sandboxDisplayOnly === true)), publishedAt,
            } } : {}),
          }),
          ...(crawler || !visitorId ? [] : [trackAnalyticsEvent({ ...application,
            userId, visitorId, type: "SEARCH", name: "car_search",
            metadata: { resultCount },
          })]),
        ]);
      } catch {
        // Optional analytics cannot affect results or disclose search criteria.
      }
    });
  };
  const botDenial = await bot?.reserve();
  if (botDenial) return botDenial;
  try {
    handoffSearchBinding = operationalSession && operationalSearchTransport(request) ? createHandoffSearchBinding({ requestId, originProduct: "car",
      identity: await requestActivityIdentity(), session: operationalSession, request }) : undefined;
    const reference = operationalSession?.reference;
    const { results, status, warnings, providerStatuses, unsupported, handoffAuthorizationExpiresAt, handoffPublishedResultIds } = await withSearchDiagnosticContext("car", requestId, () => searchCars(search, {
      requestId,
      ...(handoffSearchBinding ? { handoffSearchBinding } : {}),
      ...(reference?.nativePlatform ? {
        nativeHandoffSearch: { requestId, sessionId: reference.id, environment: reference.environment },
      } : {}),
      kayak: { trackId: reference?.id, requestId, clientIp: getKayakClientIp(request), userAgent: request.headers.get("user-agent") || undefined, signal: request.signal },
    }), undefined, request);
    const response = classifyCars(results, search, requestId, warnings);
    if (unsupported) {
      bot?.outcome("FAILED");
      recordSearch(0, "FAILED");
      after(async () => {
        try {
          const application = applicationMetadata(await requestActivityIdentity());
          await Promise.all(providerStatuses.map((provider) =>
            logProviderCall({
              provider: provider.provider,
              service: "car-search",
              status: provider.status === "success" ? "SUCCESS" : provider.status === "skipped" ? "DISABLED" : "FAILED",
              latencyMs: provider.latencyMs,
              errorMessage: provider.errorReason || provider.error,
              metadata: { ...application, requestId },
            }),
          ));
        } catch {
          // Provider diagnostics are optional and must not affect the search response.
        }
      });
      // Additive, allowlisted classification. Never disclose provider diagnostics.
      const warningCategory = carUnsupportedCategory(providerStatuses.map(provider => provider.errorReason));
      return attachOperationalSearchSession(Response.json({ ...response, code: "SEARCH_UNSUPPORTED", warningCategory, error: carUnsupportedSearchMessage(warningCategory) }, { status: 422, headers: noStore }), operationalSession);
    }
    if (status === "unavailable") {
      bot?.outcome("FAILED");
      recordSearch(0, "FAILED");
      after(async () => {
        try {
          const application = applicationMetadata(await requestActivityIdentity());
          await Promise.all(providerStatuses.map((provider) =>
            logProviderCall({
              provider: provider.provider,
              service: "car-search",
              status: provider.status === "success" ? "SUCCESS" : provider.status === "skipped" ? "DISABLED" : "FAILED",
              latencyMs: provider.latencyMs,
              errorMessage: provider.errorReason || provider.error,
              metadata: { ...application, requestId },
            }),
          ));
        } catch {
          // Provider diagnostics are optional and must not affect the search response.
        }
      });
      return attachOperationalSearchSession(Response.json({ ...response, error: "Car search is temporarily unavailable." }, { status: 503, headers: noStore }), operationalSession);
    }
    const searchStatus = providerStatuses.some((provider) => provider.status === "failed") ? "PARTIAL" : "SUCCESS";
    bot?.outcome(results.length === 0 && searchStatus === "SUCCESS" ? "EMPTY" : searchStatus);
    recordSearch(results.length, searchStatus, response.results);
    after(async () => {
      try {
        const application = applicationMetadata(await requestActivityIdentity());
          await Promise.all(providerStatuses.map((provider) =>
          logProviderCall({
            provider: provider.provider,
            service: "car-search",
            status: provider.status === "success" ? "SUCCESS" : provider.status === "skipped" ? "DISABLED" : "FAILED",
            latencyMs: provider.latencyMs,
            errorMessage: provider.errorReason || provider.error,
            metadata: { ...application, requestId },
          }),
        ));
      } catch {
        // Provider diagnostics are optional and must not affect the search response.
      }
    });
    // Clients associate the grant with the entire response. A partial cache
    // write cannot certify every result carried by that grant.
    const authorization = handoffSearchBinding && handoffAuthorizationExpiresAt !== undefined && response.results.length
      && response.results.every(result => handoffPublishedResultIds?.has(result.id))
      ? await issueResultHandoffAuthorization(handoffSearchBinding, "search", handoffAuthorizationExpiresAt, request) : {};
    return attachOperationalSearchSession(diagnosticSearchResponse("car", requestId, {
      ...response, ...(results.length ? handoffSearchProof(handoffSearchBinding) : {}), ...authorization,
    }, { headers: noStore }), operationalSession);
  } catch {
    bot?.outcome("FAILED");
    recordSearch(0, "FAILED");
    return attachOperationalSearchSession(Response.json({ error: "Car search is temporarily unavailable.", requestId }, { status: 500, headers: noStore }), operationalSession);
  }

 });
 });
}
