import { providersFor, runRegisteredProviders, type ProviderRegistration } from "./providerRegistry";
import type { CarInventoryStatus, LocationBoundCarSearchParams, NormalizedCarResult } from "@/lib/cars/types";
import type { ProviderResult } from "@/lib/types";
import { providerSearchWarnings } from "./providerSearchOutcome";
import { searchKayakCars, type KayakRequestContext } from "./kayakMetasearchProvider";
import { getCarSearchCohort, getProviderResult, rememberCarSearchCohort, rememberProviderResults } from "./providerResultCache";
import type { PublicEnvironment } from "@/lib/stagingSafety";
import type { HandoffSearchBinding } from "@/services/handoffSearchBinding";

export type CarSearchResult={results:NormalizedCarResult[];status:CarInventoryStatus;warnings:string[];providerStatuses:ProviderResult<NormalizedCarResult>[];unsupported?:boolean;handoffAuthorizationExpiresAt?:number;handoffPublishedResultIds?:Set<string>};
export type NativeCarHandoffSearch = { requestId: string; sessionId: string; environment: PublicEnvironment };
type CarSearchDependencies = {
  searchKayak: typeof searchKayakCars;
  rememberResults: typeof rememberProviderResults<NormalizedCarResult>;
  rememberCohort: typeof rememberCarSearchCohort;
};
const carSearchDependencies: CarSearchDependencies = {
  searchKayak: searchKayakCars,
  rememberResults: rememberProviderResults,
  rememberCohort: rememberCarSearchCohort,
};
export async function searchCars(search: LocationBoundCarSearchParams, options: {
  signal?: AbortSignal; deadlineMs?: number; kayak?: KayakRequestContext; requestId?: string;
  providers?: readonly ProviderRegistration<"cars">[]; dependencies?: CarSearchDependencies;
  nativeHandoffSearch?: NativeCarHandoffSearch;
  handoffSearchBinding?: HandoffSearchBinding;
} = {}): Promise<CarSearchResult> {
  if(!search.pickupLocation||!search.pickupDate||!search.dropoffDate)return{results:[],status:"invalid-search",warnings:[],providerStatuses:[]};
  const dependencies = options.dependencies ?? carSearchDependencies;
  const providerStatuses = await runRegisteredProviders(providersFor("cars", options.providers).map(registration =>
    options.dependencies && registration.id === "kayak" ? {...registration, readiness:()=>({configured:true,enabled:true}), execute:(query:LocationBoundCarSearchParams, context:import("./providerRegistry").ProviderExecutionContext) => dependencies.searchKayak(query, context.kayak)} : registration), search, options);
  const inventory = providerStatuses.flatMap(provider => provider.results);
  const kayak = providerStatuses.find(provider => provider.provider === "KAYAK sandbox") ?? providerStatuses[0] ?? {provider:"none",status:"skipped" as const,results:[],latencyMs:0};
  console.info("[car-search:provider-diagnostics]", {
    requestId: options.requestId,
    kayakClientIpPresent: Boolean(options.kayak?.clientIp),
    pickupLocationTargetPresent: Boolean(search.pickupLocationTarget),
    dropoffLocationTargetPresent: Boolean(search.dropoffLocationTarget),
    provider: kayak.provider,
    status: kayak.status,
    resultCount: kayak.results.length,
    latencyMs: kayak.latencyMs,
    errorCategory: kayak.errorCategory,
    errorReason: kayak.errorReason,
  });
  // The exact result cache is server-owned and short-lived. Preserve native
  // search provenance there without adding anything to the public inventory.
  const resultContext = { ...search,
    ...(options.nativeHandoffSearch ? { nativeHandoffSearch: options.nativeHandoffSearch } : {}),
    ...(options.handoffSearchBinding ? { handoffSearchBinding: options.handoffSearchBinding } : {}),
  };
  // Only committed exact rows can authorize a handoff. A criteria cohort can
  // still supply display inventory when the individual cache write fails.
  let handoffAuthorizationExpiresAt: number | undefined;
  const handoffPublishedResultIds = new Set<string>();
  const persisted = await Promise.allSettled([
    dependencies.rememberResults("car", inventory, resultContext, undefined, options.handoffSearchBinding ? {
      onCarRowsCommitted: (expiresAt, resultIds) => {
        handoffAuthorizationExpiresAt = expiresAt;
        resultIds.forEach(id => handoffPublishedResultIds.add(id));
      },
    } : undefined),
    dependencies.rememberCohort(inventory, search),
  ]);
  if(persisted.every(result=>result.status==="rejected") && inventory.length) return {results:[],status:"unavailable",warnings:["Car results are temporarily unavailable."],providerStatuses};
  const warnings = kayak.errorReason === "pickup_time_past"
    ? ["KAYAK could not search this pick-up time because it has already passed at the rental location. Choose a later pick-up time or date."]
    : providerSearchWarnings(providerStatuses, inventory.length);
  // Static fixture prices must never become apparent rental availability.
  return{results:inventory,status:!inventory.length && warnings.length ? "unavailable" : "available",warnings,providerStatuses,
    ...(handoffAuthorizationExpiresAt !== undefined ? { handoffAuthorizationExpiresAt, handoffPublishedResultIds } : {}),
    unsupported: !inventory.length && kayak.status === "skipped" && (kayak.errorReason === "unsupported_search" || kayak.errorReason === "unsupported_location")};
}
const KAYAK_CAR_ID_PREFIX = "kayak-sandbox:";

