import assert from "node:assert/strict";
import test from "node:test";
import { projectAccountSessionLocation } from "./accountSessionNetworkLocation";
import { createNetworkLocationObservation } from "./networkLocationObservation";

const observedAt = new Date("2026-12-08T12:30:00.000Z");
const observation = createNetworkLocationObservation({
  countryCode: "NG", city: "Ikeja", subdivisionName: "Lagos State", observedAt: observedAt.toISOString(), source: "edge",
});

test("account locations date only a validated structured observation with its matching storage timestamp", () => {
  assert.ok(observation);
  const row = { networkLocation: observation, networkLocationObservedAt: observedAt, locationLabel: "Lagos, Nigeria" };
  assert.deepEqual(projectAccountSessionLocation(row), {
    locationLabel: "Ikeja, Lagos State, Nigeria", locationObservedAt: observedAt,
  });
  const unavailable = { locationLabel: null, locationObservedAt: null };
  assert.deepEqual(projectAccountSessionLocation({ ...row, networkLocationObservedAt: new Date(+observedAt + 1000) }), unavailable);
  assert.deepEqual(projectAccountSessionLocation({ ...row, networkLocationObservedAt: null }), unavailable);
  assert.deepEqual(projectAccountSessionLocation({ ...row, networkLocation: { ...observation, precision: "unknown" } }), unavailable);
  assert.deepEqual(projectAccountSessionLocation({ ...row, networkLocation: null }), unavailable);
});

test("historical account labels keep their missing observation time", () => {
  assert.deepEqual(projectAccountSessionLocation({ locationLabel: " Lagos, Nigeria " }), {
    locationLabel: "Lagos, Nigeria", locationObservedAt: null,
  });
});
