import type { HotelResult } from "../../api/travelApi";
import { convertAmount, type ExchangeRates } from "../currency/displayCurrency";
import { createHotelFilterTextLookup, type HotelFilterTextLookup } from "./hotelFilterTextLookup";
import { createHotelOptionWorkCache, type HotelOptionWorkCache } from "./hotelOptionWorkCache";

export type HotelStarRating = 1 | 2 | 3 | 4 | 5;
export type HotelFilterGroup = "areas" | "propertyTypes" | "roomTypes" | "bedTypes" | "meals" | "cancellationPolicies" | "facilities" | "travellerFeatures" | "accessibility";
export type HotelFilters = Record<HotelFilterGroup, string[]> & {
  propertyNameQuery: string;
  minimumPrice: number | null;
  maximumPrice: number | null;
  starRatings: HotelStarRating[];
};
export type HotelFilterOption = { value: string; label: string; count: number };
export type HotelPriceContext = { currency: "USD"; minimum: number; maximum: number; valueForResult: (hotel: HotelResult) => number | null };
export type HotelFilterOptions = Record<HotelFilterGroup, HotelFilterOption[]> & { starCounts: Record<0 | HotelStarRating, number>; price: HotelPriceContext | null };
export type HotelFilterEvaluation = { price: Pick<HotelPriceContext, "valueForResult"> | null };

const groups: HotelFilterGroup[] = ["areas", "propertyTypes", "roomTypes", "bedTypes", "meals", "cancellationPolicies", "facilities", "travellerFeatures", "accessibility"];
export const emptyHotelFilters = (): HotelFilters => ({ propertyNameQuery: "", minimumPrice: null, maximumPrice: null, starRatings: [], areas: [], propertyTypes: [], roomTypes: [], bedTypes: [], meals: [], cancellationPolicies: [], facilities: [], travellerFeatures: [], accessibility: [] });

const termGroups = {
  propertyTypes: [["hotel", "Hotel", ["hotel"]], ["apartment", "Apartment", ["apartment", "apartments", "aparthotel"]], ["resort", "Resort", ["resort"]], ["suite", "Suite", ["suite", "suites"]], ["inn", "Inn", ["inn"]], ["hostel", "Hostel", ["hostel"]], ["villa", "Villa", ["villa"]]],
  roomTypes: [["single-room", "Single Room", ["single room", "single standard", "single"]], ["double-room", "Double Room", ["double room", "double standard", "double"]], ["twin-room", "Twin Room", ["twin room", "twin standard", "twin"]], ["family-room", "Family Room", ["family room", "family standard", "family"]], ["suite", "Suites", ["suite"]], ["standard-room", "Standard Room", ["standard room"]], ["deluxe-room", "Deluxe Room", ["deluxe room"]], ["studio", "Studio", ["studio"]]],
  bedTypes: [["twin-beds", "Twin Beds", ["twin bed", "twin beds", "2 twin", "two twin"]], ["double-bed", "Double Bed", ["double bed", "double beds"]], ["queen-bed", "Queen Bed", ["queen bed", "queen beds", "queen room"]], ["king-bed", "King Bed", ["king bed", "king beds", "king room"]]],
  meals: [["room-only", "Room only", ["room only", "accommodation only"]], ["half-board", "Half board", ["half board"]], ["full-board", "Full board", ["full board"]], ["all-inclusive", "All inclusive", ["all inclusive", "all-inclusive"]]],
  cancellationPolicies: [["free-cancellation", "Free cancellation", ["free cancellation"]], ["flexible-cancellation", "Flexible cancellation", ["flexible cancellation", "flexible cancellation window"]], ["policy-available", "Cancellation policy available", ["cancellation policy available", "policy shown", "cancellation details", "cancellation rules", "rate comments"]]],
} as const;

const normalize = (value: string) => value.trim().replace(/[‐‑‒–—]/g, "-").replace(/\s+/g, " ").toLocaleLowerCase();
const includesTerms = (text: string, terms: readonly string[]) => terms.some(term => text.toLocaleLowerCase().includes(term));
const ordinaryText: HotelFilterTextLookup = { lower: value => value.toLocaleLowerCase(), normalize, includesTerms };
const cleanOptionLabel = (raw: string, work?: HotelOptionWorkCache): string => work
  ? work.string("label", raw, () => raw.trim().replace(/\s+/g, " "))
  : raw.trim().replace(/\s+/g, " ");
