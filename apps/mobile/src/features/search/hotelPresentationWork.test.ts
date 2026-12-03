import assert from "node:assert/strict";
import test from "node:test";
import type { ExchangeRates } from "../currency/displayCurrency";
import type { HotelResult } from "../../api/travelApi";
import { createHotelPresentationWork, createHotelPriceProjectionWork, type HotelPresentationInput } from "./hotelPresentationWork";
import { createHotelPriceEvaluator, emptyHotelFilters, filterHotels } from "./hotelFilters";
import { sortHotelsForResults, type HotelSortMode } from "./hotelSort";
import { getLowestPricedHotelId } from "../../../../../src/lib/hotels/hotelResultAvailability";
import { hotelVisiblePrices } from "./hotelVisiblePrices";

const fixture = (size: number): HotelResult[] => Array.from({ length: size }, (_, i) => ({
  id: `hotel-${Math.floor(i / 3)}-variant-${i % 3}`, provider: "fixture", name: `Hotel ${i % 7}`,
  neighbourhood: `Area ${i}`, location: "Synthetic", amenities: ["Pool", "Free Wi-Fi", "Breakfast"],
  roomType: i % 2 ? "Double Room" : "Single Room", cancellationInfo: "Free cancellation",
  classificationStars: (i % 5) + 1, reviewScore: i % 11, reviewScale: 10,
  valueScore: i % 9 === 0 ? Number.NaN : i % 4,
  pricePerNight: i % 13 === 0 ? Number.NaN : i % 80,
  totalPrice: i % 17 === 0 ? 0 : (i % 80) * 3, currency: ["USD", "EUR", "ZZZ"][i % 3],
} as HotelResult));
function complete(input: HotelPresentationInput, budget: number) {
  const work = createHotelPresentationWork(input);
  let next = work.step(budget), steps = 1;
  while (!next.done) { next = work.step(budget); assert.ok(++steps < 2_000_000); }
  assert.equal(work.step(budget).done, true);
  const value = next.value; work.dispose(); assert.throws(() => work.step(budget), /disposed/);
  return value;
}
function parity(input: HotelPresentationInput, budget: number) {
  const filtered = filterHotels(input.hotels, input.filters, { price: { valueForResult: createHotelPriceEvaluator(input.rates) } });
  const sorted = sortHotelsForResults(filtered, input.sort, input.rates);
  const actual = complete(input, budget);
  assert.equal(actual.cheapestHotelId, getLowestPricedHotelId(filtered, input.rates));
  assert.deepEqual(actual.filtered, filtered); assert.deepEqual(actual.sorted, sorted);
  for (let i = 0; i < sorted.length; i++) assert.equal(actual.sorted[i], sorted[i]);
  assert.deepEqual(actual.prices, hotelVisiblePrices(sorted, input.visibleLimit, input.currency, input.rates));
  return actual;
}

test("sort modes, combined filters, current FX and reveal coercions have exact parity", () => {
  const hotels = fixture(211);
  const selections = [emptyHotelFilters(), { ...emptyHotelFilters(), facilities: ["pool"] },
    { ...emptyHotelFilters(), minimumPrice: 100, maximumPrice: 400, starRatings: [3 as const, 5 as const] },
    { ...emptyHotelFilters(), propertyNameQuery: "Hotel 2", roomTypes: ["double-room"] },
    { ...emptyHotelFilters(), areas: ["area 17"], cancellationPolicies: ["free-cancellation"] }];
  const rateSets: ExchangeRates[] = [{ USD: 1, EUR: 0.8 }, { USD: 1 }];
  for (const sort of ["cheapest", "bestValue", "topRated"] as HotelSortMode[])
    for (const filters of selections) for (const rates of rateSets)
      for (const visibleLimit of [0, 7.8, Number.NaN, Number.POSITIVE_INFINITY])
        parity({ hotels, filters, sort, rates, currency: "EUR", visibleLimit }, 7);
});

test("10204 high-cardinality rates retain complete inventory, variants and original references", () => {
  const hotels = fixture(10204); Object.freeze(hotels);
  for (const sort of ["cheapest", "bestValue", "topRated"] as HotelSortMode[]) {
    const actual = parity({ hotels, filters: emptyHotelFilters(), sort, rates: { USD: 1, EUR: 0.8 }, currency: "USD", visibleLimit: 31 }, 113);
    assert.equal(actual.sorted.length, 10204);
  }
});

test("no-score best-value preserves order; duplicate IDs use the existing last-visible-price rule", () => {
  const hotels = fixture(24).map((value, i) => ({ ...value, id: i < 2 ? "same-id" : value.id, valueScore: Number.NaN }));
  const actual = parity({ hotels, filters: emptyHotelFilters(), sort: "bestValue", rates: {}, currency: "USD", visibleLimit: 24 }, 1);
  assert.deepEqual(actual.sorted, hotels); assert.notEqual(actual.sorted, hotels);
});

test("work is lazy, avoids native full sort/filter/slice and disposal stops stale work", () => {
  const input = { hotels: fixture(10204), filters: emptyHotelFilters(), sort: "cheapest" as const, rates: {}, currency: "USD", visibleLimit: 20 };
  const work = createHotelPresentationWork(input);
  const sort = Array.prototype.sort, filter = Array.prototype.filter, slice = Array.prototype.slice;
  try {
    Array.prototype.sort = () => { throw Error("native sort"); };
    Array.prototype.filter = () => { throw Error("native filter"); };
    Array.prototype.slice = () => { throw Error("eager copy"); };
    if (work.step(1).done) throw Error("eager work");
    work.dispose();
  } finally { Array.prototype.sort = sort; Array.prototype.filter = filter; Array.prototype.slice = slice; }
  assert.throws(() => work.step(1), /disposed/);
  const small = createHotelPresentationWork({ ...input, hotels: fixture(12) });
  try {
    Array.prototype.sort = () => { throw Error("native sort"); };
    Array.prototype.filter = () => { throw Error("native filter"); };
    Array.prototype.slice = () => { throw Error("eager copy"); };
    let next = small.step(1); while (!next.done) next = small.step(1);
    assert.equal(next.value.sorted.length, 12);
  } finally { Array.prototype.sort = sort; Array.prototype.filter = filter; Array.prototype.slice = slice; small.dispose(); }
});

