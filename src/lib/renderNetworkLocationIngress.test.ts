import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { formatNetworkLocation } from "./networkLocationObservation";
import { getNetworkLocationEvidence, networkLocationCanEnrich, resolveNetworkLocation } from "./networkLocationResolution";

const stagingOrigin = "https://staging.kurioticket.com";
const preSearchPath = "/api/identity/online-presence";
const observedAt = new Date("2026-10-01T04:00:00.000Z");
const stagingSettings = {
  ADMIN_NETWORK_LOCATION_RENDER_INGRESS_VERIFIED: "true",
  ADMIN_NETWORK_LOCATION_DIAGNOSTICS_ENABLED: undefined,
  BOT_EDGE_SECRET: undefined,
  BOT_REQUIRE_EDGE: undefined,
  BOT_TRUST_RENDER_WORKSPACE_INGRESS: undefined,
  GUEST_LIVE_RENDER_INGRESS_VERIFIED: undefined,
  RENDER: "true",
  RENDER_SERVICE_ID: "srv-dabmo50jo6nc73881d60",
  TRAVEL_PROVIDER_MODE: "staging",
  NEXT_PUBLIC_APP_URL: stagingOrigin,
  NEXTAUTH_URL: stagingOrigin,
  ADMIN_NETWORK_LOCATION_MAXMIND_ENABLED: "true",
  MAXMIND_GEOIP_ENABLED: "true",
  GEOIP_PROVIDER: "maxmind",
  MAXMIND_ACCOUNT_ID: "test-account",
  MAXMIND_LICENSE_KEY: "test-license",
  IPINFO_TOKEN: "test-token",
};

