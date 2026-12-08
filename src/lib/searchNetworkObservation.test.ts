import assert from "node:assert/strict";
import test from "node:test";
import { createNetworkLocationObservation } from "./networkLocationObservation";
import { recordedPackageStageLocation, recordedSearchLocation, recordedSearchNetwork, searchNetworkMetadata, searchNetworkObservation, withPackageStageLocation } from "./searchNetworkObservation";

const observedAt = "2026-11-25T12:00:00.000Z";
const location = createNetworkLocationObservation({ countryCode: "NG", city: "Lagos", observedAt, source: "edge" })!;

test("unverified request headers do not record search geography or addresses", () => {
  const request = new Request("https://kurioticket.test", { headers: {
    "cf-ipcountry": "NG", "cf-ipcity": "Lagos", "cf-connecting-ip": "8.8.4.4", "x-forwarded-for": "8.8.8.8",
  } });
  assert.equal(searchNetworkObservation(request, new Date(observedAt)).searchNetworkEvidence, undefined);
});

test("legacy search network parsing validates public IPv4 and IPv6 without inventing geography or time", () => {
  for (const ipAddress of ["8.8.4.4", "2001:4860:4860::8844"]) {
    const legacy = { searchNetwork: { ipAddress, countryCode: " ng ", city: "Unverified" } };
    assert.deepEqual(recordedSearchNetwork(legacy), { ipAddress, countryCode: "NG" });
    assert.equal(recordedSearchLocation(legacy), null);
  }
  for (const ipAddress of ["invalid", "10.1.2.3", "::1", "::ffff:192.168.0.2"]) {
    assert.deepEqual(recordedSearchNetwork({ searchNetwork: { ipAddress, countryCode: "ZZ" } }), { ipAddress: null, countryCode: null });
  }
});

test("geography is separate from the established private address field", () => {
  const evidence = { observedAt, observation: location, publicIp: "8.8.4.4" };
  const search = searchNetworkMetadata(evidence, true);
  assert.deepEqual(recordedSearchNetwork(search), { ipAddress: "8.8.4.4", countryCode: "NG" });
  assert.deepEqual(recordedSearchLocation(search), location);
  const child = searchNetworkMetadata({ ...evidence,
    observation: { ...location, privateIp: "8.8.4.4" } as typeof location,
  }, false);
  assert.deepEqual(recordedSearchNetwork(child), { ipAddress: null, countryCode: "NG" });
  assert.deepEqual(recordedSearchLocation(child), location);
  assert.doesNotMatch(JSON.stringify(child), /8\.8\.4\.4/);
});

test("a recorded stage location must still belong to the selected component execution", () => {
  const component = { outcome: "empty", requestId: "stage-request", observedAtMs: Date.parse(observedAt) };
  const query = { packageComponents: { hotel: component } };
  const evidence = { observedAt, observation: location, publicIp: "8.8.4.4" };
  const capture = { product: "hotel" as const, captureId: "capture-id" };
  const recorded = withPackageStageLocation(query, capture, evidence);
  assert.deepEqual(recordedPackageStageLocation(recorded, "hotel"), location);
  assert.equal(recordedPackageStageLocation(recorded, "car"), null);
  assert.equal(recordedPackageStageLocation(withPackageStageLocation(recorded, capture), "hotel"), null);
  assert.equal(recordedPackageStageLocation({ ...recorded, packageComponents: { hotel: { ...component, observedAtMs: component.observedAtMs + 1 } } }, "hotel"), null);
});