test("invalid budgets consume no work and disposal is idempotent", () => {
  const input = { hotels: fixture(3), filters: emptyHotelFilters(), sort: "cheapest" as const, rates: {}, currency: "USD", visibleLimit: 1 };
  const work = createHotelPresentationWork(input);
  for (const budget of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) assert.throws(() => work.step(budget), RangeError);
  assert.equal(work.step(1).done, false); work.dispose(); work.dispose(); assert.throws(() => work.step(1), /disposed/);
  assert.equal(complete({ ...input, hotels: [] }, 1).sorted.length, 0);
});


test("validated-owner price projection reuses prepared arrays across reveal and currency changes", () => {
  const input: HotelPresentationInput = { hotels: fixture(211), filters: emptyHotelFilters(), sort: "topRated", rates: { USD: 1, EUR: 0.8 }, currency: "USD", visibleLimit: 24 };
  const prepared = complete(input, 7);
  for (const projection of [{ currency: "USD", visibleLimit: 48 }, { currency: "EUR", visibleLimit: 48 }]) {
    const work = createHotelPriceProjectionWork({ ...projection, rates: input.rates }, prepared);
    let next = work.step(1), units = 1;
    while (!next.done) { next = work.step(1); units++; }
    const full = complete({ ...input, ...projection }, 7);
    assert.equal(next.value.filtered, prepared.filtered);
    assert.equal(next.value.sorted, prepared.sorted);
    assert.equal(next.value.cheapestHotelId, prepared.cheapestHotelId);
    assert.notEqual(next.value.prices, prepared.prices);
    assert.deepEqual(next.value.prices, full.prices);
    assert.ok(units <= projection.visibleLimit + 1, "no filter/sort/full inventory pass");
    work.dispose(); assert.throws(() => work.step(1), /disposed/);
  }
  const interrupted = createHotelPriceProjectionWork({ rates: input.rates, currency: "EUR", visibleLimit: 48 }, prepared);
  assert.equal(interrupted.step(1).done, false); interrupted.dispose(); interrupted.dispose();
  assert.throws(() => interrupted.step(1), /disposed/);
  assert.equal(prepared.prices.size <= 24, true);
});


test("reveal projection reuses only validated visible snapshots without repeated formatting", t => {
  const hotels = fixture(60).map<HotelResult>(value => ({ ...value, inventoryKind: "bookable",
    pricePerNight: 10, totalPrice: 30, currency: "USD",
    bookingUrl: "https://example.invalid/book", partnerRedirectUrl: "https://example.invalid/redirect" }));
  const input: HotelPresentationInput = { hotels, filters: emptyHotelFilters(), sort: "bestValue", rates: { USD: 1, EUR: 0.8 }, currency: "USD", visibleLimit: 24 };
  const prepared = complete(input, 11);
  const original = Intl.NumberFormat;
  let formats = 0;
  t.mock.method(Intl, "NumberFormat", function (...args: ConstructorParameters<typeof original>) {
    formats++; return new original(...args);
  });
  const project = (visibleLimit: number, currency = "USD") => {
    const work = createHotelPriceProjectionWork({ visibleLimit, currency, rates: input.rates }, prepared);
    let next = work.step(1); while (!next.done) next = work.step(1);
    work.dispose(); return next.value;
  };
  const same = project(24); assert.equal(formats, 0);
  for (const [id, snapshot] of same.prices) assert.equal(snapshot, prepared.prices.get(id));
  const grown = project(48), growthFormats = formats;
  assert.ok(growthFormats > 0);
  t.mock.restoreAll();
  assert.deepEqual(grown.prices, complete({ ...input, visibleLimit: 48 }, 11).prices);
  for (const [id, snapshot] of prepared.prices) assert.equal(grown.prices.get(id), snapshot);
  assert.deepEqual(project(7).prices, complete({ ...input, visibleLimit: 7 }, 11).prices);
  assert.deepEqual(project(48, "EUR").prices, complete({ ...input, currency: "EUR", visibleLimit: 48 }, 11).prices);
});

test("projection preserves duplicate IDs, invalid rows and missing FX fallback on shrink/growth/currency changes", () => {
  const hotels = fixture(60).map((value, i) => ({ ...value, id: i < 3 ? "duplicate" : value.id }));
  const input: HotelPresentationInput = { hotels, filters: emptyHotelFilters(), sort: "bestValue", rates: { USD: 1 }, currency: "EUR", visibleLimit: 24 };
  const prepared = complete(input, 3);
  for (const visibleLimit of [1, 24, 48, 0]) for (const currency of ["USD", "EUR", "ZZZ", ""]) {
    const work = createHotelPriceProjectionWork({ visibleLimit, currency, rates: input.rates }, prepared);
    let next = work.step(3); while (!next.done) next = work.step(3);
    assert.deepEqual(next.value.prices, complete({ ...input, visibleLimit, currency }, 3).prices);
    assert.equal(next.value.sorted, prepared.sorted); work.dispose();
  }
});
