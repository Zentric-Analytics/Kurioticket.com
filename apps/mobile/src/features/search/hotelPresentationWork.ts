import type { HotelResult } from "../../api/travelApi";
import type { ExchangeRates } from "../currency/displayCurrency";
import type { HotelDisplayPriceSnapshot } from "./hotelDetailCurrency";
import { createHotelPriceEvaluator, createHotelFilterPredicate, type HotelFilters } from "./hotelFilters";
import { createHotelSortWork, type HotelSortMode } from "./hotelSort";
import { getComparableHotelTotalUsd } from "../../../../../src/lib/hotels/hotelResultAvailability";
import { createHotelVisiblePriceWork } from "./hotelVisiblePrices";
import { validateHotelWorkBudget, type HotelIncrementalWork } from "./hotelIncrementalMerge";

export type HotelPresentationInput = {
  hotels: readonly HotelResult[];
  filters: HotelFilters;
  sort: HotelSortMode;
  rates: ExchangeRates;
  currency: string;
  visibleLimit: number;
};
export type HotelPresentationResult = {
  filtered: HotelResult[];
  sorted: HotelResult[];
  prices: Map<string, HotelDisplayPriceSnapshot>;
  cheapestHotelId: string | null;
};
export type HotelPresentationWork = {
  step: (maximumUnits: number) => { done: false } | { done: true; value: HotelPresentationResult };
  dispose: () => void;
};

const pending = Object.freeze({ done: false as const });

/** Immutable owner generation. Each unit handles one row or one cursor transition.
 * No scheduling, cross-call cache, or hard duration bound for a predicate/Intl call. */
export function createHotelPresentationWork(input: HotelPresentationInput): HotelPresentationWork {
  let owner: HotelPresentationInput | null = input;
  let predicate: ((hotel: HotelResult) => boolean) | null = null;
  let filtered: HotelResult[] = [], sorted: HotelResult[] = [];
  let cheapestHotelId: string | null = null, lowestTotal: number | null = null, index = 0;
  let sorting: HotelIncrementalWork<HotelResult[]> | null = null;
  let pricing: HotelIncrementalWork<Map<string, HotelDisplayPriceSnapshot>> | null = null;
  let phase: "filter" | "cheapest" | "sort" | "prices" = "filter", disposed = false;
  let completed: { done: true; value: HotelPresentationResult } | undefined;
  return {
    step(maximumUnits) {
      validateHotelWorkBudget(maximumUnits);
      if (disposed) throw new Error("Hotel presentation work has been disposed.");
      if (completed) return completed;
      for (let unit = 0; unit < maximumUnits; unit++) {
        if (phase === "filter") {
          predicate ??= createHotelFilterPredicate(owner!.filters, { price: { valueForResult: createHotelPriceEvaluator(owner!.rates) } }, true);
          if (index < owner!.hotels.length) {
            if (index in owner!.hotels && predicate(owner!.hotels[index])) filtered.push(owner!.hotels[index]);
            index++; continue;
          }
          predicate = null; index = 0; phase = "cheapest";
        }
        if (phase === "cheapest") {
          if (index < filtered.length) {
            const hotel = filtered[index++], total = getComparableHotelTotalUsd(hotel, owner!.rates);
            if (total !== null && (lowestTotal === null || total < lowestTotal)) { lowestTotal = total; cheapestHotelId = hotel.id; }
            continue;
          }
          sorting = createHotelSortWork(filtered, owner!.sort, owner!.rates); phase = "sort";
        }
        if (phase === "sort") {
          const next = sorting!.step(1);
          if (!next.done) continue;
          sorted = next.value; sorting!.dispose(); sorting = null;
          pricing = createHotelVisiblePriceWork(sorted, owner!.visibleLimit, owner!.currency, owner!.rates); phase = "prices";
          continue;
        }
        const next = pricing!.step(1);
        if (!next.done) continue;
        const prices = next.value; pricing!.dispose(); pricing = null; owner = null;
        completed = { done: true, value: { filtered, sorted, prices, cheapestHotelId } }; return completed;
      }
      return pending;
    },
    dispose() {
      disposed = true; owner = null; predicate = null; filtered = []; sorted = []; cheapestHotelId = null; lowestTotal = null; completed = undefined;
      const sortWork = sorting, priceWork = pricing; sorting = null; pricing = null;
      try { sortWork?.dispose(); } finally { priceWork?.dispose(); }
    },
  };
}

export type HotelPriceProjectionInput = Pick<HotelPresentationInput, "rates" | "currency" | "visibleLimit">;
/** Caller validates identical immutable hotels/filter/sort/FX/attempt ownership.
 * Only currency/reveal projection may change; this does not authorize cross-generation reuse. */
export function createHotelPriceProjectionWork(input: HotelPriceProjectionInput, prepared: HotelPresentationResult): HotelPresentationWork {
  let previous: HotelPresentationResult | null = prepared;
  let pricing: HotelIncrementalWork<Map<string, HotelDisplayPriceSnapshot>> | null = createHotelVisiblePriceWork(
    prepared.sorted, input.visibleLimit, input.currency, input.rates, prepared.prices);
  let completed: { done: true; value: HotelPresentationResult } | undefined, disposed = false;
  return {
    step(maximumUnits) {
      validateHotelWorkBudget(maximumUnits);
      if (disposed) throw new Error("Hotel presentation work has been disposed.");
      if (completed) return completed;
      const next = pricing!.step(maximumUnits);
      if (!next.done) return pending;
      completed = { done: true, value: { filtered: previous!.filtered, sorted: previous!.sorted,
        cheapestHotelId: previous!.cheapestHotelId, prices: next.value } };
      pricing!.dispose(); pricing = null; previous = null; return completed;
    },
    dispose() { disposed = true; previous = null; completed = undefined; const owned = pricing; pricing = null; owned?.dispose(); },
  };
}
