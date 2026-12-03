import assert from "node:assert/strict";
import test from "node:test";
import type { HotelResult } from "../../api/travelApi";
import { activeHotelFilterCount, buildHotelFilterOptions, createHotelFilterOptionsWork, emptyHotelFilters, filterHotels, hotelMatchesFilters } from "./hotelFilters";

const profile=(overrides:Record<string,unknown>={})=>({propertyType:"Hotel",amenities:[],accessibilityFeatures:[],travellerFeatures:[],room:{name:"Deluxe room",bedConfiguration:"King bed"},...overrides});
const hotel=(id:string,overrides:Partial<HotelResult>={}):HotelResult=>({id,provider:"Provider",name:`Hotel ${id}`,rating:9,classificationStars:4,reviewScore:9,reviewScale:10,reviewCount:1,neighbourhood:"Le  Marais",location:"Paris",amenities:["Free Wi-Fi"],roomType:"Deluxe king room, room only",cancellationInfo:"Free cancellation",valueScore:5,travelConfidenceScore:5,arrivalSuitabilityScore:5,recommendationReasons:[],badges:[],pricePerNight:100,totalPrice:200,currency:"USD",bookingUrl:"https://example.com",partnerRedirectUrl:"https://example.com",...overrides} as HotelResult);
const raw=[hotel("a",{classificationStars:5,name:"Grand Resort",amenities:["Free Wi-Fi","Pool"],roomType:"Family suite, king bed, half board",catalogueProfile:profile({propertyType:" Resort ",travellerFeatures:[" Family friendly "],accessibilityFeatures:["Step-free access"],room:{name:"Family Suite",bedConfiguration:"King Bed"}})}),hotel("b",{classificationStars:4,neighbourhood:"Montmartre, Paris",name:"City Apartment",amenities:["Parking"],roomType:"Double room, queen bed, full board",cancellationInfo:"Flexible cancellation",catalogueProfile:profile({propertyType:"Apartment",travellerFeatures:["family FRIENDLY"],accessibilityFeatures:["step-free ACCESS"],room:{name:"Double Room",bedConfiguration:"Queen bed"}})}),hotel("c",{classificationStars:undefined,neighbourhood:" le marais ",name:"Quiet Hostel",amenities:["Pool"],roomType:"Twin room, twin beds, all-inclusive",cancellationInfo:"Cancellation details",catalogueProfile:profile({propertyType:"Hostel",travellerFeatures:[],accessibilityFeatures:[],room:{name:"Twin Room",bedConfiguration:"Twin beds"}})})];
const options=buildHotelFilterOptions(raw,"Paris",{USD:1,EUR:.8});

test("provider room names without catalogue profiles remain selectable with matching counts",()=>{
  const hotels=[hotel("a",{roomType:"DELUXE KING"}),hotel("b",{roomType:" deluxe king "}),hotel("c",{roomType:"Superior Double Room"}),hotel("unknown",{roomType:"Room"}),hotel("empty",{roomType:""})];
  const options=buildHotelFilterOptions(hotels,"Paris");
  assert.deepEqual(options.roomTypes,[{value:"provider-room:deluxe king",label:"DELUXE KING",count:2},{value:"provider-room:superior double room",label:"Superior Double Room",count:1}]);
  for(const option of options.roomTypes) assert.equal(filterHotels(hotels,{...emptyHotelFilters(),roomTypes:[option.value]},options).length,option.count);
  assert.deepEqual(filterHotels(hotels,{...emptyHotelFilters(),roomTypes:options.roomTypes.map(x=>x.value)},options).map(x=>x.id),["a","b","c"]);
});

