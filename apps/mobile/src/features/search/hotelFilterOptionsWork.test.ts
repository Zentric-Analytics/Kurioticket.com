import assert from "node:assert/strict";
import test from "node:test";
import type { HotelResult } from "../../api/travelApi";
import { buildHotelFilterOptions, emptyHotelFilters, filterHotels } from "./hotelFilters";

const rate = (index: number): HotelResult => ({
  id: `independent-rate-${index}`, provider: "fixture", name: ["İSTANBUL Hotel", "Quiet Apartment", "Family Resort", "City Inn"][index % 4],
  location: "İstanbul", neighbourhood: index % 2 ? "Old Town" : "İstanbul – Central", roomType: index % 2 ? "Deluxe king room, half board" : "Double room, queen bed, room only",
  cancellationInfo: index % 2 ? "Free cancellation" : "Flexible cancellation", amenities: index % 2 ? ["Free Wi-Fi", "Pool", "Rooftop terrace"] : ["Parking", "Fitness centre", "Air conditioning"],
  classificationStars: (index % 4) + 2, pricePerNight: 100 + index % 4, totalPrice: 400 + index % 4, currency: index % 2 ? "EUR" : "USD",
  ...(index % 4 === 0 ? { catalogueProfile: { propertyType: " Hotel ", room: { name: " Double Room ", bedConfiguration: " Queen bed " }, travellerFeatures: ["Family friendly"], accessibilityFeatures: ["Step-free access"] } } : {}),
} as HotelResult);

test("option normalization work scales with distinct text rather than repeated rate rows", t => {
  const original = String.prototype.toLocaleLowerCase;
  let lowerCalls = 0;
  t.mock.method(String.prototype, "toLocaleLowerCase", function (this: string, ...args: Parameters<typeof original>) {
    lowerCalls++; return original.apply(this, args);
  });
  const small = Array.from({ length: 8 }, (_, i) => rate(i));
  const large = Array.from({ length: 10204 }, (_, i) => rate(i));
  const rates = { USD: 1, EUR: 0.8 };
  const smallOptions = buildHotelFilterOptions(small, "İstanbul", rates);
  const smallCalls = lowerCalls; lowerCalls = 0;
  const largeOptions = buildHotelFilterOptions(large, "İstanbul", rates);
  const largeCalls = lowerCalls;
  t.diagnostic(`locale lowerings: ${smallCalls} for8 rows; ${largeCalls} for10204 rows`);
  assert.ok(largeCalls <= smallCalls + 16, `repeated text lowerings: ${smallCalls} for8 versus ${largeCalls} for10204`);
  const scale = large.length / small.length;
  for (const group of ["areas", "propertyTypes", "roomTypes", "bedTypes", "meals", "cancellationPolicies", "facilities", "travellerFeatures", "accessibility"] as const) {
    assert.deepEqual(largeOptions[group], smallOptions[group].map(option => ({ ...option, count: option.count * scale })), group);
  }
  for (const key of [0, 1, 2, 3, 4, 5] as const) assert.equal(largeOptions.starCounts[key], smallOptions.starCounts[key] * scale);
  assert.equal(largeOptions.price?.maximum, smallOptions.price?.maximum);
  assert.equal(largeOptions.price?.valueForResult(large[3]), smallOptions.price?.valueForResult(small[3]));
  assert.deepEqual(filterHotels(large, emptyHotelFilters(), largeOptions), large);
  for (const option of largeOptions.facilities) {
    assert.equal(filterHotels(large, { ...emptyHotelFilters(), facilities: [option.value] }, largeOptions).length, option.count);
  }
});

test("independent calls reflect changed destination, rates and mutated source text", () => {
  const hotels = [rate(0), rate(1)];
  const first = buildHotelFilterOptions(hotels, "İstanbul", { USD: 1, EUR: 0.8 });
  const before = first.price?.valueForResult(hotels[1]);
  hotels[1] = { ...hotels[1], neighbourhood: "New district", amenities: ["Spa"], roomType: "Single room" };
  const second = buildHotelFilterOptions(hotels, "Paris", { USD: 1, EUR: 0.5 });
  assert.notEqual(second.price?.valueForResult(hotels[1]), before);
  assert.ok(second.areas.some(option => option.label === "New district, Paris"));
  assert.equal(first.areas.some(option => option.label === "New district, Paris"), false);
  assert.ok(second.facilities.some(option => option.value === "spa"));
  assert.ok(second.roomTypes.some(option => option.value === "provider-room:single room"));
});

test("high-cardinality inputs retain late options and exact filtering beyond lookup admission", () => {
  const hotels = Array.from({ length: 4098 }, (_, index) => ({
    ...rate(index), name: `Distinct Hotel ${index}`, neighbourhood: `District ${index} – İstanbul`,
    roomType: `İ ${index} — Independent Room`, catalogueProfile: undefined,
    amenities: ["Free Wi-Fi", "Wi-Fi", `Terrace ${index} – İstanbul`],
  }));
  const options = buildHotelFilterOptions(hotels, "İstanbul", { USD: 1, EUR: 0.8 });
  assert.equal(options.roomTypes.length, hotels.length);
  assert.equal(options.areas.length, hotels.length);
  assert.equal(options.facilities.find(option => option.value === "wifi")?.count, hotels.length);
  for (const index of [0, 2047, 4095, 4097]) {
    const label = hotels[index].roomType.trim().replace(/\s+/g, " ");
    const value = `provider-room:${label.trim().replace(/[‐‑‒–—]/g, "-").replace(/\s+/g, " ").toLocaleLowerCase()}`;
    const option = options.roomTypes.find(item => item.value === value);
    assert.equal(option?.label, label); assert.equal(option?.count, 1);
    assert.deepEqual(filterHotels(hotels, { ...emptyHotelFilters(), roomTypes: [value] }, options).map(item => item.id), [hotels[index].id]);
  }
});
