import type { HandoffSearchBinding } from "@/services/handoffSearchBinding";
import type { PackageProviderEvidence } from "@/lib/deals/packageSearchRecord";
import type { NativePackageStagingHandoff } from "@/lib/resultHandoffAuthorizationWire";
import { nativePackageStagingCar, nativePackageStagingFlight, nativePackageStagingHotel } from "@/lib/deals/nativePackageStagingHandoff";
import { toPublicFlight, toPublicHotel } from "@/lib/searchCache";
import {
  buildCarApiPayload,
  buildFlightApiPayload,
  buildHotelApiPayload,
  getIncludedProducts,
  type DealsProduct,
  type DealsSearch,
} from "@/lib/deals/dealsSearchParams";
import { classifyCars, classifyFlights, classifyHotels } from "@/lib/travel/searchContract";
import { isUnsupportedProviderSearch } from "@/services/travel/providerSearchOutcome";
import type { KayakRequestContext } from "./kayakMetasearchProvider";
import { searchCars } from "@/services/travel/carAggregator";
import { searchFlights } from "@/services/travel/flightAggregator";
import { resolveFlightHandoff } from "@/services/travel/flightHandoff";
import { searchHotels } from "@/services/travel/hotelAggregator";
import type { HotelSnapshotHandoffOrigin } from "@/services/travel/hotelOperationalBinding";
import { isFeatureEnabled } from "@/lib/feature-controls/service";

export type PackageComponent = {
  status: "success" | "empty" | "unavailable";
  results: unknown[];
  warnings: string[];
  warningCategory?: "unsupported_search";
  source: string;
  requestId: string;
  correlationProof?: string;
  correlationProofExpiresAt?: number;
  resultHandoffAuthorization?: string;
  resultHandoffAuthorizationExpiresAt?: number;
  nativeStagingHandoffs?: NativePackageStagingHandoff[];
};

export type CanonicalPackageSearchResponse = {
  mode: DealsSearch["mode"];
  query: DealsSearch;
  status: "success" | "partial" | "empty" | "unavailable";
  components: Partial<Record<DealsProduct, PackageComponent>>;
  /** Reserved exclusively for real provider-backed bundle offers. */
  packageOffers: never[];
};

const unavailable = (requestId: string): PackageComponent => ({
  status: "unavailable",
  results: [],
  warnings: ["This component is temporarily unavailable."],
  source: "unavailable",
  requestId,
});