test("room and bed provider fallbacks preserve authoritative catalogue fields",()=>{
  const hotels=[hotel("provider",{roomType:"Suite with king bed"}),hotel("catalogue",{roomType:"Suite with king bed",catalogueProfile:profile({room:{name:"Double room",bedConfiguration:"Queen bed"}})}),hotel("blank",{roomType:"Studio with twin beds",catalogueProfile:profile({room:{name:" ",bedConfiguration:" "}})})];
  const options=buildHotelFilterOptions(hotels,"Paris");
  assert.deepEqual(filterHotels(hotels,{...emptyHotelFilters(),roomTypes:["double-room"]},options).map(x=>x.id),["catalogue"]);
  assert.deepEqual(filterHotels(hotels,{...emptyHotelFilters(),bedTypes:["king-bed"]},options).map(x=>x.id),["provider"]);
  assert.deepEqual(filterHotels(hotels,{...emptyHotelFilters(),bedTypes:["twin-beds"]},options).map(x=>x.id),["blank"]);
  assert.equal(options.roomTypes.some(x=>x.value==="provider-room:suite with king bed"&&x.count===1),true);
});

test("default model includes every field and preserves input order",()=>{assert.deepEqual(emptyHotelFilters(),{propertyNameQuery:"",minimumPrice:null,maximumPrice:null,starRatings:[],areas:[],propertyTypes:[],roomTypes:[],bedTypes:[],meals:[],cancellationPolicies:[],facilities:[],travellerFeatures:[],accessibility:[]});assert.deepEqual(filterHotels(raw,emptyHotelFilters(),options).map(x=>x.id),["a","b","c"]);assert.deepEqual(raw.map(x=>x.id),["a","b","c"])});
test("property name is trimmed, case-insensitive, and ANDs",()=>{assert.deepEqual(filterHotels(raw,{...emptyHotelFilters(),propertyNameQuery:"  GRAND  "},options).map(x=>x.id),["a"]);assert.deepEqual(filterHotels(raw,{...emptyHotelFilters(),propertyNameQuery:"hotel",facilities:["pool"]},options).map(x=>x.id),[])});
test("minimum, maximum and combined ranges compare converted total price",()=>{const priced=[hotel("usd",{totalPrice:200,pricePerNight:999,currency:"USD"}),hotel("eur",{totalPrice:160,pricePerNight:1,currency:"EUR"}),hotel("high",{totalPrice:400,pricePerNight:1,currency:"USD"}),hotel("unknown",{totalPrice:100,pricePerNight:1,currency:"XYZ"})],o=buildHotelFilterOptions(priced,"Paris",{USD:1,EUR:.8});assert.equal(o.price?.minimum,0);assert.deepEqual(filterHotels(priced,{...emptyHotelFilters(),minimumPrice:250},o).map(x=>x.id),["high"]);assert.deepEqual(filterHotels(priced,{...emptyHotelFilters(),maximumPrice:200},o).map(x=>x.id),["usd","eur"]);assert.deepEqual(filterHotels(priced,{...emptyHotelFilters(),minimumPrice:190,maximumPrice:210},o).map(x=>x.id),["usd","eur"])});
test("structured traveller and accessibility options normalize identities and preserve labels",()=>{assert.deepEqual(options.travellerFeatures,[{value:"family friendly",label:"Family friendly",count:2}]);assert.deepEqual(options.accessibility,[{value:"step-free access",label:"Step-free access",count:2}]);assert.deepEqual(filterHotels(raw,{...emptyHotelFilters(),travellerFeatures:["family friendly"],accessibility:["step-free access"]},options).map(x=>x.id),["a","b"])});
test("property stays authoritative while room and bed data use canonical taxonomy",()=>{assert.ok(options.propertyTypes.some(x=>x.value==="resort"&&x.label==="Resort"));assert.ok(options.roomTypes.some(x=>x.value==="family-room"&&x.label==="Family Room"));assert.ok(options.roomTypes.some(x=>x.value==="suite"&&x.label==="Suites"));assert.ok(options.bedTypes.some(x=>x.value==="queen-bed"&&x.label==="Queen Bed"));assert.deepEqual(filterHotels(raw,{...emptyHotelFilters(),propertyTypes:["apartment"],roomTypes:["double-room"],bedTypes:["queen-bed"]},options).map(x=>x.id),["b"])});
test("classification stars are exact and multi groups use OR within and AND across",()=>{assert.deepEqual(filterHotels(raw,{...emptyHotelFilters(),starRatings:[5]},options).map(x=>x.id),["a"]);assert.deepEqual(filterHotels(raw,{...emptyHotelFilters(),starRatings:[5,4]},options).map(x=>x.id),["a","b"]);assert.deepEqual(filterHotels(raw,{...emptyHotelFilters(),starRatings:[5,4,3]},options).map(x=>x.id),["a","b"]);assert.deepEqual(filterHotels(raw,{...emptyHotelFilters(),propertyTypes:["resort","apartment"],facilities:["pool"]},options).map(x=>x.id),["a"]);assert.equal(options.starCounts[0],3)});
test("areas and facilities retain normalized raw-result counts",()=>{assert.deepEqual(options.areas.map(x=>[x.label,x.count]),[["Le Marais, Paris",2],["Montmartre, Paris",1]]);assert.equal(options.facilities.find(x=>x.value==="pool")?.count,2)});
test("active count treats query and entire price range as one then counts selections",()=>{const empty=emptyHotelFilters();assert.equal(activeHotelFilterCount(empty,options),0);assert.equal(activeHotelFilterCount({...empty,propertyNameQuery:" x ",minimumPrice:25,maximumPrice:200,starRatings:[5,4],areas:["x"],facilities:["pool"],travellerFeatures:["family friendly"],accessibility:["step-free access"]},options),8);assert.deepEqual(emptyHotelFilters(),empty)});

