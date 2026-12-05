import { inventoryAccounting } from "@/shared/search/inventory";
import { settleWithDeadline } from "./metasearch";
import { providersFor, registeredProviderReady, runRegisteredProviders, type ProviderRegistration } from "./providerRegistry";
import type { AggregatedResult, HotelSearchParams, NormalizedHotelResult } from "@/lib/types";
import { rememberHotels } from "@/lib/searchCache";
import { providerSearchWarnings } from "./providerSearchOutcome";
import { compareHotelsByAvailablePrice } from "@/lib/hotels/hotelResultAvailability";
import { searchKayakHotels, type KayakRequestContext } from "./kayakMetasearchProvider";
import { getHotelSearchSnapshotCohort, rememberHotelSearchCohort, rememberProviderResults } from "./providerResultCache";
import { persistHotelInventory } from "./persistHotelInventory";
import { isHotelSnapshotResultId, HotelSnapshotPublicationError } from "./hotelSnapshotPublication";
import { returnedKayakHotelSnapshot, type HotelSnapshotHandoffOrigin } from "./hotelOperationalBinding";

type BindHotelSnapshot = (snapshot: string, progressive: boolean) => Promise<HotelSnapshotHandoffOrigin | undefined>;
type HotelHandoffPublication = HotelSnapshotHandoffOrigin & { snapshot: string; expiresAt: number };
type HotelAggregate = AggregatedResult<NormalizedHotelResult> & { hotelHandoffPublication?: HotelHandoffPublication };
type PersistHotelResults = (...args: Parameters<typeof persistHotelProviderResults>) => Promise<HotelHandoffPublication | void>;

type HotelSearchOptions = { signal?: AbortSignal; deadlineMs?: number; requestId?: string; providers?: readonly ProviderRegistration<"hotels">[]; kayak?: KayakRequestContext; defer?: (task: () => Promise<void>) => void;
  bindSnapshot?: BindHotelSnapshot; dependencies?: { searchKayak: typeof searchKayakHotels; persist: PersistHotelResults } };

export type HotelProviderMode = "kayak-sandbox";

/** The installed progressive protocol carries a KAYAK-only checkpoint. New
 * provider plans use the already-compatible canonical full response instead
 * of inventing another cursor format or omitting independent inventory. */
export function hotelSearchRequiresCanonicalResponse(injected?:readonly ProviderRegistration<"hotels">[]) {
  return providersFor("hotels",injected).some(provider=>provider.id!=="kayak" && registeredProviderReady(provider));
}

async function persistHotelProviderResults(
  results: NormalizedHotelResult[],
  search: HotelSearchParams,
  defer?: HotelSearchOptions["defer"],
  individualResults: NormalizedHotelResult[] = results,
  options: { bindSnapshot?: BindHotelSnapshot; progressive?: boolean } = {},
): Promise<HotelHandoffPublication | undefined> {
  const snapshot = options.bindSnapshot ? returnedKayakHotelSnapshot(results) : undefined;
  const publishedAt = Date.now();
  const origin = snapshot ? await options.bindSnapshot?.(snapshot, options.progressive === true) : undefined;
  let hotelHandoffPublication: HotelHandoffPublication | undefined;
  const handoff = snapshot && origin ? {
    snapshot, origin, onCertified: (expiresAt: number) => { hotelHandoffPublication = { snapshot, ...origin, expiresAt }; },
  } : undefined;
  await persistHotelInventory(
    async () => {
      const published = await rememberHotelSearchCohort(results, search, publishedAt, handoff);
      if (!published && results.some(row => isHotelSnapshotResultId(row.id))) throw new HotelSnapshotPublicationError();
      return published;
    },
    requireComplete => rememberProviderResults("hotel", individualResults, search, Date.now(), { requireComplete, requiresHotelSnapshot: true }),
    defer,
  );
  // UUID snapshot readers use their certified durable generation. A late local
  // memory write must not shadow newer rates or expose a rejected candidate.
  const legacy = results.filter(row => !isHotelSnapshotResultId(row.id));
  if (legacy.length) rememberHotels(legacy, search);
  return hotelHandoffPublication;
}

