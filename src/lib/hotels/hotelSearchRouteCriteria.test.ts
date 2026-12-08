import assert from "node:assert/strict";
import test from "node:test";
import { hotelSearchRouteCriteriaParams, readHotelPetFriendlyParam, readHotelRoomCompositionParam, writeHotelStayOccupancy } from "./hotelSearchRouteCriteria";

const composition = [{ adults: 1, children: 1 }, { adults: 2, children: 0 }];

test("Hotel route criteria round-trip without assuming values for absent or malformed options", () => {
  const params = new URLSearchParams(hotelSearchRouteCriteriaParams({ petFriendly: false, roomComposition: composition }));
  assert.equal(readHotelPetFriendlyParam(params.get("petFriendly")), false);
  assert.deepEqual(readHotelRoomCompositionParam(params.get("roomComposition")), composition);
  assert.equal(readHotelPetFriendlyParam(undefined), undefined);
  assert.equal(readHotelRoomCompositionParam(null), undefined);
  assert.equal(readHotelPetFriendlyParam("TRUE"), null);
  for (const invalid of ["null", "", "[]", '[{"adults":0,"children":1}]', " ".repeat(513)]) {
    assert.equal(readHotelRoomCompositionParam(invalid), null);
  }
  const malformedSelection = new URLSearchParams(hotelSearchRouteCriteriaParams({ petFriendly: null, roomComposition: null }));
  assert.equal(readHotelPetFriendlyParam(malformedSelection.get("petFriendly")), null);
  assert.equal(readHotelRoomCompositionParam(malformedSelection.get("roomComposition")), null);
});

test("Hotel Details date and room edits retain only the occupancy criteria they did not change", () => {
  const params = new URLSearchParams({ guests: "4", rooms: "2", adults: "3", children: "1", petFriendly: "true", roomComposition: JSON.stringify(composition) });
  writeHotelStayOccupancy(params, 4, 2);
  assert.equal(params.get("roomComposition"), JSON.stringify(composition));
  writeHotelStayOccupancy(params, 4, 3);
  assert.equal(params.get("roomComposition"), null);
  assert.equal(params.get("adults"), "3");
  assert.equal(params.get("children"), "1");
  writeHotelStayOccupancy(params, 5, 3);
  assert.equal(params.get("adults"), null);
  assert.equal(params.get("children"), null);
  assert.equal(params.get("petFriendly"), "true");
});