test("facility aliases collapse once per hotel with exact web wording",()=>{
  const aliases=[
    hotel("pool",{amenities:["Pool","Indoor pool","Swimming pool"]}),
    hotel("fitness",{amenities:["Gym","Fitness centre","Fitness center"]}),
    hotel("desk",{amenities:["Concierge","Front desk","24-hour desk"]}),
    hotel("wifi",{amenities:["Wi-Fi","Free Wi-Fi","Wireless internet"]}),
  ];
  const result=buildHotelFilterOptions(aliases,"Paris");
  assert.deepEqual(result.facilities.map(({value,label,count})=>({value,label,count})),[
    {value:"pool",label:"Pool",count:1},
    {value:"fitness",label:"Fitness center",count:1},
    {value:"frontDesk",label:"24-hour front desk",count:1},
    {value:"wifi",label:"Free Wi-Fi",count:1},
  ]);
});

test("facility priority precedes higher-count non-priority options",()=>{
  const hotels=[
    hotel("1",{amenities:["Wi-Fi","Pool","Spa","Fitness centre"]}),
    hotel("2",{amenities:["Wi-Fi","Pool","Spa","Gym"]}),
    hotel("3",{amenities:["Wi-Fi","Fitness center"]}),
    hotel("4",{amenities:["Wi-Fi"]}),
  ];
  assert.deepEqual(buildHotelFilterOptions(hotels,"Paris").facilities.map(x=>[x.label,x.count]),[["Pool",2],["Spa",2],["Fitness center",3],["Free Wi-Fi",4]]);
});

test("generic facilities remain while non-facility catalogue prose is excluded",()=>{
  const subject=hotel("generic",{amenities:[" Rooftop   terrace ","Hammam","Free cancellation","Pay at property","Room only","Airport corridor","Provider placeholder","Verified partner inventory"]});
  assert.deepEqual(buildHotelFilterOptions([subject],"Paris").facilities.map(x=>[x.value,x.label]),[["generic-hammam","Hammam"],["generic-rooftop terrace","Rooftop terrace"]]);
});

test("facility filtering uses the same canonical aliases as derivation",()=>{
  const hotels=[hotel("pool",{amenities:["Indoor pool"]}),hotel("desk",{amenities:["Concierge"]}),hotel("gym",{amenities:["Gym"]})];
  const result=buildHotelFilterOptions(hotels,"Paris");
  assert.deepEqual(filterHotels(hotels,{...emptyHotelFilters(),facilities:["pool"]},result).map(x=>x.id),["pool"]);
  assert.deepEqual(filterHotels(hotels,{...emptyHotelFilters(),facilities:["frontDesk"]},result).map(x=>x.id),["desk"]);
  assert.deepEqual(filterHotels(hotels,{...emptyHotelFilters(),facilities:["fitness"]},result).map(x=>x.id),["gym"]);
});