const cleanFacilityLabel = (raw: string, work?: HotelOptionWorkCache): string => work
  ? work.string("facility-label", raw, () => raw.trim().replace(/[‐‑‒–—]/g, "-").replace(/\s+/g, " "))
  : raw.trim().replace(/[‐‑‒–—]/g, "-").replace(/\s+/g, " ");
// Groups are module-private constants. Masks cache exact matching only; every
// rate still increments its matching facets, including repeated provider rates.
const matchingOptionMask = (group: keyof typeof termGroups, value: string, text: HotelFilterTextLookup, work: HotelOptionWorkCache) =>
  work.mask(group, value, () => {
    // Bounded memo admission can saturate within a high-cardinality facet.
    // Lower this exact input once even then; normalization changes matching.
    const lowered = text.lower(value);
    let mask = 0;
    termGroups[group].forEach(([, , terms], index) => { if (terms.some(term => lowered.includes(term))) mask |= 1 << index; });
    return mask;
  });
const searchable = (hotel: HotelResult) => [hotel.name, hotel.location, hotel.roomType, hotel.cancellationInfo, ...hotel.amenities].join(" ");
const legacyText = (hotel: HotelResult, group: keyof typeof termGroups) => group === "propertyTypes" ? `${hotel.name} ${hotel.roomType}` : group === "roomTypes" || group === "bedTypes" ? hotel.roomType : group === "cancellationPolicies" ? `${hotel.cancellationInfo} ${hotel.amenities.join(" ")}` : searchable(hotel);
const structuredText = (hotel: HotelResult, group: "propertyTypes" | "roomTypes" | "bedTypes") => group === "propertyTypes" ? hotel.catalogueProfile?.propertyType : group === "roomTypes" ? hotel.catalogueProfile?.room.name : hotel.catalogueProfile?.room.bedConfiguration;

const facilityLabels: Record<string, string> = {wifi:"Free Wi-Fi",breakfast:"Breakfast",pool:"Pool",spa:"Spa",airportShuttle:"Airport shuttle",parking:"Parking",petFriendly:"Pet friendly",evCharging:"EV charging",fitness:"Fitness center",workspace:"Workspace",quietRooms:"Quiet rooms",frontDesk:"24-hour front desk",lateCheckIn:"Late check-in",kitchenette:"Kitchenette",bikeStorage:"Bike storage",courtyard:"Courtyard",lounge:"Lounge",restaurant:"Restaurant",bar:"Bar",airConditioning:"Air conditioning"};
const facilityAliasValues: Record<string, string> = {
  "free wi-fi":"wifi","free wifi":"wifi","wi-fi":"wifi",wifi:"wifi","wireless internet":"wifi",
  "breakfast included":"breakfast","breakfast available":"breakfast","complimentary breakfast":"breakfast",breakfast:"breakfast",
  pool:"pool","swimming pool":"pool","indoor pool":"pool","outdoor pool":"pool",
  spa:"spa",wellness:"spa","wellness centre":"spa","wellness center":"spa",
  "airport shuttle":"airportShuttle","airport transfer":"airportShuttle","shuttle to airport":"airportShuttle",
  parking:"parking","free parking":"parking","onsite parking":"parking","on-site parking":"parking",
  "pet friendly":"petFriendly","pet-friendly":"petFriendly","pets allowed":"petFriendly",
  "ev charging":"evCharging","ev charger":"evCharging","electric vehicle charging":"evCharging","electric car charging":"evCharging",
  "fitness room":"fitness","fitness centre":"fitness","fitness center":"fitness",fitness:"fitness",gym:"fitness",
  workspace:"workspace","work desk":"workspace",desk:"workspace","coworking space":"workspace",
  "quiet rooms":"quietRooms","quiet room":"quietRooms",
  "24-hour front desk":"frontDesk","24-hour desk":"frontDesk","front desk":"frontDesk","concierge desk":"frontDesk",concierge:"frontDesk",reception:"frontDesk",
  "late check-in":"lateCheckIn","late checkin":"lateCheckIn",
  kitchenette:"kitchenette",kitchen:"kitchenette","in-room kitchen":"kitchenette",
  "bike storage":"bikeStorage","bicycle storage":"bikeStorage",
  courtyard:"courtyard","garden courtyard":"courtyard",garden:"courtyard",
  lounge:"lounge","river-view lounge":"lounge","riverside lounge":"lounge","waterfront lounge":"lounge",
  restaurant:"restaurant","onsite restaurant":"restaurant","on-site restaurant":"restaurant",dining:"restaurant",
  bar:"bar","air conditioning":"airConditioning","air-conditioned":"airConditioning","climate control":"airConditioning",
};
const excludedFacility = (v:string) => /\b(cancellation|cancel|policy|refund|refundable|prepayment|payment|pay at property|pay later)\b/.test(v) || /\b(verified partner inventory|provider placeholder|inventory placeholder)\b/.test(v) || /^(room only|accommodation only|half board|full board|all-inclusive|all inclusive)$/.test(v) || /^(airport corridor|airport area|city centre|city center|business district|museum district|old town|waterfront|riverside quarter|central|transit-friendly area|central or transit-friendly area)$/.test(v);
const excludedOptionFacility = (value: string, work?: HotelOptionWorkCache) => work
  ? work.mask("facility-exclusion", value, () => Number(excludedFacility(value))) !== 0
  : excludedFacility(value);
