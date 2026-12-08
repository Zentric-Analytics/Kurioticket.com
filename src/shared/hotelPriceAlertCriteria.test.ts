import assert from "node:assert/strict";
import test from "node:test";
import { copyHotelPriceAlertCriteria, hotelPriceAlertCriteriaKey, readHotelPriceAlertCriteria } from "./hotelPriceAlertCriteria";

const stay = { destination: "Fixture City", checkIn: "2027-01-05", checkOut: "2027-01-07", guests: 4, rooms: 2 };
const composition = [{ adults: 2, children: 1 }, { adults: 1, children: 0 }];
const family = { ...stay, adults: 3, children: 1, petFriendly: true, roomComposition: composition };

test("Hotel alert criteria preserve supplied evidence and omit unavailable legacy data", () => {
  assert.deepEqual(readHotelPriceAlertCriteria({ ...stay, hotelName: "Display only", destinationLocation: { selectionToken: "excluded" } }), stay);
  assert.deepEqual(readHotelPriceAlertCriteria(family), family);
  assert.deepEqual(copyHotelPriceAlertCriteria({ ...stay, adults: 4, children: 0, petFriendly: false }),
    { ...stay, adults: 4, children: 0, petFriendly: false });
  assert.notEqual(copyHotelPriceAlertCriteria(family).roomComposition, composition);
  const compositionOnly = { ...stay, petFriendly: true, roomComposition: composition };
  assert.deepEqual(readHotelPriceAlertCriteria(compositionOnly), compositionOnly);
  assert.equal(hotelPriceAlertCriteriaKey(compositionOnly), hotelPriceAlertCriteriaKey(family));
});

test("Hotel alert keys preserve legacy default semantics and distinguish exact ordered room and pet criteria", () => {
  const singleRoom = { ...stay, rooms: 1 };
  assert.equal(hotelPriceAlertCriteriaKey(singleRoom), hotelPriceAlertCriteriaKey({ ...singleRoom,
    adults: 4, children: 0, petFriendly: false, roomComposition: [{ adults: 4, children: 0 }] }));
  assert.notEqual(hotelPriceAlertCriteriaKey(stay), hotelPriceAlertCriteriaKey({ ...stay,
    roomComposition: [{ adults: 3, children: 0 }, { adults: 1, children: 0 }] }));
  assert.notEqual(hotelPriceAlertCriteriaKey(family), hotelPriceAlertCriteriaKey({ ...family, petFriendly: false }));
  assert.notEqual(hotelPriceAlertCriteriaKey(family), hotelPriceAlertCriteriaKey({ ...family, roomComposition: [...composition].reverse() }));
  assert.notEqual(hotelPriceAlertCriteriaKey(family), hotelPriceAlertCriteriaKey({ ...family, adults: 2, children: 2,
    roomComposition: [{ adults: 1, children: 1 }, { adults: 1, children: 1 }] }));
});

test("Hotel alert criteria reject inconsistent occupancy and malformed explicit selectors", () => {
  for (const invalid of [
    { adults: 4 }, { children: 0 }, { guests: 5 }, { rooms: 1 }, { roomComposition: null },
    { roomComposition: [{ adults: 3, children: 1 }, { adults: 0, children: 0 }] }, { petFriendly: "true" },
    { adults: "3" }, { checkOut: stay.checkIn }, { checkOut: "2027-02-31" },
  ]) assert.equal(readHotelPriceAlertCriteria({ ...family, ...invalid }), null, JSON.stringify(invalid));
});