test("room prose derives canonical categories without becoming an option",()=>{
  const hotels=[
    hotel("suite",{catalogueProfile:profile({room:{name:"Boutique room and suite options",bedConfiguration:"King bed"}})}),
    hotel("family",{catalogueProfile:profile({room:{name:"Classic, deluxe and family room options",bedConfiguration:"Queen bed"}})}),
    hotel("none",{catalogueProfile:profile({room:{name:"Contemporary guest room options",bedConfiguration:"Twin beds"}})}),
  ];
  const result=buildHotelFilterOptions(hotels,"Paris");
  assert.deepEqual(result.roomTypes,[{value:"family-room",label:"Family Room",count:1},{value:"suite",label:"Suites",count:1}]);
  assert.equal(result.roomTypes.some(x=>x.label.includes("options")),false);
  assert.equal(result.roomTypes.some(x=>x.value==="deluxe-room"),false);
});

test("one structured room can match multiple canonical categories",()=>{
  const hotels=[hotel("both",{catalogueProfile:profile({room:{name:"Family suite",bedConfiguration:"King bed"}})}),hotel("other",{catalogueProfile:profile({room:{name:"Contemporary guest room options",bedConfiguration:"Queen bed"}})})];
  const result=buildHotelFilterOptions(hotels,"Paris");
  assert.deepEqual(result.roomTypes.map(x=>x.label),["Family Room","Suites"]);
  assert.deepEqual(filterHotels(hotels,{...emptyHotelFilters(),roomTypes:["family-room"]},result).map(x=>x.id),["both"]);
  assert.deepEqual(filterHotels(hotels,{...emptyHotelFilters(),roomTypes:["suite"]},result).map(x=>x.id),["both"]);
});

test("room categories sort by count then label and may be universal",()=>{
  const hotels=[hotel("1",{catalogueProfile:profile({room:{name:"Family suite",bedConfiguration:"King bed"}})}),hotel("2",{catalogueProfile:profile({room:{name:"Family room",bedConfiguration:"Queen bed"}})}),hotel("3",{catalogueProfile:profile({room:{name:"Double room",bedConfiguration:"Twin beds"}})})];
  assert.deepEqual(buildHotelFilterOptions(hotels,"Paris").roomTypes.map(x=>[x.label,x.count]),[["Family Room",2],["Double Room",1],["Suites",1]]);
});

test("bed options use canonical taxonomy, suppress prose, and match structured data",()=>{
  const hotels=[hotel("king",{catalogueProfile:profile({room:{name:"Room",bedConfiguration:"King bed"}})}),hotel("queen",{catalogueProfile:profile({room:{name:"Room",bedConfiguration:"Queen bed"}})}),hotel("twin",{catalogueProfile:profile({room:{name:"Room",bedConfiguration:"Twin beds"}})}),hotel("prose",{catalogueProfile:profile({room:{name:"Room",bedConfiguration:"Bed configuration varies by room"}})})];
  const result=buildHotelFilterOptions(hotels,"Paris");
  assert.deepEqual(result.bedTypes.map(x=>x.label),["King Bed","Queen Bed","Twin Beds"]);
  assert.equal(result.bedTypes.some(x=>x.label.includes("varies")),false);
  assert.deepEqual(filterHotels(hotels,{...emptyHotelFilters(),bedTypes:["king-bed"]},result).map(x=>x.id),["king"]);
});

