import assert from "node:assert/strict";
import test from "node:test";
import { addCalendarDays, changeGuests, changeRooms, countLabel, defaultHotelDates, editedHotelStayParams, HOTEL_LIMITS, hotelDestinationLocation, hotelFormPartyCounts, hotelSearchOccupancyRoutePatch, hotelSearchParams, hotelSearchRouteParamPatch, initializeHotelForm, localDateFromIso, localIsoDate, updateHotelFormOccupancy, validateHotelForm } from "./hotelSearchModel";
import { buildSearchPlan } from "./travelSearchModel";

const now = new Date(2028, 0, 10, 23, 30);
test("empty and Explore route parameters initialize safely", () => {
  assert.deepEqual(initializeHotelForm({}, now).form, { destination: "", checkIn: "2028-01-24", checkOut: "2028-01-27", guests: 2, rooms: 1 });
  assert.equal(initializeHotelForm({ destination: ["Paris", "Bali"] }, now).form.destination, "Paris");
});
test("valid route state restores every field", () => assert.deepEqual(initializeHotelForm({ destination: "Paris", checkIn: "2028-02-01", checkOut: "2028-02-05", guests: "3", rooms: "2" }, now).form, { destination: "Paris", checkIn: "2028-02-01", checkOut: "2028-02-05", guests: 3, rooms: 2 }));
test("invalid incoming dates and counts use defaults without crashing", () => {
  const result = initializeHotelForm({ checkIn: "bad", checkOut: "2020-01-01", guests: "0", rooms: "10" }, now);
  assert.equal(result.form.guests, 2); assert.equal(result.form.rooms, 1); assert.ok(result.notice);
});
test("invalid recovered occupancy keeps valid Hotel context and uses safe count defaults", () => {
  const result = initializeHotelForm({ destination: "Paris", checkIn: "2028-02-01", checkOut: "2028-02-05", guests: "1", rooms: "2" }, now);
  assert.deepEqual(result.form, { destination: "Paris", checkIn: "2028-02-01", checkOut: "2028-02-05", guests: 2, rooms: 1 });
  assert.equal(result.notice, "Some search details were invalid, so safe defaults were used.");
});
test("local calendar helpers handle month, year and leap boundaries", () => {
  assert.equal(addCalendarDays("2028-02-28", 1), "2028-02-29");
  assert.equal(addCalendarDays("2027-12-31", 1), "2028-01-01");
  assert.equal(localIsoDate(new Date(2028, 0, 10, 1)), "2028-01-10");
  assert.equal(localDateFromIso("2028-02-30"), undefined);
  assert.deepEqual(defaultHotelDates(now), { checkIn: "2028-01-24", checkOut: "2028-01-27" });
});
test("validation covers destination, date, guest and room contract", () => {
  const valid = { destination: " Paris ", checkIn: "2028-01-10", checkOut: "2028-01-11", guests: 3, rooms: 2 };
  assert.deepEqual(validateHotelForm(valid, now), {});
  assert.ok(validateHotelForm({ ...valid, destination: "  " }, now).destination);
  assert.ok(validateHotelForm({ ...valid, checkIn: "2028-01-09" }, now).checkIn);
  assert.ok(validateHotelForm({ ...valid, checkOut: "2028-01-10" }, now).checkOut);
  assert.equal(validateHotelForm({ ...valid, guests: 0, rooms: 2 }, now).guests, "Choose between 1 and 12 guests.");
  assert.equal(validateHotelForm({ ...valid, guests: 13 }, now).guests, "Choose between 1 and 12 guests.");
  assert.equal(validateHotelForm({ ...valid, rooms: 7 }, now).rooms, "Choose between 1 and 6 rooms.");
  assert.equal(validateHotelForm({ ...valid, guests: 1, rooms: 2 }, now).rooms, "Choose no more rooms than guests.");
  assert.deepEqual(validateHotelForm({ ...valid, guests: 1, rooms: 1 }, now), {});
  assert.deepEqual(validateHotelForm({ ...valid, guests: 2, rooms: 2 }, now), {});
  assert.deepEqual(validateHotelForm({ ...valid, guests: 6, rooms: 6 }, now), {});
});
test("recovered invalid occupancy cannot reproduce the rejected Hotel results plan", () => {
  const recovered = { destination: "Paris", checkIn: "2028-02-01", checkOut: "2028-02-05", guests: "1", rooms: "2" };
  assert.ok(buildSearchPlan("hotel", recovered, now).error);
  const initialized = initializeHotelForm(recovered, now);
  assert.deepEqual(initialized.form, { destination: "Paris", checkIn: "2028-02-01", checkOut: "2028-02-05", guests: 2, rooms: 1 });
  assert.ok(initialized.notice);
  assert.deepEqual(validateHotelForm(initialized.form, now), {});
});
test("guest and room counters clamp independently to website limits", () => {
  const form = { destination: "Paris", checkIn: "2028-02-01", checkOut: "2028-02-02", guests: 3, rooms: 3 };
  assert.deepEqual(changeGuests(form, -20), { ...form, guests: 1 });
  assert.equal(changeGuests({ ...form, guests: 12 }, 50).guests, 12);
  assert.equal(changeRooms(form, 50).rooms, 6);
  assert.equal(changeRooms({ ...form, rooms: 1 }, -50).rooms, 1);
  assert.deepEqual(HOTEL_LIMITS, { guests: { min: 1, max: 12 }, rooms: { min: 1, max: 6 } });
});
test("labels pluralize and navigation serializes all current values", () => {
  assert.equal(countLabel(1, "room"), "1 room"); assert.equal(countLabel(2, "guest"), "2 guests");
  assert.deepEqual(hotelSearchParams({ destination: " Paris ", checkIn: "2028-02-01", checkOut: "2028-02-02", guests: 3, rooms: 2 }), { destination: "Paris", checkIn: "2028-02-01", checkOut: "2028-02-02", guests: "3", rooms: "2" });
});

