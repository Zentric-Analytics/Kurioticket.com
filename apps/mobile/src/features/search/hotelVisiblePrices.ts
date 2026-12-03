import type { HotelResult } from "../../api/travelApi";
import type { ExchangeRates } from "../currency/displayCurrency";
import { canReuseHotelDisplayPrices, createHotelDisplayPrices, type HotelDisplayPriceSnapshot } from "./hotelDetailCurrency";
import { validateHotelWorkBudget, type HotelIncrementalWork } from "./hotelIncrementalMerge";

function visibleEnd(results: readonly HotelResult[], limit: number) {
  return Math.min(results.length, Math.max(0, Math.floor(limit))) || 0;
}
/** One authoritative row predicate/formatter for synchronous and cooperative callers. */
function addVisiblePrice(prices: Map<string, HotelDisplayPriceSnapshot>, result: HotelResult, currency: string,
  rates: ExchangeRates, cached?: ReadonlyMap<string, HotelDisplayPriceSnapshot>) {
  if (Number.isFinite(result.pricePerNight) && Number.isFinite(result.totalPrice) && typeof result.currency === "string") {
    const snapshot = cached?.get(result.id);
    // Empty display currency is a formatting fallback, not an optional reuse constraint.
    const reusable = Boolean(currency) && canReuseHotelDisplayPrices({ snapshot, providerNightly: result.pricePerNight!,
      providerTotal: result.totalPrice!, providerCurrency: result.currency, displayCurrency: currency });
    prices.set(result.id, reusable ? snapshot!
      : createHotelDisplayPrices(result.pricePerNight!, result.totalPrice!, result.currency, currency, rates));
  }
}

/** Caller validates immutable FX/base ownership before supplying an optional cache. */
export function createHotelVisiblePriceWork(results: readonly HotelResult[], limit: number, currency: string,
  rates: ExchangeRates, cached?: ReadonlyMap<string, HotelDisplayPriceSnapshot>): HotelIncrementalWork<Map<string, HotelDisplayPriceSnapshot>> {
  let rows: readonly HotelResult[] | null = results, exchange: ExchangeRates | null = rates;
  let previous: ReadonlyMap<string, HotelDisplayPriceSnapshot> | undefined = cached;
  let prices = new Map<string, HotelDisplayPriceSnapshot>(), index = 0, disposed = false;
  const end = visibleEnd(results, limit), pending = Object.freeze({ done: false as const });
  let completed: { done: true; value: Map<string, HotelDisplayPriceSnapshot> } | undefined;
  return {
    step(maximumUnits) {
      validateHotelWorkBudget(maximumUnits);
      if (disposed) throw new Error("Hotel price work has been disposed.");
      if (completed) return completed;
      for (let unit = 0; unit < maximumUnits; unit++) {
        if (index < end) { addVisiblePrice(prices, rows![index++], currency, exchange!, previous); continue; }
        rows = null; exchange = null; previous = undefined;
        completed = { done: true, value: prices }; return completed;
      }
      return pending;
    },
    dispose() { disposed = true; rows = null; exchange = null; previous = undefined; prices = new Map(); completed = undefined; },
  };
}

/** Compatibility export; hot cooperative work uses the direct cursor. */
export function* hotelVisiblePriceSteps(results: readonly HotelResult[], limit: number, currency: string, rates: ExchangeRates,
  cooperative = true, cached?: ReadonlyMap<string, HotelDisplayPriceSnapshot>): Generator<void, Map<string, HotelDisplayPriceSnapshot>, void> {
  if (!cooperative && !cached) return hotelVisiblePrices(results, limit, currency, rates);
  const work = createHotelVisiblePriceWork(results, limit, currency, rates, cached);
  try { let next = work.step(1); while (!next.done) { if (cooperative) yield; next = work.step(1); } return next.value; }
  finally { work.dispose(); }
}

/** Full inventory remains available; formatting follows the sorted reveal window only. */
export function hotelVisiblePrices(results: readonly HotelResult[], limit: number, currency: string, rates: ExchangeRates) {
  const prices = new Map<string, HotelDisplayPriceSnapshot>(), end = visibleEnd(results, limit);
  for (let index = 0; index < end; index++) addVisiblePrice(prices, results[index], currency, rates);
  return prices;
}
