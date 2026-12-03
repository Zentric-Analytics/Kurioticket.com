import type { HotelResult } from "../../api/travelApi";
import type { ExchangeRates } from "../currency/displayCurrency";
import { canReuseHotelDisplayPrices, createHotelDisplayPrices, type HotelDisplayPriceSnapshot } from "./hotelDetailCurrency";

/** Price presentation follows the same sorted reveal window as the result list.
 * Full inventory remains available to filtering/sorting without eager Intl work. */
export function* hotelVisiblePriceSteps(results: readonly HotelResult[], limit: number, currency: string, rates: ExchangeRates, cooperative = true, cached?: ReadonlyMap<string, HotelDisplayPriceSnapshot>): Generator<void, Map<string, HotelDisplayPriceSnapshot>, void> {
  const prices = new Map<string, HotelDisplayPriceSnapshot>();
  // Match slice end coercion, including NaN/Infinity, without an eager prefix copy.
  const end = Math.min(results.length, Math.max(0, Math.floor(limit))) || 0;
  for (let index = 0; index < end; index++) {
    const result = results[index];
    if (Number.isFinite(result.pricePerNight) && Number.isFinite(result.totalPrice) && typeof result.currency === "string") {
      const snapshot = cached?.get(result.id);
      // Empty display currency is a formatting fallback, not an optional reuse constraint.
      const reusable = Boolean(currency) && canReuseHotelDisplayPrices({ snapshot, providerNightly: result.pricePerNight!,
        providerTotal: result.totalPrice!, providerCurrency: result.currency, displayCurrency: currency });
      prices.set(result.id, reusable ? snapshot!
        : createHotelDisplayPrices(result.pricePerNight!, result.totalPrice!, result.currency, currency, rates));
    }
    if (cooperative) yield;
  }
  return prices;
}

/** Existing synchronous callers retain identical formatting and reveal-window behavior. */
export function hotelVisiblePrices(results: readonly HotelResult[], limit: number, currency: string, rates: ExchangeRates) {
  const steps = hotelVisiblePriceSteps(results, limit, currency, rates, false);
  let next = steps.next();
  while (!next.done) next = steps.next();
  return next.value;
}
