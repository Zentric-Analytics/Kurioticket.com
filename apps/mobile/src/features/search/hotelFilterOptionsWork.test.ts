import assert from "node:assert/strict";
import test from "node:test";
import type { HotelResult } from "../../api/travelApi";
import { buildHotelFilterOptions, createHotelFilterOptionsWork, emptyHotelFilters, filterHotels } from "./hotelFilters";

const rate = (index: number): HotelResult => ({
  id: `independent-rate-${index}`, provider: "fixture", name: ["İSTANBUL Hotel", "Quiet Apartment", "Family Resort", "City Inn"][index % 4],
  location: "İstanbul", neighbourhood: index % 2 ? "Old Town" : "İstanbul – Central", roomType: index % 2 ? "Deluxe king room, half board" : "Double room, queen bed, room only",
  cancellationInfo: index % 2 ? "Free cancellation" : "Flexible cancellation", amenities: index % 2 ? ["Free Wi-Fi", "Pool", "Rooftop terrace"] : ["Parking", "Fitness centre", "Air conditioning"],
  classificationStars: (index % 4) + 2, pricePerNight: 100 + index % 4, totalPrice: 400 + index % 4, currency: index % 2 ? "EUR" : "USD",
  ...(index % 4 === 0 ? { catalogueProfile: { propertyType: " Hotel ", room: { name: " Double Room ", bedConfiguration: " Queen bed " }, travellerFeatures: ["Family friendly"], accessibilityFeatures: ["Step-free access"] } } : {}),
} as HotelResult);

test("saturated facet lookup lowers each legacy meal input at most once", t => {
  const original = String.prototype.toLocaleLowerCase;
  let mealLowerings = 0;
  t.mock.method(String.prototype, "toLocaleLowerCase", function (this: string, ...args: Parameters<typeof original>) {
    if (String(this).startsWith("Facet saturation Hotel") && String(this).includes("meal-marker-location")) mealLowerings++;
    return original.apply(this, args);
  });
  const hotels = Array.from({ length: 5000 }, (_, index) => ({ ...rate(index), catalogueProfile: undefined,
    name: `Facet saturation Hotel ${index}`, location: "meal-marker-location",
    amenities: ["Free Wi-Fi", "Pool", "FULL BOARD", "Free cancellation"],
  }));
  const options = buildHotelFilterOptions(hotels, "İstanbul", { USD: 1, EUR: 0.8 });
  assert.equal(mealLowerings, hotels.length, "fixed categories must share one lowering even after cache saturation");
  assert.equal(options.meals.find(option => option.value === "full-board")?.count, hotels.length);
  assert.equal(options.cancellationPolicies.find(option => option.value === "free-cancellation")?.count, hotels.length);
});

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

test("high-cardinality areas cannot consume repeated work reuse for later facets", t => {
  const original = String.prototype.toLocaleLowerCase;
  let lowerCalls = 0;
  t.mock.method(String.prototype, "toLocaleLowerCase", function (this: string, ...args: Parameters<typeof original>) {
    lowerCalls++; return original.apply(this, args);
  });
  const size = 10204;
  const baseline = buildHotelFilterOptions(Array.from({ length: size }, (_, i) => rate(i)), "İstanbul", { USD: 1, EUR: 0.8 });
  for (const padding of ["", " Long district".repeat(100)]) {
    lowerCalls = 0;
    const hotels = Array.from({ length: size }, (_, i) => ({ ...rate(i), neighbourhood: `District ${i}${padding}` }));
    const options = buildHotelFilterOptions(hotels, "İstanbul", { USD: 1, EUR: 0.8 });
    assert.equal(options.areas.length, size);
    for (const group of ["propertyTypes", "roomTypes", "bedTypes", "meals", "cancellationPolicies", "facilities", "travellerFeatures", "accessibility"] as const)
      assert.deepEqual(options[group], baseline[group], group);
    assert.deepEqual(options.starCounts, baseline.starCounts);
    assert.equal(options.price?.maximum, baseline.price?.maximum);
    assert.ok(lowerCalls <= size * 3 + 128, `late repeated facets recomputed after area admission saturated: ${lowerCalls}`);
    t.diagnostic(`padding=${padding.length}, rows=${size}, locale lowerings=${lowerCalls}`);
    assert.deepEqual(filterHotels(hotels, emptyHotelFilters(), options), hotels);
    if (!padding) {
      const work = createHotelFilterOptionsWork(hotels, "İstanbul", { USD: 1, EUR: 0.8 });
      let next = work.step(1000);
      while (!next.done) next = work.step(1000);
      assert.deepEqual({ ...next.value, price: null }, { ...options, price: null });
      assert.equal(next.value.price?.maximum, options.price?.maximum);
      work.dispose();
    }
  }
});

