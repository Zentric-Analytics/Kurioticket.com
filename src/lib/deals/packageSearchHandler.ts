import { withBotSearch } from "@/lib/botSecurity";
import {
  buildCarApiPayload, buildFlightApiPayload, buildHotelApiPayload,
  getIncludedProducts, parseDealsSearchParams, validateDealsSearch, type DealsProduct,
} from "@/lib/deals/dealsSearchParams";
import { searchPackage } from "@/services/travel/packageOrchestrator";
import { isFeatureEnabled as resolveFeatureEnabled } from "@/lib/feature-controls/service";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { searchCrawlerMetadata } from "@/lib/searchCrawlerGate";
import { after } from "next/server";
import { logProviderCall, logSearchHistory } from "@/services/operationalActivityService";
import { resolveSearchRequestId } from "@/lib/search-journey";
import { resolveRequestActivityIdentity } from "@/services/requestActivityIdentity";
import { attachOperationalSearchSession, operationalSessionMetadata, prepareOperationalSearchSession } from "@/lib/operationalSearchSession";
import { withOperationalGuestDevice } from "@/lib/operationalGuestDeviceObservation";
import { getKayakClientIp } from "@/lib/kayak-client-ip";
import { searchNetworkObservation } from "@/lib/searchNetworkObservation";
import { packageSearchStatus, type PackageRecordedComponent, type PackageProviderEvidence } from "./packageSearchRecord";

const noStore = { "Cache-Control": "no-store" };
const products = ["hotel", "flight", "car"] as const;
const safeProviderReason = (reason: string | undefined) =>
  reason && /^[a-z][a-z0-9_]{0,79}$/.test(reason) ? { errorReason: reason } : {};
const date = (value: string | undefined) => value ? new Date(value) : null;

