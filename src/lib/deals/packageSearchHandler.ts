import { productionSandboxHost, withProductionSandboxRequest } from "@/lib/productionSandboxPolicy";
import { createHandoffSearchBinding, handoffSearchHistoryMetadata, handoffSearchProof } from "@/services/handoffSearchBinding";
import { returnedKayakHotelSnapshot, rememberHotelOperationalBinding, rememberHotelSnapshotHandoffOrigin } from "@/services/travel/hotelOperationalBinding";
import { issueResultHandoffAuthorization } from "@/services/resultHandoffAuthorization";
import type { CanonicalPackageSearchResponse, PackageComponent } from "@/services/travel/packageOrchestrator";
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
import { attachOperationalSearchSession, operationalSessionMetadata, prepareOperationalSearchSession, type PreparedOperationalSession } from "@/lib/operationalSearchSession";
import { withOperationalGuestDevice } from "@/lib/operationalGuestDeviceObservation";
import { getKayakClientIp } from "@/lib/kayak-client-ip";
import { searchNetworkObservation } from "@/lib/searchNetworkObservation";
import { packageSearchStatus, type PackageRecordedComponent, type PackageProviderEvidence } from "./packageSearchRecord";
import { issueNativePackageContinuity, issuePackageContinuity, nativePackagePlatform, readNativePackageContinuity, readPackageContinuity, type PackageHistoryContinuity } from "./packageContinuity";
import { packageContinuityHeader } from "@/lib/resultHandoffAuthorizationWire";
import { allowsNativePackageStagingHandoff } from "./nativePackageStagingHandoff";
import { getGuidedDealsFirstProduct } from "./dealsGuidedJourneyOrder";
import { DEALS_TRIP_PLAN_TTL_MS } from "./dealsTripPlan";

type PublishedPackage = Omit<CanonicalPackageSearchResponse, "components"> & {
  components: Partial<Record<DealsProduct, Omit<PackageComponent, "status"> & {
    status: PackageComponent["status"] | "partial";
  }>>;
};

const noStore = { "Cache-Control": "no-store" };
const products = ["hotel", "flight", "car"] as const;
const safeProviderReason = (reason: string | undefined) =>
  reason && /^[a-z][a-z0-9_]{0,79}$/.test(reason) ? { errorReason: reason } : {};
const date = (value: string | undefined) => value ? new Date(value) : null;

