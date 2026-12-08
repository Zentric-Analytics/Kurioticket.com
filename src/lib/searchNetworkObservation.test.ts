import assert from "node:assert/strict";
import test from "node:test";
import { createNetworkLocationObservation, createStoredNetworkLocationObservation, readNetworkLocationObservation } from "./networkLocationObservation";
import { recordedPackageStageIp, recordedPackageStageLocation, recordedSearchGeography, recordedSearchLocation, recordedSearchNetwork, searchNetworkMetadata, searchNetworkObservation, withPackageStageLocation } from "./searchNetworkObservation";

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
      assert.deepEqual(evidence(route, platform), { publicIp: "8.8.4.4", observedAt, ingress: "verified-render", observation: {
        version: 2, publicIp: "8.8.4.4", observedAt, ingress: "verified-render", countryCode: null, resolvedAt: null, source: null,
      } });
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

test("the legacy authenticated-edge policy retains the exact counted search IP without expanding stage retention", () => {
  const publicIp = "8.8.4.4";
  const ingress = "authenticated-edge" as const;
  const observation = createStoredNetworkLocationObservation({ countryCode: "NG", observedAt, publicIp, ingress,
    resolvedAt: "2026-11-25T12:00:01.000Z", source: "ipinfo-lite" })!;
  const evidence = { observedAt, observation, publicIp, ingress };
  const search = searchNetworkMetadata(evidence, true);
  assert.deepEqual(recordedSearchNetwork(search), { ipAddress: publicIp, countryCode: "NG" });
  const safe = recordedSearchGeography(search, { id: "search-one", environment: "staging" });
  assert.equal(safe.observation?.observedAt, observedAt);
  assert.equal(safe.ipReference?.id, "search-one");
  assert.doesNotMatch(JSON.stringify(safe), /8\.8\.4\.4/);
  const child = searchNetworkMetadata(evidence, false);
  assert.deepEqual(recordedSearchNetwork(child), { ipAddress: null, countryCode: "NG" });
  assert.equal(recordedSearchLocation(child)?.observedAt, observedAt);
  assert.doesNotMatch(JSON.stringify(child), /8\.8\.4\.4/);
});

test("verified Render addresses persist before country resolution only when retention is authorized", () => {
  const publicIp = "2001:4860:4860::8844";
  const ingress = "verified-render" as const;
  const observation = createStoredNetworkLocationObservation({ publicIp, ingress, observedAt, countryCode: null, resolvedAt: null, source: null })!;
  const render = { observedAt, observation, publicIp, ingress };
  const resolved = createStoredNetworkLocationObservation({ ...observation, countryCode: "NG", resolvedAt: "2026-11-25T12:00:01.000Z", source: "ipinfo-lite" })!;
  for (const countAsSearch of [true, false]) {
    const pending = searchNetworkMetadata(render, countAsSearch);
    assert.deepEqual(pending, { pendingNetworkObservationAt: observedAt });
    assert.equal(recordedSearchLocation(pending), null);
    const complete = searchNetworkMetadata({ ...render, observation: resolved }, countAsSearch);
    assert.deepEqual(recordedSearchNetwork(complete), { ipAddress: null, countryCode: "NG" });
    assert.equal(recordedSearchLocation(complete)?.observedAt, observedAt);
    assert.doesNotMatch(JSON.stringify(complete), /2001:4860/);
    const retained = searchNetworkMetadata(render, countAsSearch, true);
    assert.deepEqual(recordedSearchNetwork(retained), { ipAddress: publicIp, countryCode: null });
    assert.deepEqual(recordedSearchLocation(retained), readNetworkLocationObservation(observation));
    assert.doesNotMatch(JSON.stringify(recordedSearchGeography(retained, { id: "search-two" })), /2001:4860/);
  }
});

test("a recorded stage location must still belong to the selected component execution", () => {
  const component = { outcome: "empty", requestId: "stage-request", observedAtMs: Date.parse(observedAt) };
  const query = { packageComponents: { hotel: component } };
  const evidence = { observedAt, observation: location, publicIp: null, ingress: "authenticated-edge" as const };
  const capture = { product: "hotel" as const, captureId: "capture-id" };
  const recorded = withPackageStageLocation(query, capture, evidence);
  assert.deepEqual(recordedPackageStageLocation(recorded, "hotel"), readNetworkLocationObservation(location));
  assert.equal(recordedPackageStageLocation(recorded, "car"), null);
  assert.equal(recordedPackageStageLocation(withPackageStageLocation(recorded, capture), "hotel"), null);
  assert.equal(recordedPackageStageLocation({ ...recorded, packageComponents: { hotel: { ...component, observedAtMs: component.observedAtMs + 1 } } }, "hotel"), null);
  const publicIp = "8.8.4.4";
  const observation = createStoredNetworkLocationObservation({ publicIp, ingress: "verified-render", observedAt, countryCode: null, resolvedAt: null, source: null })!;
  const retained = withPackageStageLocation(query, capture, { observedAt, observation, publicIp, ingress: "verified-render" }, true);
  assert.equal(recordedPackageStageIp(retained, "hotel"), publicIp);
  assert.equal(recordedPackageStageIp({ ...retained, packageComponents: { hotel: { ...component, requestId: "superseded" } } }, "hotel"), null);
});