function hasSelectedFacility(hotel: HotelResult, selected: readonly string[], text: HotelFilterTextLookup = ordinaryText, work?: HotelOptionWorkCache) {
  // Filtering consumes keys only. The display-label cleanup is already part of
  // normalize; building every label/map entry cannot affect key presence.
  for (const raw of hotel.amenities) {
    const normalized = text.normalize(raw);
    if (normalized && !excludedOptionFacility(normalized, work)
      && selected.includes(facilityAliasValues[normalized] ?? `generic-${normalized}`)) return true;
  }
  return false;
}
const optionSort=(a:HotelFilterOption,b:HotelFilterOption)=>b.count-a.count||a.label.localeCompare(b.label);
const facilityPriority=["petFriendly","parking","evCharging","pool","spa","fitness"];
const facilitySort=(a:HotelFilterOption,b:HotelFilterOption)=>{const ai=facilityPriority.indexOf(a.value),bi=facilityPriority.indexOf(b.value);if(ai>=0||bi>=0){if(ai<0)return 1;if(bi<0)return -1;return ai-bi;}return optionSort(a,b);};
// Provider rates can carry a room name without a static catalogue profile.
const providerRoomName = (hotel: HotelResult, work?: HotelOptionWorkCache) => {
  if (structuredText(hotel, "roomTypes")?.trim()) return "";
  const raw = hotel.roomType ?? "";
  const compute = () => { const label = cleanOptionLabel(raw, work); return /^(room|not supplied|room not supplied|not available)$/i.test(label) ? "" : label; };
  return work ? work.string("provider-room", raw, compute) : compute();
};
const roomOrBedText = (hotel: HotelResult, group: "roomTypes" | "bedTypes") =>
  structuredText(hotel, group)?.trim() || (group === "bedTypes" ? hotel.roomType : "") || "";
/** Filtering needs current FX evaluation even while facet bounds are pending. */
export function createHotelPriceEvaluator(rates: ExchangeRates) {
  return (hotel: HotelResult) => Number.isFinite(hotel.totalPrice) && hotel.totalPrice! > 0 && typeof hotel.currency === "string"
    ? convertAmount(hotel.totalPrice!, hotel.currency, "USD", rates) : null;
}

export function resolveHotelPriceContext(hotels: readonly HotelResult[], rates: ExchangeRates): HotelPriceContext | null {
  const valueForResult = createHotelPriceEvaluator(rates);
  let maximum: number | null = null;
  for (const hotel of hotels) {
    const value = valueForResult(hotel);
    if (value !== null && Number.isFinite(value)) maximum = maximum === null ? value : Math.max(maximum, value);
  }
  return maximum === null ? null : { currency: "USD", minimum: 0, maximum: Math.max(300, Math.ceil(maximum / 100) * 100), valueForResult };
}

type OptionMap = Map<string, HotelFilterOption>;
const incrementOption = (found: OptionMap, value: string, label: string) => {
  const prior = found.get(value);
  if (prior) prior.count++;
  else found.set(value, { value, label, count: 1 });
};

