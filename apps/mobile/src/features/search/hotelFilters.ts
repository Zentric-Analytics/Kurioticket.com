import type { HotelResult } from "../../api/travelApi";
import { convertAmount, type ExchangeRates } from "../currency/displayCurrency";
import { createHotelFilterTextLookup, type HotelFilterTextLookup } from "./hotelFilterTextLookup";
import { createHotelOptionWorkCache, type HotelOptionWorkCache } from "./hotelOptionWorkCache";
import { createHotelIncrementalMerge, validateHotelWorkBudget, type HotelIncrementalWork } from "./hotelIncrementalMerge";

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

export type HotelFilterOptionsWork = HotelIncrementalWork<HotelFilterOptions>;
const pendingHotelOptions = Object.freeze({ done: false as const });
type OptionsPhase = "stars" | "areas" | "area-segment" | "facilities" | "facility-values" | "price"
  | "properties" | "terms" | "provider-rooms" | "provider-values" | "legacy" | "legacy-header"
  | "legacy-amenities" | "legacy-count" | "structured" | "structured-values" | "sort" | "complete";
type SortedFacet = "areas" | "propertyTypes" | "roomTypes" | "bedTypes" | "meals" | "cancellationPolicies"
  | "facilities" | "travellerFeatures" | "accessibility";

/** Explicit cursor shared by sync and cooperative callers. Each cooperative unit
 * visits one row, amenity, segment, unique per-rate value, or merge comparison/copy.
 * A string/Intl operation itself is indivisible; this is not a wall-clock guarantee. */
