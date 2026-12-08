import assert from "node:assert/strict";
import test from "node:test";
import { priceAlertMatchesRecordedSearch, priceAlertSnapshotMatchesRecordedSearch, priceAlertVerificationSnapshot, readPriceAlertVerificationSnapshot } from "./priceAlertJourneyCorrelation";

const flight = {
  type: "FLIGHT", origin: "LOS", destination: "LHR", checkIn: null, checkOut: null,
  query: { departureDate: "2026-12-12", returnDate: "", tripType: "one-way", adults: 1, children: 0, infants: 0, currency: "USD" },
};
const alert = {
  type: "FLIGHT", origin: "LOS", destination: "LHR",
  query: { departureDate: "2026-12-12", returnDate: "", tripType: "one-way", adults: 1, children: 0, infants: 0, currency: "USD" },
};

test("Flight price alerts require exact product route and travel dates, not just matching cities", () => {
  assert.equal(priceAlertMatchesRecordedSearch(flight, alert), true);
  assert.equal(priceAlertMatchesRecordedSearch(flight, { ...alert, destination: "DXB" }), false);
  assert.equal(priceAlertMatchesRecordedSearch(flight, { ...alert, query: { ...alert.query, departureDate: "2026-12-13" } }), false);
  assert.equal(priceAlertMatchesRecordedSearch(flight, { ...alert, query: { ...alert.query, tripType: "round-trip" } }), false);
  assert.equal(priceAlertMatchesRecordedSearch({ ...flight, type: "HOTEL" }, alert), false);
  assert.equal(priceAlertMatchesRecordedSearch({ ...flight, query: { ...flight.query, currency: "EUR" } }, alert), true);
  assert.equal(priceAlertMatchesRecordedSearch({ ...flight, query: { ...flight.query, adults: 2 } }, alert), false);
  assert.equal(priceAlertMatchesRecordedSearch({ ...flight, query: { ...flight.query, legs: [{ origin: "LOS", destination: "DXB", departureDate: "2026-12-12" }] } }, alert), false);
});

test("Hotel price alerts require actual check-in and check-out dates", () => {
  const hotel = { type: "HOTEL", origin: null, destination: "Paris",
    checkIn: new Date("2026-12-12T00:00:00.000Z"), checkOut: new Date("2026-12-14T00:00:00.000Z"), query: { rooms: 1, guests: 2 } };
  const target = { type: "HOTEL", origin: null, destination: "Paris",
    query: { checkIn: "2026-12-12", checkOut: "2026-12-14", rooms: 1, guests: 2 } };
  assert.equal(priceAlertMatchesRecordedSearch(hotel, target), true);
  assert.equal(priceAlertMatchesRecordedSearch(hotel, { ...target, query: { ...target.query, checkOut: "2026-12-16" } }), false);
  assert.equal(priceAlertMatchesRecordedSearch({ ...hotel, query: { ...hotel.query, adults: 1, children: 1 } }, target), false);
  assert.equal(priceAlertMatchesRecordedSearch({ ...hotel, query: { ...hotel.query, petFriendly: true } }, target), false);
});

test("Car alerts require the same pickup/dropoff schedule, not only matching locations", () => {
  const car = { type: "CAR", origin: "CDG", destination: "CDG", checkIn: null, checkOut: null,
    query: { pickupDate: "2026-12-12", dropoffDate: "2026-12-14", pickupTime: "12:00", dropoffTime: "14:00", driverAge: "30" } };
  const target = { type: "CAR", origin: "CDG", destination: "CDG",
    query: { pickupDate: "2026-12-12", dropoffDate: "2026-12-14", pickupTime: "12:00", dropoffTime: "14:00", driverAge: "30" } };
  assert.equal(priceAlertMatchesRecordedSearch(car, target), true);
  assert.equal(priceAlertMatchesRecordedSearch(car, { ...target, query: { ...target.query, pickupTime: "09:00" } }), false);
  assert.equal(priceAlertMatchesRecordedSearch(car, { ...target, query: {} }), false);
});

test("the exact mutation retains only a criteria digest, result selector and frozen pricing", () => {
  const target = { type: "HOTEL", origin: null, destination: "Paris", mode: "TARGET", currency: "USD", targetPrice: 120,
    query: { destination: "Paris", checkIn: "2026-12-12", checkOut: "2026-12-14", guests: 2, rooms: 1,
      hotelId: "hotel-offer-11", hotelName: "Private Hotel Name", other: "Private payload" } };
  const snapshot = priceAlertVerificationSnapshot(target);
  assert.ok(snapshot);
  assert.deepEqual(snapshot.resultEvidence, { resultId: "hotel-offer-11" });
  assert.equal(snapshot.targetPrice, "120");
  assert.equal(snapshot.baselinePrice, null);
  assert.doesNotMatch(JSON.stringify(snapshot), /Paris|2026-12-12|Private|query/);
  assert.deepEqual(readPriceAlertVerificationSnapshot(snapshot), snapshot);
  assert.equal(readPriceAlertVerificationSnapshot({ ...snapshot, query: target.query }), null);
  assert.equal(priceAlertSnapshotMatchesRecordedSearch({ ...target, checkIn: new Date("2026-12-12"), checkOut: new Date("2026-12-14") }, snapshot), true);
  assert.equal(priceAlertVerificationSnapshot({ ...target, query: { ...target.query, hotelId: "https://example.invalid/secret" } }), null);
});