test("canonical taxonomy labels match web exactly",()=>{
  const roomNames=["Single room","Double room","Twin room","Family room","Suite","Standard room","Deluxe room","Studio"];
  const bedConfigurations=["Twin beds","Double bed","Queen bed","King bed","Bed configuration varies by room"];
  const hotels=roomNames.map((name,index)=>hotel(String(index),{catalogueProfile:profile({room:{name,bedConfiguration:bedConfigurations[index%bedConfigurations.length]}}),amenities:["Wi-Fi","Pool","Spa","Fitness centre","Concierge","Air conditioning"]}));
  const result=buildHotelFilterOptions(hotels,"Paris");
  assert.deepEqual(new Set(result.roomTypes.map(x=>x.label)),new Set(["Single Room","Double Room","Twin Room","Family Room","Suites","Standard Room","Deluxe Room","Studio"]));
  assert.deepEqual(new Set(result.bedTypes.map(x=>x.label)),new Set(["Twin Beds","Double Bed","Queen Bed","King Bed"]));
  assert.deepEqual(new Set(result.facilities.map(x=>x.label)),new Set(["Free Wi-Fi","Pool","Spa","Fitness center","24-hour front desk","Air conditioning"]));
});


test("large facility filtering reuses repeated text without dropping rate identities", t => {
  const hotels = Array.from({ length: 10203 }, (_, i) => hotel(`rate-${i}`, { amenities: i % 2 ? ["Pool", "Free Wi-Fi", "Parking", "Cancellation policy available"] : ["Free Wi-Fi", "Fitness centre", "Air conditioning"] }));
  const filter = { ...emptyHotelFilters(), facilities: ["pool"] };
  const evaluation = { price: null };
  const expected = hotels.filter(h => hotelMatchesFilters(h, filter, evaluation));
  const original = String.prototype.toLocaleLowerCase;
  let calls = 0;
  t.mock.method(String.prototype, "toLocaleLowerCase", function (this: string, ...args: Parameters<typeof original>) {
    calls++; return original.apply(this, args);
  });
  const actual = filterHotels(hotels, filter, evaluation);
  assert.deepEqual(actual.map(h => h.id), expected.map(h => h.id));
  assert.equal(actual.length, 5101);
  assert.ok(actual.every((h, i) => h === expected[i]));
  assert.ok(calls <= 16, `repeated facility lowerings must be bounded by distinct text, observed ${calls}`);
});

test("facility presence stops before irrelevant later display labels", t => {
  const rows = Array.from({ length: 5000 }, (_, i) => hotel(`short-${i}`, { amenities: ["Outdoor pool", `Later amenity ${i}`] }));
  const original = String.prototype.toLocaleLowerCase;
  let irrelevantLowerings = 0;
  t.mock.method(String.prototype, "toLocaleLowerCase", function (this: string, ...args: Parameters<typeof original>) {
    if (String(this).startsWith("Later amenity")) irrelevantLowerings++;
    return original.apply(this, args);
  });
  const actual = filterHotels(rows, { ...emptyHotelFilters(), facilities: ["pool"] }, { price: null });
  assert.equal(actual.length, rows.length);
  assert.ok(actual.every((row, i) => row === rows[i]));
  assert.equal(irrelevantLowerings, 0, "filtering needs selected-key presence, not later display labels");
});

test("facility presence preserves exact normalized keys aliases exclusions and OR matching", () => {
  const rows = [
    ...["‐", "‑", "‒", "–", "—"].map((dash, i) => hotel(`dash-${i}`, { amenities: [`  Wi${dash}Fi  `] })),
    hotel("pool-last", { amenities: ["", "  ", "Free cancellation", "Outdoor\u00a0  pool"] }),
    hotel("unicode", { amenities: [" İSTANBUL—Terrace ", "E\u0301", "GROSSẞ Σ"] }),
    hotel("duplicate", { amenities: ["Free Wi-Fi", "Wi-Fi", "Pool", "Swimming pool"] }),
    hotel("excluded", { amenities: ["Room only", "City centre", "Verified partner inventory", "Cancellation policy available"] }),
    hotel("oversized", { amenities: ["X".repeat(262145), "Parking"] }),
  ];
  const run = (facilities: string[]) => filterHotels(rows, { ...emptyHotelFilters(), facilities }, { price: null }).map(row => row.id);
  assert.deepEqual(run(["wifi"]), ["dash-0", "dash-1", "dash-2", "dash-3", "dash-4", "duplicate"]);
  assert.deepEqual(run(["pool", "parking"]), ["pool-last", "duplicate", "oversized"]);
  for (const key of ["generic-i\u0307stanbul-terrace", "generic-e\u0301", "generic-grossß σ"]) assert.deepEqual(run([key]), ["unicode"]);
  assert.deepEqual(run(["generic-room only", "generic-city centre", "generic-verified partner inventory", "generic-cancellation policy available", "missing"]), []);
});