/** Stable bottom-up merge sort. Materialization and each comparison/copy can yield. */
function* sortedOptions(found: Iterable<HotelFilterOption>, compare: typeof optionSort, cooperative: boolean,
  include: (option: HotelFilterOption) => boolean = () => true): Generator<void, HotelFilterOption[], void> {
  if (!cooperative) return [...found].filter(include).sort(compare);
  let source: HotelFilterOption[] = [];
  for (const option of found) { if (include(option)) source.push(option); yield; }
  let target: HotelFilterOption[] = [];
  for (let width = 1; width < source.length; width *= 2) {
    for (let start = 0; start < source.length; start += width * 2) {
      const middle = Math.min(start + width, source.length), end = Math.min(start + width * 2, source.length);
      let left = start, right = middle, out = start;
      while (left < middle || right < end) {
        // <= preserves original insertion order for equal comparator results.
        target[out++] = right >= end || (left < middle && compare(source[left], source[right]) <= 0)
          ? source[left++] : source[right++];
        yield;
      }
    }
    const swap = source; source = target; target = swap;
  }
  return source;
}

/** One engine for synchronous compatibility and cooperative consumers. No partial options escape. */
function* hotelFilterOptionsSteps(hotels: readonly HotelResult[], destination: string, rates: ExchangeRates,
  locale?: string, cooperative = true): Generator<void, HotelFilterOptions, void> {
  const work = createHotelOptionWorkCache();
  const baseText = createHotelFilterTextLookup(locale, cooperative);
  const text: HotelFilterTextLookup = { lower: baseText.lower, normalize: value => work.string("normalized", value, () => baseText.normalize(value)), includesTerms: baseText.includesTerms };
  // Each facet consumes the same bounded scratch maps. High-cardinality areas
  // must not prevent later facets from reusing their repeated text/masks.
  // Clearing changes memoization only; no accumulated options are discarded.
  const nextFacet = () => { work.clear(); baseText.clear(); };
  // One locale owner per calculation, including cooperative timer turns. Avoid
  // entering String.localeCompare for every tie in high-cardinality facets.
  // Keep the existing comparison if a supported client has no usable Collator.
  let compareLabels: ((a: string, b: string) => number) | undefined;
  const compare: typeof optionSort = (a, b) => {
    const countOrder = b.count - a.count;
    if (countOrder) return countOrder;
    if (!compareLabels) {
      try { compareLabels = new Intl.Collator(locale || undefined).compare; }
      catch { compareLabels = locale ? (left, right) => left.localeCompare(right, locale) : (left, right) => left.localeCompare(right); }
    }
    return compareLabels(a.label, b.label);
  };
  const compareFacility: typeof facilitySort = (a, b) => {
    const ai = facilityPriority.indexOf(a.value), bi = facilityPriority.indexOf(b.value);
    if (ai >= 0 || bi >= 0) { if (ai < 0) return 1; if (bi < 0) return -1; return ai - bi; }
    return compare(a, b);
  };
  const starCounts: HotelFilterOptions["starCounts"] = { 0: hotels.length, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  for (const hotel of hotels) {
    if (Number.isInteger(hotel.classificationStars) && hotel.classificationStars! >= 1 && hotel.classificationStars! <= 5)
      starCounts[hotel.classificationStars as HotelStarRating]++;
    if (cooperative) yield;
  }
  const primaryCity = text.normalize(destination.split(",")[0] || ""), areasMap: OptionMap = new Map();
  for (const hotel of hotels) {
    if (hotel.neighbourhood) {
      const clean = cleanOptionLabel(hotel.neighbourhood, work), value = text.normalize(clean);
      if (value) {
        const prior = areasMap.get(value);
        if (prior) prior.count++;
        else {
          let includesCity = false;
          for (const segment of clean.split(",")) { if (text.normalize(segment) === primaryCity) includesCity = true; if (cooperative) yield; }
          areasMap.set(value, { value, label: primaryCity && includesCity ? clean : `${clean}, ${cleanOptionLabel(destination, work)}`, count: 1 });
        }
      }
    }
    if (cooperative) yield;
  }
  nextFacet();
  const facilityMap: OptionMap = new Map();
  for (const hotel of hotels) {
    // Last label within a rate, first label across rates; aliases count once/rate.
    const perRate = new Map<string, string>();
    for (const raw of hotel.amenities) {
      const label = cleanFacilityLabel(raw, work), normalized = text.normalize(label);
      if (normalized && !excludedOptionFacility(normalized, work)) {
        const alias = facilityAliasValues[normalized];
        perRate.set(alias ?? `generic-${normalized}`, alias ? facilityLabels[alias] : label);
      }
      if (cooperative) yield;
    }
    for (const [value, label] of perRate) { incrementOption(facilityMap, value, label); if (cooperative) yield; }
    if (cooperative) yield;
  }
  const valueForResult = createHotelPriceEvaluator(rates);
  let priceMaximum: number | null = null;
  for (const hotel of hotels) {
    const value = valueForResult(hotel);
    if (value !== null && Number.isFinite(value)) priceMaximum = priceMaximum === null ? value : Math.max(priceMaximum, value);
    if (cooperative) yield;
  }
  const price: HotelPriceContext | null = priceMaximum === null ? null
    : { currency: "USD", minimum: 0, maximum: Math.max(300, Math.ceil(priceMaximum / 100) * 100), valueForResult };
  const areas = yield* sortedOptions(areasMap.values(), compare, cooperative);
  nextFacet();
  const properties: OptionMap = new Map();
  for (const hotel of hotels) {
    const raw = structuredText(hotel, "propertyTypes");
    if (raw?.trim()) {
      const label = cleanOptionLabel(raw, work); incrementOption(properties, text.normalize(label), label);
    } else {
      const mask = matchingOptionMask("propertyTypes", legacyText(hotel, "propertyTypes"), text, work);
      termGroups.propertyTypes.forEach(([value, label], index) => { if (mask & (1 << index)) incrementOption(properties, value, label); });
    }
    if (cooperative) yield;
  }
  const propertyTypes = yield* sortedOptions(properties.values(), compare, cooperative);
  function* roomOrBed(group: "roomTypes" | "bedTypes"): Generator<void, HotelFilterOption[], void> {
    nextFacet();
    const counts: HotelFilterOption[] = termGroups[group].map(([value, label]) => ({ value, label, count: 0 }));
    for (const hotel of hotels) {
      const mask = matchingOptionMask(group, roomOrBedText(hotel, group), text, work);
      counts.forEach((option, index) => { if (mask & (1 << index)) option.count++; }); if (cooperative) yield;
    }
    const options = counts.filter(option => option.count > 0 && (group === "roomTypes" || option.count < hotels.length));
    if (group === "roomTypes") {
      const providerOptions: OptionMap = new Map();
      for (const hotel of hotels) {
        const label = providerRoomName(hotel, work);
        if (label) incrementOption(providerOptions, `provider-room:${text.normalize(label)}`, label);
        if (cooperative) yield;
      }
      for (const option of providerOptions.values()) { options.push(option); if (cooperative) yield; }
    }
    return yield* sortedOptions(options, compare, cooperative);
  }
  const roomTypes = yield* roomOrBed("roomTypes"), bedTypes = yield* roomOrBed("bedTypes");
  function* legacyOptions(group: "meals" | "cancellationPolicies"): Generator<void, HotelFilterOption[], void> {
    nextFacet();
    const counts: HotelFilterOption[] = termGroups[group].map(([value, label]) => ({ value, label, count: 0 }));
    for (const hotel of hotels) {
      // Build the exact join text incrementally so a large amenities list also yields.
      if (!cooperative) {
        const mask = matchingOptionMask(group, legacyText(hotel, group), text, work);
        counts.forEach((option, index) => { if (mask & (1 << index)) option.count++; });
        continue;
      }
      let joined = ""; let first = true;
      if (group === "meals") {
        for (const value of [hotel.name, hotel.location, hotel.roomType, hotel.cancellationInfo]) {
          joined += `${first ? "" : " "}${value ?? ""}`; first = false; if (cooperative) yield;
        }
      }
      for (const value of hotel.amenities) { joined += `${first ? "" : " "}${value ?? ""}`; first = false; if (cooperative) yield; }
      const value = group === "meals" ? joined : `${hotel.cancellationInfo} ${joined}`;
      const mask = matchingOptionMask(group, value, text, work);
      counts.forEach((option, index) => { if (mask & (1 << index)) option.count++; }); if (cooperative) yield;
    }
    return yield* sortedOptions(counts, compare, cooperative, option => option.count > 0);
  }
  const meals = yield* legacyOptions("meals"), cancellationPolicies = yield* legacyOptions("cancellationPolicies");
  const facilities = yield* sortedOptions(facilityMap.values(), compareFacility, cooperative);
  function* structured(getValues: (hotel: HotelResult) => readonly string[]): Generator<void, HotelFilterOption[], void> {
    nextFacet();
    const found: OptionMap = new Map();
    for (const hotel of hotels) {
      const perRate = new Map<string, string>();
      for (const raw of getValues(hotel)) {
        const label = cleanOptionLabel(raw, work), value = text.normalize(label);
        if (value) perRate.set(value, label); if (cooperative) yield;
      }
      for (const [value, label] of perRate) { incrementOption(found, value, label); if (cooperative) yield; }
      if (cooperative) yield;
    }
    return yield* sortedOptions(found.values(), compare, cooperative, option => option.count >= 2 && option.count < hotels.length);
  }
  const travellerFeatures = yield* structured(hotel => hotel.catalogueProfile?.travellerFeatures ?? []);
  const accessibility = yield* structured(hotel => hotel.catalogueProfile?.accessibilityFeatures ?? []);
  return { starCounts, price, areas, propertyTypes, roomTypes, bedTypes, meals, cancellationPolicies, facilities, travellerFeatures, accessibility };
}

export type HotelFilterOptionsWork = {
  step: (maximumUnits: number) => { done: false } | { done: true; value: HotelFilterOptions };
  dispose: () => void;
};

/** Inputs belong to one immutable results/FX generation. Consumers must dispose superseded work. */
export function createHotelFilterOptionsWork(hotels: readonly HotelResult[], destination: string, rates: ExchangeRates = {}, locale?: string): HotelFilterOptionsWork {
  let iterator: Generator<void, HotelFilterOptions, void> | null = hotelFilterOptionsSteps(hotels, destination, rates, locale);
  let completed: HotelFilterOptions | undefined;
  return {
    step(maximumUnits) {
      if (!Number.isSafeInteger(maximumUnits) || maximumUnits < 1) throw new RangeError("Hotel work budget must be a positive safe integer.");
      if (completed) return { done: true, value: completed };
      if (!iterator) throw new Error("Hotel options work has been disposed.");
      for (let unit = 0; unit < maximumUnits; unit++) {
        const next = iterator.next();
        if (next.done) { completed = next.value; iterator = null; return { done: true, value: completed }; }
      }
      return { done: false };
    },
    dispose() { if (iterator) iterator.return(undefined as never); iterator = null; completed = undefined; },
  };
}

export function buildHotelFilterOptions(hotels: readonly HotelResult[], destination: string, rates: ExchangeRates = {}): HotelFilterOptions {
  const iterator = hotelFilterOptionsSteps(hotels, destination, rates, undefined, false);
  // Compatibility mode shares accumulation semantics but retains native sorting
  // and does not allocate an iterator result for every cooperative work unit.
  const next = iterator.next();
  if (!next.done) throw new Error("Synchronous hotel options unexpectedly yielded.");
  return next.value;
}

const matchesPropertyType = (hotel:HotelResult,selected:string[]) => {const structured=structuredText(hotel,"propertyTypes");if(structured?.trim())return selected.includes(normalize(structured));return selected.some(value=>{const term=termGroups.propertyTypes.find(x=>x[0]===value);return term?includesTerms(legacyText(hotel,"propertyTypes"),term[2]):false;});};
const matchesCanonicalRoomOrBed = (hotel:HotelResult,group:"roomTypes"|"bedTypes",selected:string[]) => selected.some(value=>{
  if (group === "roomTypes" && value.startsWith("provider-room:")) {
    const label = providerRoomName(hotel);
    return !!label && value === `provider-room:${normalize(label)}`;
  }
  const term=termGroups[group].find(x=>x[0]===value);
  return term?includesTerms(roomOrBedText(hotel,group),term[2]):false;
});
const matchesStructured = (values:readonly string[]|undefined,selected:string[]) => selected.some(value=>(values??[]).some(raw=>normalize(raw)===value));
type FacilityEvaluation = { text: HotelFilterTextLookup; work: HotelOptionWorkCache };
function matchesHotelFilters(hotel: HotelResult, filters: HotelFilters, options: HotelFilterEvaluation,
  facilityEvaluation?: () => FacilityEvaluation): boolean {
  if(filters.propertyNameQuery.trim()&&!normalize(hotel.name).includes(normalize(filters.propertyNameQuery)))return false;
  if(filters.minimumPrice!==null||filters.maximumPrice!==null){const total=options.price?.valueForResult(hotel);if(total===null||total===undefined)return false;if(filters.minimumPrice!==null&&total<filters.minimumPrice)return false;if(filters.maximumPrice!==null&&total>filters.maximumPrice)return false;}
  if(filters.starRatings.length&&!filters.starRatings.includes(hotel.classificationStars as HotelStarRating))return false;
  if(filters.areas.length&&(!hotel.neighbourhood||!filters.areas.includes(normalize(hotel.neighbourhood))))return false;
  if(filters.propertyTypes.length&&!matchesPropertyType(hotel,filters.propertyTypes))return false;
  for(const group of ["roomTypes","bedTypes"] as const)if(filters[group].length&&!matchesCanonicalRoomOrBed(hotel,group,filters[group]))return false;
  for(const group of ["meals","cancellationPolicies"] as const)if(filters[group].length&&!filters[group].some(value=>{const term=termGroups[group].find(x=>x[0]===value);return term?includesTerms(legacyText(hotel,group),term[2]):false;}))return false;
  if (filters.facilities.length) {
    const context = facilityEvaluation?.();
    if (!hasSelectedFacility(hotel, filters.facilities, context?.text, context?.work)) return false;
  }
  if(filters.travellerFeatures.length&&!matchesStructured(hotel.catalogueProfile?.travellerFeatures,filters.travellerFeatures))return false;
  if(filters.accessibility.length&&!matchesStructured(hotel.catalogueProfile?.accessibilityFeatures,filters.accessibility))return false;
  return true;
}
export function hotelMatchesFilters(hotel: HotelResult, filters: HotelFilters, options: HotelFilterEvaluation): boolean {
  return matchesHotelFilters(hotel, filters, options);
}
export function* filterHotelSteps(hotels: readonly HotelResult[], filters: HotelFilters, options: HotelFilterEvaluation, cooperative = true): Generator<void, HotelResult[], void> {
  // Scratch strings/masks belong to this invocation, never a hotel or search.
  // Allocate only when an active facility predicate survives the earlier checks.
  let context: FacilityEvaluation | undefined;
  const facilityEvaluation = () => {
    if (!context) {
      const work = createHotelOptionWorkCache(), baseText = createHotelFilterTextLookup(undefined, cooperative);
      context = { work, text: {
        lower: baseText.lower,
        normalize: value => work.string("normalized", value, () => baseText.normalize(value)),
        includesTerms: baseText.includesTerms,
      } };
    }
    return context;
  };
  const filtered: HotelResult[] = [];
  for (let index = 0; index < hotels.length; index++) {
    // Array.filter skips absent slots; preserve that compatibility contract.
    if (index in hotels && matchesHotelFilters(hotels[index], filters, options, facilityEvaluation)) filtered.push(hotels[index]);
    if (cooperative) yield;
  }
  return filtered;
}
/** Synchronous compatibility entry point uses the same predicates and per-call scratch caches. */
export function filterHotels(hotels: readonly HotelResult[], filters: HotelFilters, options: HotelFilterEvaluation) {
  const steps = filterHotelSteps(hotels, filters, options, false);
  let next = steps.next();
  while (!next.done) next = steps.next();
  return next.value;
}
export const activeHotelFilterCount=(filters:HotelFilters,options?:HotelFilterOptions)=>(filters.propertyNameQuery.trim()?1:0)+((filters.minimumPrice!==null&&filters.minimumPrice>(options?.price?.minimum??0))||(filters.maximumPrice!==null&&filters.maximumPrice<(options?.price?.maximum??Infinity))?1:0)+filters.starRatings.length+groups.reduce((n,k)=>n+filters[k].length,0);