export function createPackageSearchHandler(isFeatureEnabled = resolveFeatureEnabled) {
  return async function POST(request: Request) {
    return withBotSearch(request, async bot => {
      const crawler = bot?.crawler ?? null;
      const requestId = bot?.requestId ?? resolveSearchRequestId(request.headers.get("x-search-request-id"));
      const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: noStore });
      if (!(await isFeatureEnabled("DEALS_ENABLED"))) return reply({ error: "Package search is temporarily unavailable.", status: "unavailable", requestId }, 503);
      const rate = bot ? null : checkRateLimit(`package-search:${getClientIp(request)}`, 25, 60_000);
      if (rate && !rate.allowed) return reply({ error: "Too many searches. Please pause for a moment.", requestId }, 429);

      let body: unknown;
      try { body = await request.json(); }
      catch { return reply({ error: "Invalid JSON request body." }, 400); }
      if (!body || typeof body !== "object" || Array.isArray(body)) return reply({ error: "Invalid package search." }, 400);
      const { journey, stage } = body as Record<string, unknown>;
      if (journey !== undefined && journey !== "staged") return reply({ error: "Invalid package journey." }, 400);
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(body)) {
        if (["string", "number", "boolean"].includes(typeof value)) params.set(key, String(value));
      }
      const query = parseDealsSearchParams(params);
      const included = getIncludedProducts(query.mode);
      const stageProduct = stage === undefined ? "hotel" : products.find(product => product === stage);
      if ((journey === "staged" && (!stageProduct || !included[stageProduct])) || (stage !== undefined && journey !== "staged")) {
        return reply({ error: "Stage is not part of this package." }, 400);
      }
      const errors = validateDealsSearch(query);
      if (Object.keys(errors).length) return reply({ error: "Package search needs more detail.", issues: errors }, 400);

      const started = performance.now();
      const botDenial = await bot?.reserve();
      if (botDenial) return botDenial;
      const operationalSession = crawler ? null : prepareOperationalSearchSession(request);
      const providerEvidence: Partial<Record<DealsProduct, PackageProviderEvidence[]>> = {};
      const failureReasons: Partial<Record<DealsProduct, string>> = {};
      const result = await searchPackage(query, requestId, {}, journey === "staged" ? stageProduct : "all", (product, providers) => {
        // Persist provider error codes only. Free-form upstream errors can contain request data.
        providerEvidence[product] = providers.map(({ provider, status, latencyMs, errorReason, ...diagnostic }) => ({
          provider, status, latencyMs,
          ...safeProviderReason(errorReason ?? diagnostic.error),
        }));
      }, (product, reason) => { failureReasons[product] = reason; }, {
        trackId: operationalSession?.reference.id,
        clientIp: getKayakClientIp(request),
        userAgent: request.headers.get("user-agent") || undefined,
      });
      bot?.outcome(result.status.toUpperCase());

      const flight = included.flight ? buildFlightApiPayload(query) : null;
      const hotel = included.hotel ? buildHotelApiPayload(query) : null;
      const car = included.car ? buildCarApiPayload(query) : null;
      const locations = {
        flight: { origin: flight?.origin, destination: flight?.destination, start: flight?.departureDate, end: flight?.returnDate },
        hotel: { destination: hotel?.destination, start: hotel?.checkIn, end: hotel?.checkOut },
        car: { origin: car?.pickupLocation, destination: car?.dropoffLocation, start: car?.pickupDate, end: car?.dropoffDate },
      };
      const latencyMs = Math.max(0, Math.round(performance.now() - started));
      const observedAtMs = Date.now();
      const components: PackageRecordedComponent[] = products.filter(product => included[product]).map(product => {
        const component = result.components[product];
        const location = locations[product];
        const providers = providerEvidence[product] ?? [];
        const partial = component?.status === "success"
          && (failureReasons[product] === "incomplete_results" || providers.some(provider => provider.status === "failed"));
        return {
          product, origin: "origin" in location ? location.origin ?? null : null,
          destination: location.destination ?? null, start: location.start ?? null, end: location.end ?? null,
          outcome: partial ? "partial" : component?.status ?? "not_run", resultCount: component?.results.length ?? null,
          requestId: component?.requestId ?? null, providers,
          ...(component ? { observedAtMs, latencyMs } : {}),
          ...(failureReasons[product] ? { reason: failureReasons[product] } : {}),
        };
      });
      const network = searchNetworkObservation(request);
      after(async () => {
        const identity = crawler
          ? { applicationSource: "BOT" as const, userId: null, visitorId: null }
          : await resolveRequestActivityIdentity(request, undefined, operationalSession);
        await logSearchHistory(withOperationalGuestDevice(request, {
          ...identity, requestId, type: "PACKAGE",
          origin: flight?.origin ?? car?.pickupLocation,
          destination: query.sharedDestination || hotel?.destination || flight?.destination || car?.pickupLocation,
          checkIn: date(query.sharedTravelStartDate || flight?.departureDate || hotel?.checkIn || car?.pickupDate),
          checkOut: date(query.sharedTravelEndDate || flight?.returnDate || hotel?.checkOut || car?.dropoffDate),
          query: {
            mode: query.mode, ...searchCrawlerMetadata(crawler), searchPurpose: "package",
            packageScope: journey === "staged" ? "staged" : "all", resultUnit: "component_results",
            packageComponents: Object.fromEntries(components.map(component => [component.product, component])),
            ...network, ...(operationalSession ? operationalSessionMetadata(operationalSession.reference) : {}),
          },
          resultCount: components.reduce((sum, component) => sum + (component.resultCount ?? 0), 0),
          latencyMs, status: packageSearchStatus(components),
        }));
        if (crawler) await Promise.all(components.flatMap(component => component.providers.map(provider => logProviderCall({
          provider: provider.provider,
          service: "package-" + component.product + "-search",
          status: provider.status === "success" ? "SUCCESS" : provider.status === "skipped" ? "DISABLED" : "FAILED",
          latencyMs: provider.latencyMs,
          errorMessage: provider.errorReason,
          metadata: { applicationSource: "BOT", requestId },
        }))));
      });
      return attachOperationalSearchSession(reply({ ...result, requestId }), operationalSession);
    });
  };
}
export const POST = createPackageSearchHandler();
