import { createHotelIncrementalMerge, validateHotelWorkBudget, type HotelIncrementalWork } from "./hotelIncrementalMerge";
import type { HotelResult } from "../../api/travelApi";
import { convertAmount, type ExchangeRates } from "../currency/displayCurrency";
import { getHotelComparableReviewScore } from "../../../../../src/lib/hotels/hotelRatingSemantics";

export type HotelSortMode = "cheapest" | "bestValue" | "topRated";

export const defaultHotelSort: HotelSortMode = "cheapest";

export const hotelSortOptions: readonly { value: HotelSortMode; label: string; description: string }[] = [
  { value: "cheapest", label: "Cheapest", description: "Lowest comparable total stay price" },
  { value: "bestValue", label: "Best value", description: "Best value score first" },
  { value: "topRated", label: "Top rated", description: "Highest guest review score first" },
];

export function hotelSortLabel(mode: HotelSortMode) {
  return hotelSortOptions.find((option) => option.value === mode)?.label ?? "Cheapest";
}

export function sortHotelsForResults(
  hotels: HotelResult[],
  mode: HotelSortMode = defaultHotelSort,
  rates?: ExchangeRates,
) {
  if (mode === "bestValue" && !hotels.some(hasUsableValueScore)) return hotels.slice();

  return hotels.map((hotel, index) => ({ hotel, index }))
    .sort((first, second) => compareHotelSortEntries(first, second, mode, rates))
    .map(({ hotel }) => hotel);
}

type HotelSortEntry = { hotel: HotelResult; index: number };
function compareHotelSortEntries(first: HotelSortEntry, second: HotelSortEntry, mode: HotelSortMode, rates?: ExchangeRates) {
      if (mode === "cheapest") {
        return compareAvailablePrice(first.hotel, second.hotel, rates) || first.index - second.index;
      }

      if (mode === "topRated") {
        return compareNullableDescending(
          getHotelComparableReviewScore(first.hotel),
          getHotelComparableReviewScore(second.hotel),
        ) || sortableClassification(second.hotel) - sortableClassification(first.hotel)
          || sortablePrice(first.hotel, rates) - sortablePrice(second.hotel, rates)
          || first.index - second.index;
      }

      const firstScore = valueScore(first.hotel);
      const secondScore = valueScore(second.hotel);
      if (firstScore === null && secondScore === null) return first.index - second.index;
      if (firstScore === null) return 1;
      if (secondScore === null) return -1;
      return secondScore - firstScore
        || sortablePrice(first.hotel, rates) - sortablePrice(second.hotel, rates)
        || first.index - second.index;
}

/** Explicit cursor shares the synchronous comparator; no generator resumption in the hot path. */
export function createHotelSortWork(hotels: readonly HotelResult[], mode: HotelSortMode = defaultHotelSort,
  rates?: ExchangeRates): HotelIncrementalWork<HotelResult[]> {
  let rows: readonly HotelResult[] | null = hotels, exchange: ExchangeRates | undefined = rates;
  let entries: HotelSortEntry[] = [], result: HotelResult[] = [];
  let merge: HotelIncrementalWork<HotelSortEntry[]> | null = null;
  let ordered: HotelSortEntry[] | null = null;
  let index = 0, usableValue = false, phase: "collect" | "merge" | "unwrap" = "collect", disposed = false;
  const pending = Object.freeze({ done: false as const });
  let completed: { done: true; value: HotelResult[] } | undefined;
  return {
    step(maximumUnits) {
      validateHotelWorkBudget(maximumUnits);
      if (disposed) throw new Error("Hotel sort work has been disposed.");
      if (completed) return completed;
      for (let unit = 0; unit < maximumUnits; unit++) {
        if (phase === "collect") {
          if (index < rows!.length) {
            const hotel = rows![index]; entries.push({ hotel, index }); index++;
            if (mode === "bestValue" && hasUsableValueScore(hotel)) usableValue = true;
            continue;
          }
          rows = null; index = 0;
          if (mode === "bestValue" && !usableValue) { ordered = entries; phase = "unwrap"; }
          else {
            merge = createHotelIncrementalMerge(entries, (a, b) => compareHotelSortEntries(a, b, mode, exchange));
            phase = "merge";
          }
        }
        if (phase === "merge") {
          const next = merge!.step(1);
          if (!next.done) continue;
          ordered = next.value; merge!.dispose(); merge = null; entries = []; phase = "unwrap";
          continue;
        }
        if (index < ordered!.length) { result.push(ordered![index++].hotel); continue; }
        ordered = null; entries = []; exchange = undefined;
        completed = { done: true, value: result }; return completed;
      }
      return pending;
    },
    dispose() {
      disposed = true; rows = null; exchange = undefined; entries = []; ordered = null; result = []; completed = undefined;
      const owned = merge; merge = null; owned?.dispose();
    },
  };
}

/** Compatibility export; production cooperative presentation uses the cursor directly. */
export function* sortHotelSteps(hotels: readonly HotelResult[], mode: HotelSortMode = defaultHotelSort,
  rates?: ExchangeRates): Generator<void, HotelResult[], void> {
  const work = createHotelSortWork(hotels, mode, rates);
  try { let next = work.step(1); while (!next.done) { yield; next = work.step(1); } return next.value; }
  finally { work.dispose(); }
}

function sortablePrice(hotel: HotelResult, rates?: ExchangeRates) {
  return comparableTotalUsd(hotel, rates) ?? Number.POSITIVE_INFINITY;
}

function comparableTotalUsd(hotel: HotelResult, rates?: ExchangeRates) {
  const currency = hotel.currency?.trim().toUpperCase();
  if (!hasValidPrice(hotel) || !currency) return null;
  const converted = convertAmount(hotel.totalPrice!, currency, "USD", rates ?? {});
  return converted !== null && converted > 0 ? converted : null;
}

function hasValidPrice(hotel: HotelResult) {
  return hotel.inventoryKind !== "discovery" && Boolean(hotel.currency?.trim())
    && Number.isFinite(hotel.pricePerNight) && hotel.pricePerNight > 0
    && Number.isFinite(hotel.totalPrice) && hotel.totalPrice > 0;
}

function compareAvailablePrice(first: HotelResult, second: HotelResult, rates?: ExchangeRates) {
  const firstTotal = comparableTotalUsd(first, rates);
  const secondTotal = comparableTotalUsd(second, rates);
  if (firstTotal === null && secondTotal === null) return 0;
  if (firstTotal === null) return 1;
  if (secondTotal === null) return -1;
  return firstTotal - secondTotal;
}

function compareNullableDescending(first: number | null, second: number | null) {
  if (first === null && second === null) return 0;
  if (first === null) return 1;
  if (second === null) return -1;
  return second - first;
}

function sortableClassification(hotel: HotelResult) {
  return hotel.classificationStars ?? Number.NEGATIVE_INFINITY;
}

function hasUsableValueScore(hotel: HotelResult) {
  return valueScore(hotel) !== null;
}

function valueScore(hotel: HotelResult) {
  return hasValidPrice(hotel) && Number.isFinite(hotel.valueScore) ? hotel.valueScore : null;
}