test("date-only stay edits forward the original party and count edits clear the prior split on merged routes", () => {
  const roomComposition = [{ adults: 2, children: 0 }, { adults: 1, children: 2 }];
  const original = { adults: ["3"], children: "2", petFriendly: "false", roomComposition: JSON.stringify(roomComposition) };
  const next = { destination: "Paris", checkIn: "2028-02-07", checkOut: "2028-02-10", guests: 5, rooms: 2 };
  const datesOnly = editedHotelStayParams(next, { guests: 5, rooms: 2 }, original);
  assert.deepEqual(buildSearchPlan("hotel", datesOnly, now).plan?.payload, { ...next, adults: 3, children: 2, petFriendly: false, roomComposition });
  const changed = { ...next, guests: 6 };
  const countsOnly = editedHotelStayParams(changed, { guests: 5, rooms: 2 }, original);
  assert.deepEqual(buildSearchPlan("hotel", countsOnly, now).plan?.payload, { ...changed, petFriendly: false });
  const mergedDetail = { ...original, ...countsOnly, ...hotelSearchOccupancyRoutePatch(countsOnly) };
  assert.deepEqual(buildSearchPlan("hotel", mergedDetail, now).plan?.payload, { ...changed, petFriendly: false });
  assert.deepEqual(buildSearchPlan("hotel", { ...original, ...hotelSearchRouteParamPatch(countsOnly) }, now).plan?.payload, { ...changed, petFriendly: false });
});

test("Hotel Results guest picker keeps only a compatible ordered allocation and preserves optional omission", () => {
  const validRoute = { destination: "Paris", checkIn: "2028-02-07", checkOut: "2028-02-10", guests: "5", rooms: "2" };
  const roomComposition = [{ adults: 2, children: 0 }, { adults: 1, children: 2 }];
  const form = initializeHotelForm({ ...validRoute, roomComposition: JSON.stringify(roomComposition) }, now).form;
  assert.deepEqual(hotelFormPartyCounts(form), { adults: 3, children: 2 });
  const exact = updateHotelFormOccupancy(form, { adults: 3, children: 2, rooms: 2, petFriendly: false });
  assert.equal(exact.roomComposition, form.roomComposition);
  assert.deepEqual(hotelSearchParams(exact), { ...validRoute, roomComposition: JSON.stringify(roomComposition) });
  const changed = updateHotelFormOccupancy(form, { adults: 4, children: 1, rooms: 2, petFriendly: true });
  assert.equal(changed.roomComposition, undefined);
  assert.equal(hotelSearchRouteParamPatch(hotelSearchParams(changed)).roomComposition, "");
  assert.equal(updateHotelFormOccupancy(form, { adults: 3, children: 2, rooms: 3, petFriendly: false }).roomComposition, undefined);
});

test("Hotel parsing keeps independently specified numeric adults and children, including zero", () => {
  const base = { destination: "Paris", checkIn: "2028-02-07", checkOut: "2028-02-10", guests: "5", rooms: "2" };
  for (const party of [{ adults: "3" }, { children: "2" }, { children: "0" }, {}]) {
    const route = { ...base, ...party };
    assert.deepEqual(hotelSearchParams(initializeHotelForm(route, now).form), route);
    const plan = buildSearchPlan("hotel", route, now).plan;
    assert.ok(plan);
    assert.equal(plan.payload.adults, party.adults === undefined ? undefined : Number(party.adults));
    assert.equal(plan.payload.children, party.children === undefined ? undefined : Number(party.children));
  }
});
test("selected provider destination survives native hotel navigation", () => {
  const destinationLocation = JSON.stringify({ id: "hotel:tempe", kind: "city", primaryLabel: "Tempe", supportingLabel: "Arizona, United States", submittedValue: "Tempe, Arizona, United States", providerBindings: [], verification: "catalogue-only", selectionToken: "opaque-server-selection-token-123456789" });
  const form = initializeHotelForm({ destination: "Tempe, Arizona, United States", destinationLocation, checkIn: "2028-02-01", checkOut: "2028-02-02", guests: "1", rooms: "1" }, now).form;
  assert.equal(form.destinationLocation, destinationLocation);
  assert.equal(hotelSearchParams(form).destinationLocation, destinationLocation);
});
test("hotel destination selection only serializes a signed canonical target", () => {
  const suggestion = { id: "hotel:tempe", name: "Tempe", country: "United States", countryCode: "US", kind: "city" as const, searchValue: "Tempe, Arizona, United States", canonical: { id: "hotel:tempe", kind: "city" as const, primaryLabel: "Tempe", supportingLabel: "Arizona, United States", submittedValue: "Tempe, Arizona, United States", selectionToken: "opaque-server-selection-token-123456789", staticCoverage: { flights: "none", hotels: "exact", cars: "none", packages: "none" } as const, source: { catalog: "kurioticket" as const, datasetVersion: "test" } } };
  assert.equal(JSON.parse(hotelDestinationLocation(suggestion)!).id, "hotel:tempe");
  assert.equal(hotelDestinationLocation(suggestion, "Tempe"), undefined);
});