test("facility matching remains exact across aliases exclusions high cardinality mutation and multiple selections", () => {
  const rows = Array.from({ length: 5000 }, (_, i) => hotel(`rate-${i}`, { amenities: [`Custom facility ${i}`, i % 2 ? " Outdoor pool " : "Fitness centre", "Free Wi-Fi", "Free wifi", "Cancellation policy available", "İSTANBUL – Terrace"] }));
  const evaluation = { price: null };
  for (const selected of [["pool"], ["pool", "fitness"], ["generic-custom facility 4999"], ["generic-i\u0307stanbul - terrace"], ["generic-cancellation policy available"], ["missing"]]) {
    const filters = { ...emptyHotelFilters(), facilities: selected };
    assert.deepEqual(filterHotels(rows, filters, evaluation), rows.filter(h => hotelMatchesFilters(h, filters, evaluation)), selected.join(","));
  }
  const filters = { ...emptyHotelFilters(), facilities: ["pool"] };
  const first = filterHotels(rows, filters, evaluation);
  rows[0].amenities = ["Swimming pool"];
  const next = filterHotels(rows, filters, evaluation);
  assert.equal(next.length, first.length + 1);
  assert.ok(next.includes(rows[0]));
});


test("facility evaluation is lazy and scans each reached rate once for multiple selections", () => {
  let reads = 0;
  const row = hotel("observed");
  Object.defineProperty(row, "amenities", { get() { reads++; return ["Outdoor pool", "Free Wi-Fi"]; } });
  const evaluation = { price: null };
  assert.deepEqual(filterHotels([row], emptyHotelFilters(), evaluation), [row]);
  assert.equal(reads, 0);
  assert.deepEqual(filterHotels([row], { ...emptyHotelFilters(), starRatings: [1], facilities: ["pool"] }, evaluation), []);
  assert.equal(reads, 0);
  assert.deepEqual(filterHotels([row], { ...emptyHotelFilters(), facilities: ["missing", "also-missing", "pool"] }, evaluation), [row]);
  assert.equal(reads, 1);
});

test("bounded facility reuse preserves combined predicates current FX and long uncached labels", () => {
  const rows = [hotel("a", { amenities: ["Pool", "Custom " + "x".repeat(262145)], totalPrice: 200 }), hotel("b", { amenities: ["Swimming pool"], totalPrice: 160, currency: "EUR" }), hotel("c", { amenities: ["Fitness center"], totalPrice: 400 })];
  const filters: ReturnType<typeof emptyHotelFilters> = { ...emptyHotelFilters(), facilities: ["pool", "fitness"], maximumPrice: 210, starRatings: [4], areas: ["le marais"], propertyTypes: ["hotel"] };
  for (const rates of [{ USD: 1, EUR: 0.8 }, { USD: 1, EUR: 0.5 }]) {
    const evaluation = buildHotelFilterOptions(rows, "Paris", rates);
    const expected = rows.filter(row => hotelMatchesFilters(row, filters, evaluation));
    assert.deepEqual(filterHotels(rows, filters, evaluation).map(row => row.id), expected.map(row => row.id));
  }
  const first = buildHotelFilterOptions(rows, "Paris", { USD: 1, EUR: 0.8 });
  const next = buildHotelFilterOptions(rows, "Paris", { USD: 1, EUR: 0.5 });
  assert.deepEqual(filterHotels(rows, filters, first).map(row => row.id), ["a", "b"]);
  assert.deepEqual(filterHotels(rows, filters, next).map(row => row.id), ["a"]);
});