export function isKayakCarResultId(id: string) {
  const opaqueId = id.startsWith(KAYAK_CAR_ID_PREFIX) ? id.slice(KAYAK_CAR_ID_PREFIX.length) : "";
  return opaqueId.length > 0 && opaqueId.length <= 512 && !/[\\/?#\u0000-\u001f\u007f]/.test(opaqueId);
}

function isExactKayakCar(result: NormalizedCarResult | null | undefined, id: string) {
  const policy = (result as (NormalizedCarResult & { searchPolicy?: { source?: string } }) | null | undefined)?.searchPolicy;
  return Boolean(result && result.id === id && result.inventorySource === "kayak-sandbox" &&
    (!policy || policy.source === "kayak-sandbox") && Array.isArray(result.offers));
}

export type CarDetailsDependencies = {
  getExact: typeof getProviderResult<NormalizedCarResult>;
  getCohort: typeof getCarSearchCohort;
  searchKayak: typeof searchKayakCars;
  rememberExact: typeof rememberProviderResults<NormalizedCarResult>;
  rememberCohort: typeof rememberCarSearchCohort;
};

const carDetailsDependencies: CarDetailsDependencies = {
  getExact: (vertical, id) => getProviderResult<NormalizedCarResult>(vertical, id),
  getCohort: getCarSearchCohort,
  searchKayak: searchKayakCars,
  rememberExact: rememberProviderResults,
  rememberCohort: rememberCarSearchCohort,
};

/** Resolve provider IDs without ever interpreting them as static catalogue IDs.
 * All accepted result data comes from server-owned cache records or a fresh
 * provider response; the URL supplies only identity and canonical criteria. */
export async function resolveCarDetails(
  id: string,
  search?: LocationBoundCarSearchParams,
  kayak?: KayakRequestContext,
  dependencies: CarDetailsDependencies = carDetailsDependencies,
) {
  if (!id.startsWith(KAYAK_CAR_ID_PREFIX)) {
    return null;
  }
  if (!isKayakCarResultId(id)) return null;

  const cached = await dependencies.getExact("car", id);
  if (isExactKayakCar(cached, id)) return cached;
  if (!search) return null;

  const cohortMatch = (await dependencies.getCohort(search)).find(result => isExactKayakCar(result, id));
  if (cohortMatch) return cohortMatch;

  // Search-scoped IDs cannot be reconstructed by an unrelated fresh search.
  return null;
}

export const getCarDetails = resolveCarDetails;
