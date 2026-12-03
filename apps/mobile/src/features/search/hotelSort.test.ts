import assert from "node:assert/strict";
import test from "node:test";
import type { HotelResult } from "../../api/travelApi";
import { createHotelSortWork, defaultHotelSort, hotelSortLabel, sortHotelsForResults } from "./hotelSort";

const hotel = (id: string, overrides: Partial<HotelResult> = {}): HotelResult => ({
  id, provider: "Provider", name: id, classificationStars: 4, reviewScore: 8, reviewScale: 10,
  reviewCount: 1, neighbourhood: "Centre", location: "Paris", amenities: [], roomType: "Room",
  cancellationInfo: "Flexible", valueScore: 5, travelConfidenceScore: 5, arrivalSuitabilityScore: 5,
  recommendationReasons: [], badges: [], pricePerNight: 50, totalPrice: 200, currency: "USD",
  bookingUrl: "https://example.com", partnerRedirectUrl: "https://example.com", ...overrides,
} as HotelResult);
const ids = (hotels: HotelResult[]) => hotels.map(({ id }) => id);

test("Hotel sorting defaults to Cheapest and uses total stay price", () => {
  assert.equal(defaultHotelSort, "cheapest");
  assert.equal(hotelSortLabel(defaultHotelSort), "Cheapest");
  const input = [hotel("low-night-high-total", { pricePerNight: 20, totalPrice: 300 }), hotel("high-night-low-total", { pricePerNight: 80, totalPrice: 160 })];
  assert.deepEqual(ids(sortHotelsForResults(input)), ["high-night-low-total", "low-night-high-total"]);
});

test("Cheapest normalizes currencies and places unsafe prices last", () => {
  const input = [hotel("eur", { totalPrice: 100, currency: "EUR" }), hotel("usd", { totalPrice: 150 }), hotel("unknown", { currency: "ZZZ" }), hotel("unpriced", { totalPrice: 0 })];
  assert.deepEqual(ids(sortHotelsForResults(input, "cheapest", { USD: 1, EUR: 0.5 })), ["usd", "eur", "unknown", "unpriced"]);
});

test("Cheapest is stable for equal comparable totals and does not mutate input", () => {
  const input = [hotel("first"), hotel("second")];
  assert.deepEqual(ids(sortHotelsForResults(input, "cheapest", { USD: 1 })), ["first", "second"]);
  assert.deepEqual(ids(input), ["first", "second"]);
});

test("Best value ranks valid priced scores, then comparable price, then missing scores", () => {
  const input = [hotel("missing", { valueScore: Number.NaN }), hotel("expensive", { valueScore: 9, totalPrice: 300 }), hotel("cheap", { valueScore: 9, totalPrice: 100 }), hotel("unpriced", { valueScore: 10, totalPrice: 0 })];
  assert.deepEqual(ids(sortHotelsForResults(input, "bestValue", { USD: 1 })), ["cheap", "expensive", "missing", "unpriced"]);
});

test("Best value preserves input order when no usable value scores exist", () => {
  const input = [hotel("first", { valueScore: Number.NaN }), hotel("second", { totalPrice: 0, valueScore: 99 })];
  assert.deepEqual(ids(sortHotelsForResults(input, "bestValue")), ["first", "second"]);
});

test("Top rated uses normalized reviews, classification fallback, price, and never rating", () => {
  const input = [
    hotel("fake-rating", { reviewScore: undefined, reviewScale: undefined, classificationStars: 2, rating: 10, totalPrice: 50 }),
    hotel("five-scale", { reviewScore: 4.5, reviewScale: 5, classificationStars: 1, totalPrice: 300 }),
    hotel("ten-scale", { reviewScore: 9, reviewScale: 10, classificationStars: 1, totalPrice: 100 }),
    hotel("fallback-price-high", { reviewScore: undefined, reviewScale: undefined, classificationStars: 5, totalPrice: 200 }),
    hotel("fallback-price-low", { reviewScore: undefined, reviewScale: undefined, classificationStars: 5, totalPrice: 100 }),
  ];
  assert.deepEqual(ids(sortHotelsForResults(input, "topRated", { USD: 1 })), ["ten-scale", "five-scale", "fallback-price-low", "fallback-price-high", "fake-rating"]);
  assert.deepEqual(ids(input), ["fake-rating", "five-scale", "ten-scale", "fallback-price-high", "fallback-price-low"]);
});


test("direct sort cursor matches every synchronous comparator without changing frozen rates", () => {
  const rows = Object.freeze(Array.from({ length: 257 }, (_, index) => Object.freeze(hotel(`rate-${index}`, {
    totalPrice: index % 11 ? (index % 31) * 10 : 0, pricePerNight: index % 13 ? 20 : Number.NaN,
    currency: index % 3 ? "USD" : "EUR", valueScore: index % 7 ? index % 5 : Number.NaN,
    reviewScore: index % 11, classificationStars: (index % 5 + 1) as 1 | 2 | 3 | 4 | 5,
  }))));
  for (const mode of ["cheapest", "bestValue", "topRated"] as const) {
    const expected = sortHotelsForResults([...rows], mode, { USD: 1, EUR: 0.8 });
    const work = createHotelSortWork(rows, mode, { USD: 1, EUR: 0.8 });
    let next = work.step(7); while (!next.done) next = work.step(7);
    const published = next.value; work.dispose();
    assert.deepEqual(published, expected); published.forEach((value, index) => assert.equal(value, expected[index]));
    assert.throws(() => work.step(1), /disposed/);
  }
});
test("no-score direct best-value uses linear copy and cancellation discards unfinished state", () => {
  const rows = Array.from({ length: 1000 }, (_, index) => hotel(`rate-${index}`, { valueScore: Number.NaN }));
  const work = createHotelSortWork(rows, "bestValue"); let next = work.step(1), units = 1;
  while (!next.done) { next = work.step(1); units++; }
  assert.ok(units <= rows.length * 2 + 1, "no unnecessary merge without usable value score");
  const result = next.value; work.dispose(); assert.deepEqual(result, rows); assert.notEqual(result, rows);
  const cancelled = createHotelSortWork(rows, "cheapest"); cancelled.step(10); cancelled.dispose(); cancelled.dispose();
  assert.throws(() => cancelled.step(1), /disposed/);
});