export async function searchPackage(
  query: DealsSearch,
  requestId = crypto.randomUUID(),
  overrides: Partial<Record<DealsProduct, () => Promise<PackageComponent>>> = {},
  scope: "all" | "hotel-only" | DealsProduct = "all",
  observeProviders?: (product: DealsProduct, statuses: readonly PackageProviderEvidence[]) => void,
  observeFailure?: (product: DealsProduct, reason: string) => void,
  kayak?: KayakRequestContext,
  binding?: HandoffSearchBinding,
  handoff?: {
    bindHotelSnapshot?: (snapshot: string, progressive: boolean) => Promise<HotelSnapshotHandoffOrigin | undefined>;
    published: (product: DealsProduct, expiresAt: number, hotelSnapshot?: string) => void;
    nativeStaging?: boolean;
  },
): Promise<CanonicalPackageSearchResponse> {
  const included = getIncludedProducts(query.mode);
  const productScope = scope === "hotel-only" ? "hotel" : scope;
  if (productScope !== "all") {
    if (!included[productScope]) throw new Error("Hotel-first search requires a hotel component or the requested stage is not included.");
    included.flight = productScope === "flight";
    included.hotel = productScope === "hotel";
    included.car = productScope === "car";
  }
  const componentId = (product: DealsProduct) => binding?.originProduct === product ? binding.requestId : `${requestId}:${product}`;
  const failed = (product: DealsProduct, reason: string) => {
    observeFailure?.(product, reason);
    return unavailable(componentId(product));
  };
  const requestOptions = (product: DealsProduct) => {
    const id = componentId(product);
    return { requestId: id, handoffSearchBinding: binding?.originProduct === product ? binding : undefined, kayak: kayak ? { ...kayak, requestId: id } : undefined };
  };
  const tasks: Partial<Record<DealsProduct, Promise<PackageComponent>>> = {};

  if (included.flight) tasks.flight = overrides.flight?.() ?? isFeatureEnabled("FLIGHT_SEARCH_ENABLED").then((enabled) => enabled ? searchFlights(buildFlightApiPayload(query), {
    ...requestOptions("flight"),
    // Bound persistence for Package results before any offers are published.
    maxOffersPerProvider: 100,
  })
    .then((aggregate) => {
      observeProviders?.("flight", aggregate.providerStatuses);
      if (aggregate.unavailableMessage) return failed("flight", "provider_unavailable");
      const response = classifyFlights(aggregate.results.map(toPublicFlight), buildFlightApiPayload(query), aggregate.warnings, componentId("flight"));
      if (response.status === "unavailable") return failed("flight", "provider_unavailable");
      if (response.status === "partial") observeFailure?.("flight", "incomplete_results");
      if (response.results.length && aggregate.handoffAuthorizationExpiresAt) handoff?.published("flight", aggregate.handoffAuthorizationExpiresAt);
      const results = response.results.map(result => ({ ...result, providerHandoffAvailable: Boolean(resolveFlightHandoff(result)) }));
      const nativeStagingHandoffs = handoff?.nativeStaging && aggregate.handoffAuthorizationExpiresAt
        ? results.flatMap(nativePackageStagingFlight) : undefined;
      return { status: results.length ? "success" : "empty", results, warnings: response.warnings, source: response.source, requestId: response.requestId,
        ...(nativeStagingHandoffs?.length ? { nativeStagingHandoffs } : {}) };
    }) : failed("flight", "search_disabled"));
  if (included.hotel) tasks.hotel = overrides.hotel?.() ?? isFeatureEnabled("HOTEL_SEARCH_ENABLED").then((enabled) => enabled ? searchHotels(buildHotelApiPayload(query), {
    ...requestOptions("hotel"), bindSnapshot: handoff?.bindHotelSnapshot,
  }).then((aggregate) => {
    observeProviders?.("hotel", aggregate.providerStatuses);
    if (!aggregate.results.length && isUnsupportedProviderSearch(aggregate.providerStatuses)) {
      return { ...failed("hotel", "unsupported_search"), warningCategory: "unsupported_search" as const };
    }
    if (aggregate.unavailableMessage) return failed("hotel", "provider_unavailable");
    const response = classifyHotels(aggregate.results.map(toPublicHotel), aggregate.warnings, componentId("hotel"));
    if (response.status === "unavailable") return failed("hotel", "provider_unavailable");
    if (response.status === "partial") observeFailure?.("hotel", "incomplete_results");
    const publication = aggregate.hotelHandoffPublication;
    if (response.results.length && publication) handoff?.published("hotel", publication.expiresAt, publication.snapshot);
    const nativeStagingHandoffs = handoff?.nativeStaging && publication
      ? response.results.flatMap(nativePackageStagingHotel) : undefined;
    return { status: response.results.length ? "success" : "empty", results: response.results, warnings: response.warnings, source: response.source, requestId: response.requestId,
      ...(nativeStagingHandoffs?.length ? { nativeStagingHandoffs } : {}) };
  }) : failed("hotel", "search_disabled"));
  if (included.car) tasks.car = overrides.car?.() ?? isFeatureEnabled("CAR_SEARCH_ENABLED").then((enabled) => enabled ? searchCars(buildCarApiPayload(query), requestOptions("car")).then((aggregate) => {
    observeProviders?.("car", aggregate.providerStatuses);
    if (aggregate.unsupported || aggregate.status === "invalid-search") {
      return { ...failed("car", "unsupported_search"), warningCategory: "unsupported_search" as const };
    }
    if (aggregate.status === "unavailable") return failed("car", "provider_unavailable");
    const response = classifyCars(aggregate.results, buildCarApiPayload(query), componentId("car"), aggregate.warnings);
    if (response.status === "unavailable") return failed("car", "provider_unavailable");
    if (response.status === "partial") observeFailure?.("car", "incomplete_results");
    if (response.results.length && aggregate.handoffAuthorizationExpiresAt &&
        response.results.every(result => aggregate.handoffPublishedResultIds?.has(result.id))) {
      handoff?.published("car", aggregate.handoffAuthorizationExpiresAt);
    }
    const nativeStagingHandoffs = handoff?.nativeStaging && aggregate.handoffPublishedResultIds
      ? response.results.filter(result => aggregate.handoffPublishedResultIds?.has(result.id)).flatMap(nativePackageStagingCar) : undefined;
    return { status: response.results.length ? "success" : "empty", results: response.results, warnings: response.warnings, source: response.source, requestId: response.requestId,
      ...(nativeStagingHandoffs?.length ? { nativeStagingHandoffs } : {}) };
  }) : failed("car", "search_disabled"));

  const entries = await Promise.all(Object.entries(tasks).map(async ([product, task]) => {
    try { return [product, await task] as const; }
    catch { return [product, failed(product as DealsProduct, "search_failed")] as const; }
  }));
  const components = Object.fromEntries(entries) as CanonicalPackageSearchResponse["components"];
  const values = Object.values(components);
  const available = values.filter((component) => component.status !== "unavailable");
  const resultCount = values.reduce((count, component) => count + component.results.length, 0);
  const status = available.length === 0 ? "unavailable" : available.length < values.length ? "partial" : resultCount === 0 ? "empty" : "success";
  return { mode: query.mode, query, status, components, packageOffers: [] };
}