test("facet cursor publishes the complete frozen Unicode cohort once and disposal preserves its result", () => {
  const rows = Array.from({ length: 257 }, (_, i) => Object.freeze(hotel(`cursor-${i}`, {
    neighbourhood: i % 3 ? `District ${i}, PARIS, ` : "École, Montréal",
    roomType: i % 2 ? `Independent İ Room ${i}` : "Deluxe king room",
    amenities: Object.freeze(["Free Wi-Fi", "Wi-Fi", "Outdoor pool", `Terrace—${i}`, "FULL BOARD", "I\u0307Σẞ"]) as unknown as string[],
    catalogueProfile: profile({
      travellerFeatures: Object.freeze(i % 2 ? ["Family Friendly", "family friendly"] : ["Quiet"]),
      accessibilityFeatures: Object.freeze(i % 3 ? ["Step-free access", "STEP-FREE ACCESS"] : ["Lift"]),
    }) as HotelResult["catalogueProfile"],
    currency: i % 2 ? "EUR" : "USD", totalPrice: 50 + i,
  })));
  Object.freeze(rows);
  const rates = Object.freeze({ USD: 1, EUR: 0.8 });
  const expected = buildHotelFilterOptions(rows, "Paris", rates);
  const work = createHotelFilterOptionsWork(rows, "Paris", rates);
  const first = work.step(1), second = work.step(1);
  assert.equal(first.done, false);
  assert.equal(second, first, "pending observations reuse one immutable object");
  assert.ok(Object.isFrozen(first));
  let result: ReturnType<typeof work.step> = second, turns = 2;
  while (!result.done) { result = work.step(7); assert.ok(++turns < 100000); }
  const actual = result.value;
  for (const key of ["areas", "propertyTypes", "roomTypes", "bedTypes", "meals", "cancellationPolicies", "facilities", "travellerFeatures", "accessibility", "starCounts"] as const)
    assert.deepEqual(actual[key], expected[key], key);
  assert.equal(actual.price?.maximum, expected.price?.maximum);
  for (const row of rows) assert.equal(actual.price?.valueForResult(row), expected.price?.valueForResult(row));
  assert.equal(work.step(1), result, "completed publication is stable");
  const serialized = JSON.stringify(actual);
  work.dispose(); work.dispose();
  assert.equal(JSON.stringify(actual), serialized, "cleanup cannot clear published arrays, counts or price metadata");
  assert.equal(actual.price?.valueForResult(rows[1]), expected.price?.valueForResult(rows[1]));
  assert.throws(() => work.step(1), /disposed/);
});

test("facet cursor charges long amenity collections incrementally and rejects invalid budgets without reads", () => {
  let reads = 0;
  const source = Array.from({ length: 2049 }, (_, i) => `Amenity ${i}`);
  const amenities = new Proxy(source, { get(target, key, receiver) {
    if (typeof key === "string" && /^\d+$/.test(key)) reads++;
    if (key === "join") throw new Error("cooperative work must not join the full amenity array");
    return Reflect.get(target, key, receiver);
  } });
  const rows = [hotel("nested", { amenities }), hotel("other", { amenities: ["Pool"] })];
  const work = createHotelFilterOptionsWork(rows, "Paris");
  for (const budget of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) assert.throws(() => work.step(budget), RangeError);
  assert.equal(reads, 0);
  let turns = 0;
  for (;;) {
    const before: number = reads;
    const next = work.step(1);
    assert.ok(reads - before <= 1, "one cursor operation must not scan a nested amenity collection");
    assert.ok(++turns < 100000);
    if (next.done) { assert.equal(next.value.facilities.length, source.length + 1); break; }
  }
  work.dispose();
  for (const consumed of [0, 1, 65, 4096]) {
    const cancelled = createHotelFilterOptionsWork(rows, "Paris");
    if (consumed) assert.equal(cancelled.step(consumed).done, false);
    const before: number = reads;
    cancelled.dispose();
    assert.throws(() => cancelled.step(1), /disposed/);
    assert.equal(reads, before, "cancelled work cannot read producer inventory");
  }
});