test("repeated-rate facets avoid repeated label cleanup and matching without dropping counts", t => {
  const counts = { replace: 0, includes: 0, join: 0, test: 0 };
  const replace = String.prototype.replace, includes = String.prototype.includes, join = Array.prototype.join;
  t.mock.method(String.prototype, "replace", function (this: string, ...args: Parameters<typeof replace>) {
    counts.replace++; return replace.apply(this, args);
  });
  t.mock.method(String.prototype, "includes", function (this: string, ...args: Parameters<typeof includes>) {
    counts.includes++; return includes.apply(this, args);
  });
  Array.prototype.join = function (this: unknown[], separator?: string) {
    counts.join++; return join.call(this, separator);
  };
  t.after(() => { Array.prototype.join = join; });
  const regexTest = RegExp.prototype.test;
  t.mock.method(RegExp.prototype, "test", function (this: RegExp, value: string) {
    counts.test++; return regexTest.call(this, value);
  });
  const small = buildHotelFilterOptions(Array.from({ length: 8 }, (_, index) => rate(index)), "İstanbul", { USD: 1, EUR: 0.8 });
  const smallWork = { ...counts }; counts.replace = counts.includes = counts.join = counts.test = 0;
  const size = 10204;
  const large = buildHotelFilterOptions(Array.from({ length: size }, (_, index) => rate(index)), "İstanbul", { USD: 1, EUR: 0.8 });
  const largeWork = { ...counts };
  t.diagnostic(JSON.stringify({ smallWork, largeWork }));
  assert.ok(largeWork.replace <= smallWork.replace + 128, "cleanup should follow distinct text within the admission budget");
  assert.ok(largeWork.includes <= smallWork.includes + 128, "term matching should follow distinct text within the admission budget");
  assert.ok(largeWork.test <= smallWork.test + 128, "facility exclusion should follow distinct normalized labels within the admission budget");
  assert.ok(largeWork.join <= size * 2, "assemble each meals/cancellation text at most once per rate");
  for (const group of ["areas", "propertyTypes", "roomTypes", "bedTypes", "meals", "cancellationPolicies", "facilities", "travellerFeatures", "accessibility"] as const) {
    assert.deepEqual(large[group], small[group].map(option => ({ ...option, count: option.count * size / 8 })), group);
  }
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

test("mixed structured and fallback facets preserve first labels and per-rate facility deduplication", () => {
  const structured = { ...rate(0), catalogueProfile: { propertyType: " hOtEl ", room: { name: "Double Room", bedConfiguration: "Queen bed" }, travellerFeatures: [" FAMILY friendly ", "family friendly"], accessibilityFeatures: [], amenities: [] }, amenities: ["Rooftop TERRACE", "rooftop terrace", "Wi-Fi", "Free Wi-Fi"] } as HotelResult;
  const fallback = { ...rate(1), name: "Hotel", catalogueProfile: undefined, amenities: ["ROOFTOP TERRACE", "Wi-Fi"] };
  const options = buildHotelFilterOptions([structured, fallback], "İstanbul", { USD: 1 });
  assert.deepEqual(options.propertyTypes.find(option => option.value === "hotel"), { value: "hotel", label: "hOtEl", count: 2 });
  assert.deepEqual(options.facilities.find(option => option.value === "generic-rooftop terrace"), { value: "generic-rooftop terrace", label: "rooftop terrace", count: 2 });
  assert.equal(options.facilities.find(option => option.value === "wifi")?.count, 2);
  const reversed = buildHotelFilterOptions([fallback, structured], "İstanbul", { USD: 1 });
  assert.equal(reversed.propertyTypes.find(option => option.value === "hotel")?.label, "Hotel");
  assert.equal(reversed.facilities.find(option => option.value === "generic-rooftop terrace")?.label, "ROOFTOP TERRACE");
});


test("high-cardinality facet sorting reuses one collator without changing default ordering", t => {
  const hotels = Array.from({ length: 10204 }, (_, i) => ({ ...rate(i), neighbourhood: `District ${(i * 7919) % 10204}` }));
  const original = String.prototype.localeCompare;
  const expected = hotels.map(h => `${h.neighbourhood}, New York`).sort((a, b) => original.call(a, b));
  let localeCompareCalls = 0, collatorCalls = 0;
  const Collator = Intl.Collator;
  t.mock.method(Intl, "Collator", function (...args: ConstructorParameters<typeof Intl.Collator>) {
    collatorCalls++; return new Collator(...args);
  });
  t.mock.method(String.prototype, "localeCompare", function (this: string, ...args: Parameters<typeof original>) {
    localeCompareCalls++; return original.apply(this, args);
  });
  const options = buildHotelFilterOptions(hotels, "New York", { USD: 1, EUR: 0.8 });
  assert.deepEqual(options.areas.map(option => option.label), expected);
  assert.equal(options.starCounts[0], hotels.length);
  assert.ok(options.areas.every(option => option.count === 1));
  assert.equal(localeCompareCalls, 0, "hot sort must not repeatedly enter String.localeCompare");
  assert.equal(collatorCalls, 1, "one collator belongs to this complete calculation");
});

test("cooperative facet ordering preserves explicit locale and stable collation ties", () => {
  for (const locale of ["en", "sv", "tr", "de", "zh"]) {
    const labels = ["Zebra", "Åland", "ärea", "Isparta", "İzmir", "istanbul", "é", "e\u0301", "中区", "Örebro", "Alpha"];
    const hotels = labels.map((neighbourhood, i) => ({ ...rate(i), neighbourhood }));
    const expected = labels.map(label => `${label}, New York`).sort((a, b) => a.localeCompare(b, locale));
    const work = createHotelFilterOptionsWork(hotels, "New York", { USD: 1, EUR: 0.8 }, locale);
    let result = work.step(128);
    while (!result.done) result = work.step(128);
    assert.deepEqual(result.value.areas.map(option => option.label), expected, locale);
  }
});


test("clients without a usable Collator retain the previous comparison and exact facet output", t => {
  const hotels = Array.from({ length: 31 }, (_, i) => ({ ...rate(i), neighbourhood: `District ${(i * 7) % 31}` }));
  const expected = buildHotelFilterOptions(hotels, "New York", { USD: 1, EUR: 0.8 });
  t.mock.method(Intl, "Collator", function () { throw new Error("unavailable"); });
  const actual = buildHotelFilterOptions(hotels, "New York", { USD: 1, EUR: 0.8 });
  assert.deepEqual({ ...actual, price: null }, { ...expected, price: null });
  assert.equal(actual.price?.maximum, expected.price?.maximum);
  for (const hotel of hotels) assert.equal(actual.price?.valueForResult(hotel), expected.price?.valueForResult(hotel));
});


test("empty facets do not construct locale machinery", t => {
  let constructions = 0;
  const Collator = Intl.Collator;
  t.mock.method(Intl, "Collator", function (...args: ConstructorParameters<typeof Intl.Collator>) {
    constructions++; return new Collator(...args);
  });
  assert.equal(buildHotelFilterOptions([], "New York").areas.length, 0);
  assert.equal(constructions, 0);
});
