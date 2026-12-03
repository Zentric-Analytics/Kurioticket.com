import type { HotelResult } from "../../api/travelApi";
import type { ExchangeRates } from "../currency/displayCurrency";
import type { HotelDisplayPriceSnapshot } from "./hotelDetailCurrency";
import { createHotelPriceEvaluator, filterHotelSteps, type HotelFilters } from "./hotelFilters";
import { sortHotelSteps, type HotelSortMode } from "./hotelSort";
import { getComparableHotelTotalUsd } from "../../../../../src/lib/hotels/hotelResultAvailability";
import { hotelVisiblePriceSteps } from "./hotelVisiblePrices";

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

function* presentationSteps(input: HotelPresentationInput): Generator<void, HotelPresentationResult, void> {
  const { hotels, filters, sort, rates, currency, visibleLimit } = input;
  const filtered = yield* filterHotelSteps(hotels, filters, { price: { valueForResult: createHotelPriceEvaluator(rates) } });
  let cheapestHotelId: string | null = null, lowestTotal: number | null = null;
  for (const hotel of filtered) {
    const total = getComparableHotelTotalUsd(hotel, rates);
    if (total !== null && (lowestTotal === null || total < lowestTotal)) { lowestTotal = total; cheapestHotelId = hotel.id; }
    yield;
  }
  const sorted = yield* sortHotelSteps(filtered, sort, rates);
  const prices = yield* hotelVisiblePriceSteps(sorted, visibleLimit, currency, rates);
  return { filtered, sorted, prices, cheapestHotelId };
}

/** One immutable results/filter/FX generation. No scheduling, publication or cross-call cache.
 * The owner must dispose replacement work; each step bounds rows/comparisons/copies/cards,
 * not the duration of one predicate, string operation or Intl formatter. */
export function createHotelPresentationWork(input: HotelPresentationInput): HotelPresentationWork {
  return adaptPresentationSteps(presentationSteps(input));
}

export type HotelPriceProjectionInput = Pick<HotelPresentationInput, "rates" | "currency" | "visibleLimit">;

function* priceProjectionSteps(input: HotelPriceProjectionInput, prepared: HotelPresentationResult): Generator<void, HotelPresentationResult, void> {
  const prices = yield* hotelVisiblePriceSteps(prepared.sorted, input.visibleLimit, input.currency, input.rates, true, prepared.prices);
  return { filtered: prepared.filtered, sorted: prepared.sorted, cheapestHotelId: prepared.cheapestHotelId, prices };
}

/** Caller must verify the same immutable hotels/filter/sort/FX/attempt owner before reuse.
 * Only currency/reveal-window projection may change. This helper does not validate that
 * ownership, cache results globally, or authorize reuse across generations. */
export function createHotelPriceProjectionWork(input: HotelPriceProjectionInput, prepared: HotelPresentationResult): HotelPresentationWork {
  return adaptPresentationSteps(priceProjectionSteps(input, prepared));
}

function adaptPresentationSteps(steps: Generator<void, HotelPresentationResult, void>): HotelPresentationWork {
  let iterator: Generator<void, HotelPresentationResult, void> | null = steps;
  let completed: HotelPresentationResult | undefined;
  return {
    step(maximumUnits) {
      if (!Number.isSafeInteger(maximumUnits) || maximumUnits < 1) throw new RangeError("Hotel work budget must be a positive safe integer.");
      if (completed) return { done: true, value: completed };
      if (!iterator) throw new Error("Hotel presentation work has been disposed.");
      for (let unit = 0; unit < maximumUnits; unit++) {
        const next = iterator.next();
        if (next.done) { completed = next.value; iterator = null; return { done: true, value: completed }; }
      }
      return { done: false };
    },
    dispose() { if (iterator) iterator.return(undefined as never); iterator = null; completed = undefined; },
  };
}
