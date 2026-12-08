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

test("the verified staging Render path captures requests for each travel product and customer platform without a Worker", t => {
  const staging = "https://staging.kurioticket.com";
  const config = { RENDER: "true", RENDER_SERVICE_ID: "srv-dabmo50jo6nc73881d60", TRAVEL_PROVIDER_MODE: "staging",
    NEXT_PUBLIC_APP_URL: staging, NEXTAUTH_URL: staging, ADMIN_NETWORK_LOCATION_RENDER_INGRESS_VERIFIED: "true", BOT_REQUIRE_EDGE: "false" };
  const previous = [...Object.keys(config), "BOT_EDGE_SECRET"].map(key => [key, process.env[key]] as const);
  t.after(() => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  Object.assign(process.env, config);
  delete process.env.BOT_EDGE_SECRET;
  const platforms: ReadonlyArray<Record<string, string>> = [
    { "sec-ch-ua-mobile": "?0" }, { "sec-ch-ua-mobile": "?1" }, { "x-mobile-platform": "ios" }, { "x-mobile-platform": "android" },
  ];
  const evidence = (route: string, platform: Record<string, string>) => searchNetworkObservation(new Request(staging + route, {
    method: "POST", headers: { "rndr-id": "render-search-fixture", "cf-connecting-ip": "8.8.4.4",
      "cf-ipcountry": "US", "x-forwarded-for": "1.1.1.1", ...platform },
  }), new Date(observedAt)).searchNetworkEvidence;
  for (const platform of platforms) {
    for (const route of ["/api/flights/search", "/api/hotels/search", "/api/cars/search", "/api/packages/search"]) {
      assert.deepEqual(evidence(route, platform), { publicIp: "8.8.4.4", observation: null, observedAt, ingress: "verified-render" });
    }
  }
  assert.equal(evidence("/api/mobile/v1/hotels/progressive", platforms[3])?.ingress, "verified-render");
  assert.equal(evidence("/api/flights/nearby-fare", platforms[0]), undefined);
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

test("verified Render addresses remain transient for counted and uncounted searches", () => {
  const render = { observedAt, observation: null, publicIp: "2001:4860:4860::8844", ingress: "verified-render" as const };
  const resolved = createNetworkLocationObservation({ countryCode: "NG", observedAt, resolvedAt: "2026-11-25T12:00:01.000Z", source: "ipinfo-lite" })!;
  for (const countAsSearch of [true, false]) {
    const pending = searchNetworkMetadata(render, countAsSearch);
    assert.deepEqual(pending, { pendingNetworkObservationAt: observedAt });
    assert.equal(recordedSearchLocation(pending), null);
    const complete = searchNetworkMetadata({ ...render, observation: resolved }, countAsSearch);
    assert.deepEqual(recordedSearchNetwork(complete), { ipAddress: null, countryCode: "NG" });
    assert.deepEqual(recordedSearchLocation(complete), resolved);
    assert.doesNotMatch(JSON.stringify(complete), /2001:4860/);
  }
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