function createHotelOptionsCursor(input: readonly HotelResult[], inputDestination: string, rates: ExchangeRates,
  locale: string | undefined, cooperative: boolean): HotelFilterOptionsWork {
  let hotels: readonly HotelResult[] | null = input, destination = inputDestination;
  const count = input.length;
  const work = createHotelOptionWorkCache(), baseText = createHotelFilterTextLookup(locale, cooperative);
  const text: HotelFilterTextLookup = { lower: baseText.lower,
    normalize: value => work.string("normalized", value, () => baseText.normalize(value)), includesTerms: baseText.includesTerms };
  const nextFacet = () => { work.clear(); baseText.clear(); };
  let compareLabels: ((a: string, b: string) => number) | undefined;
  const compare: typeof optionSort = (a, b) => {
    const order = b.count - a.count;
    if (order) return order;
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
  let valueForResult: ReturnType<typeof createHotelPriceEvaluator> | null = createHotelPriceEvaluator(rates);
  let starCounts: HotelFilterOptions["starCounts"] = { 0: count, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let areasMap: OptionMap = new Map(), facilityMap: OptionMap = new Map(), properties: OptionMap = new Map();
  let providerOptions: OptionMap = new Map(), structuredOptions: OptionMap = new Map();
  let perRate = new Map<string, string>();
  let values: Iterator<[string, string]> | null = null, providerValues: Iterator<HotelFilterOption> | null = null;
  let current: HotelResult | null = null, row = 0, item = 0;
  let phase: OptionsPhase = "stars", sortFacet: SortedFacet = "areas";
  let merge: HotelIncrementalWork<HotelFilterOption[]> | null = null;
  let areas: HotelFilterOption[] = [], propertyTypes: HotelFilterOption[] = [], roomTypes: HotelFilterOption[] = [];
  let bedTypes: HotelFilterOption[] = [], meals: HotelFilterOption[] = [], cancellationPolicies: HotelFilterOption[] = [];
  let facilities: HotelFilterOption[] = [], travellerFeatures: HotelFilterOption[] = [], accessibility: HotelFilterOption[] = [];
  let counts: HotelFilterOption[] = [], roomGroup: "roomTypes" | "bedTypes" = "roomTypes";
  let legacyGroup: "meals" | "cancellationPolicies" = "meals";
  let structuredGroup: "travellerFeatures" | "accessibility" = "travellerFeatures";
  let primaryCity = "", areaClean = "", areaValue = "", segmentStart = 0, includesCity = false;
  let joined = "", first = true;
  let priceMaximum: number | null = null, price: HotelPriceContext | null = null;
  let completed: { done: true; value: HotelFilterOptions } | undefined, disposed = false;

  function startTerms(group: typeof roomGroup) {
    nextFacet(); roomGroup = group; row = 0;
    counts = termGroups[group].map(([value, label]) => ({ value, label, count: 0 }));
    phase = "terms";
  }
  function startLegacy(group: typeof legacyGroup) {
    nextFacet(); legacyGroup = group; row = 0;
    counts = termGroups[group].map(([value, label]) => ({ value, label, count: 0 }));
    phase = "legacy";
  }
  function startStructured(group: typeof structuredGroup) {
    nextFacet(); structuredGroup = group; row = 0; item = 0;
    structuredOptions = new Map(); perRate = new Map(); phase = "structured";
  }
  function acceptSorted(facet: SortedFacet, sorted: HotelFilterOption[]) {
    switch (facet) {
      case "areas": areas = sorted; nextFacet(); row = 0; phase = "properties"; break;
      case "propertyTypes": propertyTypes = sorted; startTerms("roomTypes"); break;
      case "roomTypes": roomTypes = sorted; startTerms("bedTypes"); break;
      case "bedTypes": bedTypes = sorted; startLegacy("meals"); break;
      case "meals": meals = sorted; startLegacy("cancellationPolicies"); break;
      case "cancellationPolicies": cancellationPolicies = sorted; startSort("facilities", facilityMap.values(), compareFacility); break;
      case "facilities": facilities = sorted; startStructured("travellerFeatures"); break;
      case "travellerFeatures": travellerFeatures = sorted; startStructured("accessibility"); break;
      case "accessibility": accessibility = sorted; phase = "complete"; break;
    }
  }
  function startSort(facet: SortedFacet, source: Iterable<HotelFilterOption>, comparator = compare,
    accept: (option: HotelFilterOption) => boolean = () => true) {
    sortFacet = facet;
    if (cooperative) { merge = createHotelIncrementalMerge(source, comparator, accept); phase = "sort"; }
    else acceptSorted(facet, [...source].filter(accept).sort(comparator));
  }
  function countMask(group: keyof typeof termGroups, value: string) {
    const mask = matchingOptionMask(group, value, text, work);
    counts.forEach((option, index) => { if (mask & (1 << index)) option.count++; });
  }
  function release() {
    hotels = null; current = null; destination = ""; values = null; providerValues = null;
    merge?.dispose(); merge = null; compareLabels = undefined; valueForResult = null;
    areasMap = new Map(); facilityMap = new Map(); properties = new Map(); providerOptions = new Map(); structuredOptions = new Map(); perRate = new Map();
    nextFacet(); areaClean = ""; areaValue = ""; primaryCity = ""; joined = "";
    // Drop references, never clear arrays/options already published to consumers.
    areas = []; propertyTypes = []; roomTypes = []; bedTypes = []; meals = []; cancellationPolicies = [];
    facilities = []; travellerFeatures = []; accessibility = []; counts = []; price = null;
  }
  function advance() {
    switch (phase) {
      case "stars": {
        if (row < count) {
          const hotel = hotels![row++];
          if (Number.isInteger(hotel.classificationStars) && hotel.classificationStars! >= 1 && hotel.classificationStars! <= 5)
            starCounts[hotel.classificationStars as HotelStarRating]++;
        } else {
          const comma = destination.indexOf(",");
          primaryCity = text.normalize(comma < 0 ? destination : destination.slice(0, comma));
          row = 0; phase = "areas";
        }
        break;
      }
      case "areas": {
        if (row === count) { nextFacet(); row = 0; item = 0; phase = "facilities"; break; }
        const hotel = hotels![row];
        if (hotel.neighbourhood) {
          areaClean = cleanOptionLabel(hotel.neighbourhood, work); areaValue = text.normalize(areaClean);
          if (areaValue) {
            const prior = areasMap.get(areaValue);
            if (prior) prior.count++;
            else { segmentStart = 0; includesCity = false; phase = "area-segment"; break; }
          }
        }
        row++; break;
      }
      case "area-segment": {
        const comma = areaClean.indexOf(",", segmentStart);
        if (text.normalize(comma < 0 ? areaClean.slice(segmentStart) : areaClean.slice(segmentStart, comma)) === primaryCity) includesCity = true;
        if (comma < 0) {
          areasMap.set(areaValue, { value: areaValue, label: primaryCity && includesCity ? areaClean : `${areaClean}, ${cleanOptionLabel(destination, work)}`, count: 1 });
          row++; phase = "areas";
        } else segmentStart = comma + 1;
        break;
      }
      case "facilities": {
        if (row === count) { row = 0; phase = "price"; break; }
        current = hotels![row];
        if (item < current.amenities.length) {
          const label = cleanFacilityLabel(current.amenities[item++], work), normalized = text.normalize(label);
          if (normalized && !excludedOptionFacility(normalized, work)) {
            const alias = facilityAliasValues[normalized];
            perRate.set(alias ?? `generic-${normalized}`, alias ? facilityLabels[alias] : label);
          }
        } else { values = perRate.entries(); phase = "facility-values"; }
        break;
      }
      case "facility-values": {
        const entry = values!.next();
        if (!entry.done) incrementOption(facilityMap, entry.value[0], entry.value[1]);
        else { values = null; perRate = new Map(); row++; item = 0; current = null; phase = "facilities"; }
        break;
      }
      case "price": {
        if (row < count) {
          const value = valueForResult!(hotels![row++]);
          if (value !== null && Number.isFinite(value)) priceMaximum = priceMaximum === null ? value : Math.max(priceMaximum, value);
        } else {
          price = priceMaximum === null ? null : { currency: "USD", minimum: 0, maximum: Math.max(300, Math.ceil(priceMaximum / 100) * 100), valueForResult: valueForResult! };
          startSort("areas", areasMap.values());
        }
        break;
      }
      case "properties": {
        if (row === count) { startSort("propertyTypes", properties.values()); break; }
        const hotel = hotels![row++], raw = structuredText(hotel, "propertyTypes");
        if (raw?.trim()) { const label = cleanOptionLabel(raw, work); incrementOption(properties, text.normalize(label), label); }
        else {
          const mask = matchingOptionMask("propertyTypes", legacyText(hotel, "propertyTypes"), text, work);
          termGroups.propertyTypes.forEach(([value, label], index) => { if (mask & (1 << index)) incrementOption(properties, value, label); });
        }
        break;
      }
      case "terms": {
        if (row < count) { countMask(roomGroup, roomOrBedText(hotels![row++], roomGroup)); break; }
        counts = counts.filter(option => option.count > 0 && (roomGroup === "roomTypes" || option.count < count));
        if (roomGroup === "roomTypes") { row = 0; phase = "provider-rooms"; }
        else startSort("bedTypes", counts);
        break;
      }
      case "provider-rooms": {
        if (row < count) {
          const label = providerRoomName(hotels![row++], work);
          if (label) incrementOption(providerOptions, `provider-room:${text.normalize(label)}`, label);
        } else { providerValues = providerOptions.values(); phase = "provider-values"; }
        break;
      }
      case "provider-values": {
        const entry = providerValues!.next();
        if (!entry.done) counts.push(entry.value);
        else { providerValues = null; startSort("roomTypes", counts); }
        break;
      }
      case "legacy": {
        if (row === count) { startSort(legacyGroup, counts, compare, option => option.count > 0); break; }
        current = hotels![row];
        if (!cooperative) { countMask(legacyGroup, legacyText(current, legacyGroup)); row++; break; }
        joined = ""; first = true; item = 0;
        phase = legacyGroup === "meals" ? "legacy-header" : "legacy-amenities";
        break;
      }
      case "legacy-header": {
        const hotel = current!;
        const value = item === 0 ? hotel.name : item === 1 ? hotel.location : item === 2 ? hotel.roomType : hotel.cancellationInfo;
        joined += `${first ? "" : " "}${value ?? ""}`; first = false;
        if (++item === 4) { item = 0; phase = "legacy-amenities"; }
        break;
      }
      case "legacy-amenities": {
        if (item < current!.amenities.length) {
          joined += `${first ? "" : " "}${current!.amenities[item++] ?? ""}`; first = false;
        } else phase = "legacy-count";
        break;
      }
      case "legacy-count": {
        countMask(legacyGroup, legacyGroup === "meals" ? joined : `${current!.cancellationInfo} ${joined}`);
        row++; current = null; joined = ""; phase = "legacy"; break;
      }
      case "structured": {
        if (row === count) {
          startSort(structuredGroup, structuredOptions.values(), compare, option => option.count >= 2 && option.count < count); break;
        }
        current = hotels![row];
        const rawValues = (structuredGroup === "travellerFeatures" ? current.catalogueProfile?.travellerFeatures
          : current.catalogueProfile?.accessibilityFeatures) ?? [];
        if (item < rawValues.length) {
          const label = cleanOptionLabel(rawValues[item++], work), value = text.normalize(label);
          if (value) perRate.set(value, label);
        } else { values = perRate.entries(); phase = "structured-values"; }
        break;
      }
      case "structured-values": {
        const entry = values!.next();
        if (!entry.done) incrementOption(structuredOptions, entry.value[0], entry.value[1]);
        else { values = null; perRate = new Map(); current = null; row++; item = 0; phase = "structured"; }
        break;
      }
      case "sort": {
        const result = merge!.step(1);
        if (result.done) { merge!.dispose(); merge = null; acceptSorted(sortFacet, result.value); }
        break;
      }
      case "complete": {
        completed = { done: true, value: { starCounts, price, areas, propertyTypes, roomTypes, bedTypes, meals, cancellationPolicies, facilities, travellerFeatures, accessibility } };
        release(); starCounts = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }; break;
      }
    }
  }
  return {
    step(maximumUnits) {
      validateHotelWorkBudget(maximumUnits);
      if (disposed) throw new Error("Hotel options work has been disposed.");
      if (completed) return completed;
      for (let unit = 0; unit < maximumUnits; unit++) { advance(); if (completed) return completed; }
      return pendingHotelOptions;
    },
    dispose() { if (disposed) return; disposed = true; completed = undefined; release(); },
  };
}

/** Inputs belong to one immutable results/FX generation. Consumers dispose superseded work. */
export function createHotelFilterOptionsWork(hotels: readonly HotelResult[], destination: string, rates: ExchangeRates = {}, locale?: string): HotelFilterOptionsWork {
  return createHotelOptionsCursor(hotels, destination, rates, locale, true);
}

/** Same cursor/business rules; synchronous compatibility retains native facet sorting. */
export function buildHotelFilterOptions(hotels: readonly HotelResult[], destination: string, rates: ExchangeRates = {}): HotelFilterOptions {
  const cursor = createHotelOptionsCursor(hotels, destination, rates, undefined, false);
  try {
    const result = cursor.step(Number.MAX_SAFE_INTEGER);
    if (!result.done) throw new Error("Synchronous hotel options unexpectedly pending.");
    return result.value;
  } finally { cursor.dispose(); }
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
export function createHotelFilterPredicate(filters: HotelFilters, options: HotelFilterEvaluation, cooperative = false): (hotel: HotelResult) => boolean {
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
  return hotel => matchesHotelFilters(hotel, filters, options, facilityEvaluation);
}

export function* filterHotelSteps(hotels: readonly HotelResult[], filters: HotelFilters, options: HotelFilterEvaluation, cooperative = true): Generator<void, HotelResult[], void> {
  const matches = createHotelFilterPredicate(filters, options, cooperative);
  const filtered: HotelResult[] = [];
  for (let index = 0; index < hotels.length; index++) {
    // Array.filter skips absent slots; preserve that compatibility contract.
    if (index in hotels && matches(hotels[index])) filtered.push(hotels[index]);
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