function applyEnvironment(settings: Record<string, string | undefined>) {
  for (const [name, value] of Object.entries(settings)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
}

function withStagingSettings(t: TestContext) {
  const previous = Object.fromEntries(Object.keys(stagingSettings).map(key => [key, process.env[key]]));
  applyEnvironment(stagingSettings);
  t.after(() => applyEnvironment(previous));
}

function stagingRequest(path = preSearchPath, init: RequestInit = {}, origin = stagingOrigin) {
  const headers = new Headers({ "rndr-id": "request-fixture", "cf-connecting-ip": "8.8.4.4" });
  if (init.headers) new Headers(init.headers).forEach((value, name) => headers.set(name, value));
  return new Request(origin + path, { method: "POST", ...init, headers });
}

test("eligible staging web, native, travel and handoff POSTs supply a visitor address without a Worker", t => {
  withStagingSettings(t);
  const allowed = [
    "/api/identity/online-presence", "/api/mobile/v1/presence", "/api/activity/page-views", "/api/flights/search",
    "/api/hotels/search", "/api/cars/search", "/api/packages/search", "/api/mobile/v1/hotels/progressive",
    "/api/redirect", "/api/cars/handoff",
  ];
  for (const path of allowed) {
    const evidence = getNetworkLocationEvidence(stagingRequest(path, { headers: {
      "cf-ipcountry": "US", "cf-ipcity": "Ignored", "cf-region": "Ignored",
      "x-real-ip": "1.1.1.1", "x-forwarded-for": "1.1.1.1",
    }}), observedAt);
    assert.deepEqual(evidence, {
      ingress: "verified-render", publicIp: "8.8.4.4", observedAt: observedAt.toISOString(), observation: null,
    }, path);
  }
  for (const origin of ["http://localhost:10000", "http://[::]:10000", "https://kurioticket-web-staging.onrender.com"]) {
    const request = stagingRequest(preSearchPath, { headers: { "cf-connecting-ip": "2001:4860:4860::8844" } }, origin);
    assert.equal(getNetworkLocationEvidence(request, observedAt).publicIp, "2001:4860:4860::8844", origin);
  }
});

test("the independent Render location gate is closed outside its exact staging scope", t => {
  withStagingSettings(t);
  const request = stagingRequest();
  const closed = [
    { ADMIN_NETWORK_LOCATION_RENDER_INGRESS_VERIFIED: undefined, GUEST_LIVE_RENDER_INGRESS_VERIFIED: "true" },
    { ADMIN_NETWORK_LOCATION_RENDER_INGRESS_VERIFIED: undefined, BOT_TRUST_RENDER_WORKSPACE_INGRESS: "true" },
    { RENDER: undefined }, { RENDER_SERVICE_ID: "srv-other" }, { TRAVEL_PROVIDER_MODE: "live" },
    { NEXT_PUBLIC_APP_URL: "https://kurioticket.com" }, { NEXTAUTH_URL: "https://kurioticket.com" },
    { BOT_REQUIRE_EDGE: "true" },
  ];
  for (const changed of closed) {
    applyEnvironment({ ...stagingSettings, ...changed });
    const evidence = getNetworkLocationEvidence(request, observedAt);
    assert.equal(evidence.publicIp, null, Object.keys(changed).join(" "));
  }
  applyEnvironment(stagingSettings);
  for (const unrelated of [
    stagingRequest("/api/health"), stagingRequest("/api/flights/nearby-fare"), stagingRequest("/api/identity/online-presence/extra"),
    stagingRequest(preSearchPath, { method: "GET" }), stagingRequest(preSearchPath, { method: "HEAD" }),
    stagingRequest(preSearchPath, {}, "https://kurioticket.com"), stagingRequest(preSearchPath, {}, "http://192.168.0.4:10000"),
    stagingRequest(preSearchPath, {}, "https://staging.kurioticket.com.other.example"),
  ]) {
    assert.equal(getNetworkLocationEvidence(unrelated, observedAt).publicIp, null);
  }
  const allowedLookingHeaders = { host: "staging.kurioticket.com", "x-forwarded-host": "staging.kurioticket.com", "x-forwarded-proto": "https" };
  assert.equal(getNetworkLocationEvidence(stagingRequest(preSearchPath, { headers: allowedLookingHeaders }, "https://other.example"), observedAt).publicIp, null);
});

test("the Render location fallback rejects unverified addresses and never downgrades Worker claims", t => {
  withStagingSettings(t);
  const rejectedHeaders: Record<string, string>[] = [
    { "rndr-id": "" }, { "rndr-id": "multiple, traces" },
    { "cf-connecting-ip": "", "x-forwarded-for": "8.8.4.4", "x-real-ip": "8.8.4.4" },
    { "cf-connecting-ip": "1.1.1.1, 8.8.4.4" }, { "cf-connecting-ip": "8.8.4.4:443" },
    { "cf-connecting-ip": "10.0.0.1" }, { "cf-connecting-ip": "::ffff:10.0.0.1" },
    { "cf-connecting-ip": "fc00::1" }, { "cf-connecting-ip": "IP not available" },
    { "cf-connecting-ip": "240.0.0.1" }, { "cf-connecting-ip": "2a06:98c0:3600:0:0:0:0:103" },
    { "cf-worker": "worker.example" }, { "x-kurioticket-edge-auth": "invalid" },
    { "x-kurioticket-edge-version": "1", "x-kurioticket-edge-country": "US" },
  ];
  for (const headers of rejectedHeaders) {
    const evidence = getNetworkLocationEvidence(stagingRequest(preSearchPath, { headers }), observedAt);
    assert.equal(evidence.publicIp, null, Object.keys(headers).join(" "));
    assert.equal(evidence.observation, null);
    assert.equal(evidence.ingress, undefined);
  }
  process.env.BOT_EDGE_SECRET = "offline-fixture-assertion-that-is-long-enough";
  const worker = {
    "x-kurioticket-edge-auth": process.env.BOT_EDGE_SECRET, "x-kurioticket-edge-version": "1",
    "x-kurioticket-edge-country": "NG", "x-kurioticket-edge-geo-version": "1",
  };
  const signed = getNetworkLocationEvidence(stagingRequest(preSearchPath, { headers: worker }), observedAt);
  assert.equal(signed.ingress, "authenticated-edge");
  assert.equal(signed.publicIp, null, "valid addressless geography does not borrow the Render address");
  assert.equal(signed.observation?.countryCode, "NG");
  const invalid = getNetworkLocationEvidence(stagingRequest(preSearchPath, { headers: { ...worker, "x-kurioticket-edge-ip": "10.0.0.1" } }), observedAt);
  assert.equal(invalid.publicIp, null, "a failed validly signed address claim does not borrow the proxy address");
  assert.equal(invalid.observation, null);
});

test("verified Render requests use City Plus, then strict IPinfo, and retain the captured time", async t => {
  withStagingSettings(t);
  let aborted = false;
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string, options: RequestInit) => {
    const endpoint = new URL(input);
    const ip = decodeURIComponent(endpoint.pathname.split("/").at(-1)!);
    calls.push(endpoint.host + "/" + ip);
    if (endpoint.host === "geoip.maxmind.com") {
      if (ip === "8.8.4.4") return Response.json({
        country: { iso_code: "NG" }, city: { names: { en: "Gbagada" } },
        subdivisions: [{ iso_code: "LA", names: { en: "Lagos State" } }],
      });
      if (ip === "1.0.0.1") return Response.json({ country: { iso_code: "NG" }, city: { names: "Malformed" },
        subdivisions: [{ iso_code: "LA", names: { en: "Lagos State" } }] });
      if (ip === "9.9.9.9") {
        return new Promise<never>((_resolve, reject) => options.signal?.addEventListener("abort", () => {
          aborted = true;
          reject(new Error("fixture deadline"));
        }, { once: true }));
      }
      if (ip === "208.67.220.223") return new Response(null, { status: 402 });
      return new Response(null, { status: 503 });
    }
    assert.equal(endpoint.host, "api.ipinfo.io");
    assert.equal(endpoint.search, "");
    assert.equal(new Headers(options.headers).get("Authorization"), "Bearer test-token");
    assert.equal(options.redirect, "error");
    return Response.json({ country_code: "NG" });
  });
  const options = { allowMaxMind: true, allowIpinfo: true };
  const evidence = (address: string) => getNetworkLocationEvidence(stagingRequest(preSearchPath, {
    headers: { "cf-connecting-ip": address, "cf-ipcountry": "US" },
  }), observedAt);
  const detailed = evidence("8.8.4.4");
  assert.equal(networkLocationCanEnrich(detailed, options), true);
  const city = await resolveNetworkLocation(detailed, options);
  assert.equal(formatNetworkLocation(city), "Gbagada, Lagos State, Nigeria");
  assert.equal(city?.source, "maxmind");
  assert.equal(city?.observedAt, observedAt.toISOString());
  assert.ok(city?.resolvedAt && city.resolvedAt >= city.observedAt);
  const partial = await resolveNetworkLocation(evidence("1.0.0.1"), options);
  assert.equal(formatNetworkLocation(partial), "Lagos State, Nigeria", "malformed city JSON cannot become a city label");
  for (const ip of ["9.9.9.9", "208.67.220.220"]) {
    const country = await resolveNetworkLocation(evidence(ip), options);
    assert.equal(country?.source, "ipinfo-lite");
    assert.equal(country?.observedAt, observedAt.toISOString());
    assert.equal(formatNetworkLocation(country), "Nigeria");
  }
  assert.equal(aborted, true);
  assert.equal(await resolveNetworkLocation(evidence("208.67.220.222"), { allowMaxMind: true }), null);
  for (const ip of ["208.67.220.223", "208.67.220.224"]) {
    assert.equal((await resolveNetworkLocation(evidence(ip), options))?.source, "ipinfo-lite");
  }
  assert.deepEqual(calls, [
    "geoip.maxmind.com/8.8.4.4", "geoip.maxmind.com/1.0.0.1",
    "geoip.maxmind.com/9.9.9.9", "api.ipinfo.io/9.9.9.9",
    "geoip.maxmind.com/208.67.220.220", "api.ipinfo.io/208.67.220.220",
    "geoip.maxmind.com/208.67.220.222",
    "geoip.maxmind.com/208.67.220.223", "api.ipinfo.io/208.67.220.223", "api.ipinfo.io/208.67.220.224",
  ]);
});