export function createPackageSearchHandler(isFeatureEnabled = resolveFeatureEnabled) {
  return async function POST(request: Request) {
    const receivedAt = new Date();
    let published: PublishedPackage | undefined;
    let continuity: PackageHistoryContinuity | undefined;
    let invitation: { id: string; userId: string | null; stage: DealsProduct; expiresAt: number; nativeSession?: PreparedOperationalSession;
      accept: (result: PublishedPackage, authority: PackageHistoryContinuity) => ReturnType<typeof logSearchHistory>;
    } | undefined;
    let nativeStageAdmission: { stage: DealsProduct; accept: (result: PublishedPackage, authority?: PackageHistoryContinuity) => ReturnType<typeof logSearchHistory> } | undefined;
    let initialParent: Awaited<ReturnType<typeof logSearchHistory>> | undefined = undefined;
    let response = await withBotSearch(request, async bot => withProductionSandboxRequest(request, async () => {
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

      const network = searchNetworkObservation(request, receivedAt);
      const stageLocation = journey === "staged" && stageProduct
        ? { product: stageProduct, captureId: crypto.randomUUID() } : undefined;
      const started = performance.now();
      const botDenial = await bot?.reserve();
      if (botDenial) return botDenial;
      const operationalSession = crawler ? null : prepareOperationalSearchSession(request);
      const resolveIdentity = () => resolveRequestActivityIdentity(request, undefined, operationalSession);
      const guidedOwner = stage !== undefined && stageProduct && operationalSession ? await resolveIdentity() : undefined;
      const nativePlatform = nativePackagePlatform(request);
      const nativeSession = nativePlatform && operationalSession?.reference.nativePlatform === nativePlatform &&
        guidedOwner?.applicationSource === (nativePlatform === "ios" ? "IOS" : "ANDROID") ? operationalSession : undefined;
      if (guidedOwner?.applicationSource === "WEB") continuity = readPackageContinuity(request, requestId, guidedOwner.userId);
      if (guidedOwner && nativeSession) continuity = readNativePackageContinuity(request, nativeSession, requestId, guidedOwner.userId);
      const binding = guidedOwner && stageLocation ? createHandoffSearchBinding({
        requestId: stageLocation.captureId, originProduct: stageLocation.product, identity: guidedOwner, session: operationalSession, request,
        packageComponent: { parentRequestId: requestId, stage: stageLocation.product },
      }) : undefined;
      const providerEvidence: Partial<Record<DealsProduct, PackageProviderEvidence[]>> = {};
      const failureReasons: Partial<Record<DealsProduct, string>> = {};
      let authorizationExpiresAt: number | undefined;
      let hotelSnapshotId: string | undefined;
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
      }, binding, binding ? {
        nativeStaging: Boolean(nativeSession && allowsNativePackageStagingHandoff(request)),
        ...(binding.originProduct === "hotel" && operationalSession ? {
          bindHotelSnapshot: (snapshot, progressive) => rememberHotelSnapshotHandoffOrigin(snapshot, binding, operationalSession.reference, progressive),
        } : {}),
        published: (product, expiresAt, snapshot) => {
          if (product === binding.originProduct) {
            authorizationExpiresAt = expiresAt;
            hotelSnapshotId = snapshot;
          }
        },
      } : undefined);
      let publishedBinding = binding;
      if (binding?.originProduct === "hotel" && !hotelSnapshotId) {
        const hotelResults = result.components.hotel?.results as Array<{ id: string; provider: string }> | undefined;
        hotelSnapshotId = operationalSession?.reference.environment === "staging" && hotelResults
          ? returnedKayakHotelSnapshot(hotelResults) : undefined;
        if (!hotelSnapshotId || !operationalSession || !(await rememberHotelOperationalBinding(
          hotelSnapshotId, binding.requestId, operationalSession.reference, binding.userId, binding,
        ))) publishedBinding = undefined;
      }
      let invitationExpiry: number | undefined;
      if (publishedBinding) {
        const component = result.components[publishedBinding.originProduct];
        if (component?.results.length) {
          const authorization = authorizationExpiresAt === undefined ? {} :
            await issueResultHandoffAuthorization(publishedBinding, "search", authorizationExpiresAt, request);
          Object.assign(component, handoffSearchProof(publishedBinding), authorization);
          if (!continuity && authorization.resultHandoffAuthorizationExpiresAt !== undefined &&
              (guidedOwner?.applicationSource === "WEB" || nativeSession) && stageProduct === getGuidedDealsFirstProduct(query.mode)) {
            // The first selection can start the existing plan any time before
            // the original component's final authorized result expires.
            invitationExpiry = authorization.resultHandoffAuthorizationExpiresAt + DEALS_TRIP_PLAN_TTL_MS;
          }
        }
      }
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
      const describeComponents = (publicResult: PublishedPackage): PackageRecordedComponent[] => products.filter(product => included[product]).map(product => {
        const component = publicResult.components[product];
        const location = locations[product];
        const providers = providerEvidence[product] ?? [];
        const partial = component?.status === "partial" || component?.status === "success"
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
      const activityIdentity = async () => crawler
        ? { applicationSource: "BOT" as const, userId: null, visitorId: null }
        : guidedOwner ?? await resolveIdentity();
      function writeParent(components: PackageRecordedComponent[], identity: Awaited<ReturnType<typeof activityIdentity>>,
        authority: PackageHistoryContinuity | undefined, defer?: typeof after) {
        return logSearchHistory(withOperationalGuestDevice(request, {
          ...identity, ...network, requestId, type: "PACKAGE", packageStageLocation: stageLocation,
          ...(authority ? { packageContinuity: authority } : {}),
          origin: flight?.origin ?? car?.pickupLocation,
          destination: query.sharedDestination || hotel?.destination || flight?.destination || car?.pickupLocation,
          checkIn: date(query.sharedTravelStartDate || flight?.departureDate || hotel?.checkIn || car?.pickupDate),
          checkOut: date(query.sharedTravelEndDate || flight?.returnDate || hotel?.checkOut || car?.dropoffDate),
          query: {
            mode: query.mode, ...searchCrawlerMetadata(crawler), searchPurpose: "package",
            packageScope: journey === "staged" ? "staged" : "all", resultUnit: "component_results",
            packageComponents: Object.fromEntries(components.map(component => [component.product, component])),
            ...(operationalSession ? operationalSessionMetadata(operationalSession.reference, request) : {}),
          },
          resultCount: components.reduce((sum, component) => sum + (component.resultCount ?? 0), 0),
          latencyMs, status: packageSearchStatus(components),
        }), defer);
      }
      if (invitationExpiry !== undefined && guidedOwner && stageProduct) invitation = {
        id: requestId, userId: guidedOwner.userId, stage: stageProduct, expiresAt: invitationExpiry, nativeSession,
        accept: (result, authority) => writeParent(describeComponents(result), guidedOwner, authority, after),
      };
      if (nativeSession && guidedOwner && stageProduct && result.components[stageProduct]?.nativeStagingHandoffs?.length) {
        nativeStageAdmission = { stage: stageProduct,
          accept: (result, authority) => writeParent(describeComponents(result), guidedOwner, authority, after) };
      }
      after(async () => {
        const components = describeComponents(published ?? result);
        const identity = await activityIdentity();
        const parent = initialParent ?? await writeParent(components, identity, continuity);
        const stageRecord = publishedBinding && components.find(part => part.product === publishedBinding.originProduct);
        if (publishedBinding && stageRecord?.resultCount) await logSearchHistory(withOperationalGuestDevice(request, {
          ...identity, ...network,
          countAsSearch: false,
          type: publishedBinding.originProduct === "flight" ? "FLIGHT" : publishedBinding.originProduct === "hotel" ? "HOTEL" : "CAR",
          requestId: publishedBinding.requestId,
          ...(continuity ? { packageContinuity: continuity } : {}),
          ...(parent && publishedBinding.packageComponent ? {
            packageComponent: { ...publishedBinding.packageComponent, parentSearchHistoryId: parent.id },
          } : {}),
          origin: stageRecord.origin,
          destination: stageRecord.destination,
          checkIn: date(stageRecord.start ?? undefined),
          checkOut: date(stageRecord.end ?? undefined),
          resultCount: stageRecord.resultCount,
          latencyMs,
          status: stageRecord.outcome === "partial" ? "PARTIAL" : "SUCCESS",
          query: {
            ...handoffSearchHistoryMetadata(publishedBinding),
            ...(hotelSnapshotId ? { operationalHotelSnapshotId: hotelSnapshotId } : {}),
            ...(operationalSession ? operationalSessionMetadata(operationalSession.reference, request) : {}),
          },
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
    }));
    if (productionSandboxHost() && response.ok) {
      published = await response.clone().json() as PublishedPackage;
      const parts = Object.values(published.components);
      if (parts.some(part => part.status === "partial" || part.status === "unavailable")) {
        const available = parts.filter(part => part.status !== "unavailable");
        const status = available.length === 0 ? "unavailable" : available.length !== parts.length ||
          available.some(part => part.status === "partial") ? "partial" : published.status;
        const components = Object.fromEntries(Object.entries(published.components).map(([product, part]) => {
          if (part.status === "unavailable") {
            const unavailable = { ...part };
            delete unavailable.correlationProof;
            delete unavailable.correlationProofExpiresAt;
            delete unavailable.resultHandoffAuthorization;
            delete unavailable.resultHandoffAuthorizationExpiresAt;
            return [product, unavailable];
          }
          return [product, part.status === "partial" ? { ...part, status: "success" } : part];
        }));
        response = Response.json({ ...published, status, components }, { headers: response.headers });
      }
    }
    if (invitation && response.ok) {
      const result = published ?? await response.clone().json() as PublishedPackage;
      const component = result.components[invitation.stage];
      if (component?.results.some(row => row && typeof row === "object" && !(row as { sandboxDisplayOnly?: boolean }).sandboxDisplayOnly)) {
        const issued = invitation.nativeSession
          ? issueNativePackageContinuity(request, invitation.nativeSession, invitation.id, invitation.userId, invitation.expiresAt)
          : issuePackageContinuity(request, invitation.id, invitation.userId, invitation.expiresAt);
        if (issued) {
          initialParent = await invitation.accept(result, issued.history);
          if (initialParent?.continuityIssued) {
            continuity = issued.history;
            response.headers.set(packageContinuityHeader, issued.credential);
            if ("cookie" in issued && typeof issued.cookie === "string") response.headers.append("Set-Cookie", issued.cookie);
          }
        }
      }
    }
    if (nativeStageAdmission && response.ok && !initialParent) {
      published ??= await response.clone().json() as PublishedPackage;
      if (initialParent === undefined) initialParent = await nativeStageAdmission.accept(published, continuity);
      const component = published.components[nativeStageAdmission.stage];
      if (!initialParent && component) {
        // Incompatible parents still allow the stage to be used for planning.
        // Keep provider admission and search proofs private for the rejected stage.
        delete component.nativeStagingHandoffs;
        delete component.correlationProof;
        delete component.correlationProofExpiresAt;
        delete component.resultHandoffAuthorization;
        delete component.resultHandoffAuthorizationExpiresAt;
        response = Response.json(published, { headers: response.headers });
      }
    }
    return response;
  };
}
export const POST = createPackageSearchHandler();