/** Provider-only search mode used by gated diagnostics while retaining the canonical Hotel UI contract. */
export async function searchHotelsByProvider(
  search: HotelSearchParams,
  provider: HotelProviderMode,
  options: HotelSearchOptions = {},
): Promise<HotelAggregate> {
  const startedAt = Date.now();
  if (provider !== "kayak-sandbox") {
    return {
      results: [],
      providerStatuses: [],
      warnings: ["Unsupported Hotel provider mode."],
      latencyMs: Date.now() - startedAt,
      unavailableMessage: "This Hotel provider mode is unavailable.",
    };
  }

  const providerStatuses = await runRegisteredProviders(providersFor("hotels", options.providers).filter(registration=>registration.id==="kayak").map(registration =>
    options.dependencies && registration.id === "kayak" ? {...registration, readiness:()=>({configured:true,enabled:true}), execute: (query: HotelSearchParams, context: import("./providerRegistry").ProviderExecutionContext) => options.dependencies!.searchKayak(query, context.kayak)} : registration), search, options);
  const inventory = providerStatuses.flatMap(provider => provider.results);
  const results = [...inventory].sort(compareHotelsByAvailablePrice);
  const hotelHandoffPublication = await (options.dependencies?.persist ?? persistHotelProviderResults)(
    results, search, options.defer, results, { bindSnapshot: options.bindSnapshot },
  );

  console.info("[search:inventory-accounting]",{requestId:options.requestId,product:"hotels",stages:inventoryAccounting([{stage:"normalized",rows:inventory},{stage:"deduplicated",rows:results}])});
  return {
    results,
    providerStatuses,
    warnings: providerSearchWarnings(providerStatuses, results.length),
    latencyMs: Date.now() - startedAt,
    ...(hotelHandoffPublication ? { hotelHandoffPublication } : {}),
  };
}

/** Availability results contain provider offers only. Catalogue planning data is not inventory. */
export async function searchHotels(
  search: HotelSearchParams,
  options: HotelSearchOptions = {},
): Promise<HotelAggregate> {
  const startedAt = Date.now();
  const providerStatuses = await runRegisteredProviders(providersFor("hotels", options.providers).map(registration =>
    options.dependencies && registration.id === "kayak" ? {...registration, readiness:()=>({configured:true,enabled:true}), execute: (query: HotelSearchParams, context: import("./providerRegistry").ProviderExecutionContext) => options.dependencies!.searchKayak(query, context.kayak)} : registration), search, options);
  const inventory = providerStatuses.flatMap(provider => provider.results);
  const results = dedupeHotels(inventory).sort(
    compareHotelsByAvailablePrice,
  );
  const hotelHandoffPublication = await (options.dependencies?.persist ?? persistHotelProviderResults)(
    results, search, options.defer, results, { bindSnapshot: options.bindSnapshot },
  );
  console.info("[search:inventory-accounting]",{requestId:options.requestId,product:"hotels",stages:inventoryAccounting([{stage:"normalized",rows:inventory},{stage:"deduplicated",rows:results}])});
  return {
    results,
    providerStatuses,
    warnings: providerSearchWarnings(providerStatuses, results.length),
    latencyMs: Date.now() - startedAt,
    ...(hotelHandoffPublication ? { hotelHandoffPublication } : {}),
  };
}

export function dedupeHotels(results: NormalizedHotelResult[]) {
  const seen = new Map<string, NormalizedHotelResult>();
  for (const result of results) {
    // Names are not property identities, and properties can have distinct rates.
    // Remove only repetitions of the same provider offer; never let catalogue
    // ordering erase live offers or their room/cancellation terms.
    const key = JSON.stringify([result.provider, result.id]);
    if (!seen.has(key)) seen.set(key, result);
  }
  return [...seen.values()];
}

/** Authoritative hotel business service used by the signed legacy transport. */
export async function searchHotelBatch(search:HotelSearchParams, context:KayakRequestContext, snapshot:string, checkpoint?:import("./kayakSandbox").KayakHotelBatchCheckpoint, options: {providers?:readonly ProviderRegistration<"hotels">[];getCohort?:typeof getHotelSearchSnapshotCohort;persist?: PersistHotelResults; defer?: HotelSearchOptions["defer"]; bindSnapshot?: BindHotelSnapshot} = {}) {
  const registration=providersFor("hotels",options.providers).find(provider=>provider.id==="kayak");
  if(!registration?.hotelBatch || !registeredProviderReady(registration) || !registration.supports(search)) return {supported:false as const};
  const outcome=await settleWithDeadline(signal=>registration.hotelBatch!(search,{...context,signal},snapshot,checkpoint),registration.timeoutMs,context.signal,()=>null);
  if(!outcome) throw new Error("Hotel batch unavailable");
  if(!outcome.supported) return outcome;
  const previous=checkpoint ? (await (options.getCohort??getHotelSearchSnapshotCohort)(search,snapshot)).filter(row=>row.id.startsWith("kayak-sandbox:"+snapshot+":")) : [];
  if(checkpoint && !previous.length) throw new Error("Hotel snapshot expired");
  const cumulative=dedupeHotels([...previous,...outcome.results]);
  const hotelHandoffPublication = await (options.persist ?? persistHotelProviderResults)(
    cumulative, search, options.defer, outcome.results, { bindSnapshot: options.bindSnapshot, progressive: Boolean(outcome.batch.checkpoint) },
  );
  return { ...outcome, cumulative, ...(hotelHandoffPublication ? { hotelHandoffPublication } : {}) };
}
