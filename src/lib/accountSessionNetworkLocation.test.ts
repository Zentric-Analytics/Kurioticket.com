import assert from "node:assert/strict";
import test from "node:test";
import { accountSessionIpReference, projectAccountSessionLocation } from "./accountSessionNetworkLocation";
import { createNetworkLocationObservation, createStoredNetworkLocationObservation } from "./networkLocationObservation";

const observedAt = new Date("2026-12-08T12:30:00.000Z");
const observation = createNetworkLocationObservation({
  countryCode: "NG", city: "Ikeja", subdivisionName: "Lagos State", observedAt: observedAt.toISOString(), source: "edge",
});

test("account locations date only a validated structured observation with its matching storage timestamp", () => {
  assert.ok(observation);
  const row = { networkLocation: observation, networkLocationObservedAt: observedAt, locationLabel: "Lagos, Nigeria" };
  assert.deepEqual(projectAccountSessionLocation(row), {
    locationLabel: "Nigeria", locationObservedAt: observedAt,
  });
  const unavailable = { locationLabel: null, locationObservedAt: null };
  assert.deepEqual(projectAccountSessionLocation({ ...row, networkLocationObservedAt: new Date(+observedAt + 1000) }), unavailable);
  assert.deepEqual(projectAccountSessionLocation({ ...row, networkLocationObservedAt: null }), unavailable);
  assert.deepEqual(projectAccountSessionLocation({ ...row, networkLocation: { ...observation, precision: "unknown" } }), unavailable);
  assert.deepEqual(projectAccountSessionLocation({ ...row, networkLocation: null }), unavailable);
});

test("historical account labels keep their missing observation time", () => {
  assert.deepEqual(projectAccountSessionLocation({ locationLabel: " Nigeria " }), {
    locationLabel: "Nigeria", locationObservedAt: null,
  });
  assert.deepEqual(projectAccountSessionLocation({ locationLabel: "Lagos, Nigeria" }), {
    locationLabel: null, locationObservedAt: null,
  });
});

test("an IP-only session observation exposes a dated reference and no raw IP", () => {
  const ip = "2606:4700:4700::1111";
  const location = createStoredNetworkLocationObservation({ publicIp: ip, countryCode: null, observedAt: observedAt.toISOString(),
    resolvedAt: null, source: null, ingress: "verified-render" });
  const projection = projectAccountSessionLocation({ networkLocation: location, networkLocationObservedAt: observedAt });
  assert.equal(projection.locationLabel, null);
  assert.equal(projection.locationObservedAt, observedAt);
  assert.deepEqual(accountSessionIpReference("exact-session", projection), {
    kind: "account-session", id: "exact-session", observedAt: observedAt.toISOString(),
  });
  assert.ok(!JSON.stringify(projection).includes(ip));
  assert.equal(accountSessionIpReference("exact-session", projectAccountSessionLocation({
    networkLocation: location, networkLocationObservedAt: new Date(+observedAt + 1),
  })), undefined);
});
