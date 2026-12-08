import assert from "node:assert/strict";
import test from "node:test";
import { resolveMaxMindGeoIpLocationForRequest } from "./geo/maxmind";
import { createLocationLookupCache } from "./geo/locationLookupCache";
import {
  createNetworkLocationObservation, formatNetworkLocation, readNetworkLocationObservation,
} from "./networkLocationObservation";
import { getNetworkLocationEvidence, networkLocationCanEnrich, resolveNetworkLocation } from "./networkLocationResolution";

const observedAt = new Date("2026-01-01T12:00:00.000Z");
const edgeSecret = "fixture".repeat(5);
const locationSettings = {
  BOT_EDGE_SECRET: edgeSecret,
  GEOIP_PROVIDER: "maxmind",
  ADMIN_NETWORK_LOCATION_MAXMIND_ENABLED: "true",
  ADMIN_NETWORK_LOCATION_DIAGNOSTICS_ENABLED: "false",
  MAXMIND_GEOIP_ENABLED: "true",
  MAXMIND_ACCOUNT_ID: "fixture-account",
  MAXMIND_LICENSE_KEY: "fixture-license",
  IPINFO_TOKEN: "fixture-ipinfo",
};

function withSettings(restore: (fn: () => void) => void) {
  const previous = Object.fromEntries(Object.keys(locationSettings).map(key => [key, process.env[key]]));
  Object.assign(process.env, locationSettings);
  restore(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

function edgeRequest(ip: string, fields: Record<string, string> = {}) {
  return new Request("https://example.invalid/", { headers: {
    "x-kurioticket-edge-auth": edgeSecret, "x-kurioticket-edge-version": "1", "x-kurioticket-edge-ip": ip, ...fields,
  }});
}

function maxMindCity(country: string, city: string, code: string, region: string) {
  return { country: { iso_code: country }, city: { names: { en: city } },
    subdivisions: [{ iso_code: code, names: { en: region } }], location: { latitude: 6, longitude: 3 } };
}

test("formats the versioned record, retains an honest country fallback and validates stored fields", () => {
  const input = {
    countryCode: "ng", city: " Lagos ", subdivisionCode: "LA", subdivisionName: "Lagos State",
    observedAt: observedAt.toISOString(), source: "edge" as const,
  };
  const observation = createNetworkLocationObservation(input);
  assert.equal(observation?.subdivisionCode, "NG-LA");
  assert.equal(observation?.precision, "city");
  assert.equal(formatNetworkLocation(observation), "Lagos, Lagos State, Nigeria");
  assert.equal(formatNetworkLocation(createNetworkLocationObservation({ ...input, city: null, subdivisionName: null })), "Nigeria");
  assert.equal(formatNetworkLocation(createNetworkLocationObservation({ ...input, subdivisionName: "Lagos" })), "Lagos, Nigeria");
  assert.equal(formatNetworkLocation(createNetworkLocationObservation({ ...input, city: "<span>", subdivisionCode: "US-NY" })), "Nigeria");
  assert.equal(formatNetworkLocation(createNetworkLocationObservation({ ...input, city: null, subdivisionCode: "not a code" })), "Lagos State, Nigeria");
  assert.equal(readNetworkLocationObservation({ ...observation, observedAt: "2026-02-30T07:00:00.000Z" }), null);
  assert.equal(readNetworkLocationObservation({ ...observation, version: 8 }), null);
  assert.equal(readNetworkLocationObservation({ ...observation, precision: "country" }), null);
  assert.equal(readNetworkLocationObservation({ ...observation, resolvedAt: observedAt.toISOString() }), null);
});

test("takes authenticated edge geography with a public IPv4 or IPv6 address", t => {
  withSettings(fn => t.after(fn));
  for (const ip of ["8.8.4.4", "2001:4860:4860::8844"]) {
    const evidence = getNetworkLocationEvidence(edgeRequest(ip, {
      "x-kurioticket-edge-country": "CI", "x-kurioticket-edge-city": "Yamoussoukro",
      "x-kurioticket-edge-subdivision-code": "YM", "x-kurioticket-edge-subdivision-name": "Lacs",
      "cf-ipcity": "New York", "x-forwarded-for": "1.1.1.1", "cf-worker": "downstream-worker.example",
    }), observedAt);
    assert.equal(evidence.publicIp, ip);
    assert.equal(evidence.observation?.city, "Yamoussoukro");
    assert.equal(evidence.observation?.subdivisionCode, "CI-YM");
    assert.equal(evidence.observation?.observedAt, observedAt.toISOString());
  }
  const raw = new Request("https://example.invalid/", { headers: {
    "cf-connecting-ip": "8.8.8.8", "cf-ipcountry": "NG", "cf-ipcity": "Lagos",
  }});
  const invalid = [
    raw, edgeRequest("8.8.8.8", { "x-kurioticket-edge-country": "NG", "x-kurioticket-edge-auth": "untrusted" }),
    edgeRequest("", { "x-kurioticket-edge-country": "NG" }),
    ...["10.0.0.1", "::ffff:10.0.0.1", "bad IP", "127.0.0.1", "2606:4700::1, 1.1.1.1",
      "2a06:98c0:3600:0:0:0:0:103"].map(ip => edgeRequest(ip, { "x-kurioticket-edge-country": "NG" })),
  ];
  for (const request of invalid) {
    const evidence = getNetworkLocationEvidence(request, observedAt);
    assert.equal(evidence.observation, null);
    assert.equal(evidence.publicIp, null);
    assert.equal(networkLocationCanEnrich(evidence, { allowMaxMind: true, allowIpinfo: true }), false);
  }
});

test("keeps independently authenticated geography with no address and performs no IP lookup", async t => {
  withSettings(fn => t.after(fn));
  const url = "https://example.invalid/";
  const proof = {
    "x-kurioticket-edge-auth": edgeSecret, "x-kurioticket-edge-version": "1", "x-kurioticket-edge-geo-version": "1",
    "x-kurioticket-edge-country": "NG", "x-kurioticket-edge-subdivision-code": "NG-LA",
    "x-kurioticket-edge-subdivision-name": "Lagos%20State",
  };
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Addressless evidence must never trigger a provider request");
  });
  const providers = { allowMaxMind: true, allowIpinfo: true };
  const evidence = getNetworkLocationEvidence(new Request(url, { headers: proof }), observedAt);
  assert.equal(evidence.publicIp, null);
  assert.equal(networkLocationCanEnrich(evidence, providers), false);
  assert.equal(formatNetworkLocation(await resolveNetworkLocation(evidence, providers)), "Lagos State, Nigeria");
  const country = getNetworkLocationEvidence(new Request(url, { headers: {
    "x-kurioticket-edge-auth": edgeSecret, "x-kurioticket-edge-version": "1", "x-kurioticket-edge-geo-version": "1",
    "x-kurioticket-edge-country": "NG",
  }}), observedAt);
  assert.equal(formatNetworkLocation(await resolveNetworkLocation(country, providers)), "Nigeria");
  for (const headers of [
    { ...proof, "x-kurioticket-edge-geo-version": "2" },
    { ...proof, "x-kurioticket-edge-auth": "invalid" },
    { ...proof, "x-kurioticket-edge-ip": "10.0.0.1" },
  ]) {
    const rejected = getNetworkLocationEvidence(new Request(url, { headers }), observedAt);
    assert.equal(rejected.observation, null);
    assert.equal(rejected.publicIp, null);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test("enriches a verified country, retains agreeing details and declines conflicting combinations", async t => {
  withSettings(fn => t.after(fn));
  const maxMindResponses = new Map([
    ["8.8.8.8", maxMindCity("NG", "Lagos", "LA", "Lagos State")],
    ["1.1.1.1", maxMindCity("NG", "Abuja", "FC", "Federal Capital Territory")],
    ["9.9.9.9", maxMindCity("US", "New York", "NY", "New York")],
    ["4.2.2.2", maxMindCity("NG", "Lagos", "LA", "Lagos State")],
  ]);
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string) => {
    const url = new URL(input);
    assert.equal(url.host, "geoip.maxmind.com");
    const ip = decodeURIComponent(url.pathname.split("/").at(-1)!);
    calls.push(ip);
    return Response.json(maxMindResponses.get(ip));
  });
  const options = { allowMaxMind: true, allowIpinfo: true };
  const onlyCountry = getNetworkLocationEvidence(edgeRequest("8.8.8.8", { "x-kurioticket-edge-country": "NG" }), observedAt);
  assert.equal(networkLocationCanEnrich(onlyCountry, options), true);
  const enriched = await resolveNetworkLocation(onlyCountry, options);
  assert.equal(enriched?.source, "edge-maxmind");
  assert.equal(enriched?.observedAt, onlyCountry.observedAt);
  assert.ok(enriched?.resolvedAt);
  assert.equal(formatNetworkLocation(enriched), "Lagos, Lagos State, Nigeria");
  for (const ip of ["1.1.1.1", "9.9.9.9"]) {
    const edge = getNetworkLocationEvidence(edgeRequest(ip, { "x-kurioticket-edge-country": "NG", "x-kurioticket-edge-city": "Lagos" }), observedAt);
    assert.deepEqual(await resolveNetworkLocation(edge, options), edge.observation);
  }
  const sameCity = getNetworkLocationEvidence(edgeRequest("4.2.2.2", { "x-kurioticket-edge-country": "NG", "x-kurioticket-edge-city": "Lagos" }), observedAt);
  assert.equal(formatNetworkLocation(await resolveNetworkLocation(sameCity, options)), "Lagos, Lagos State, Nigeria");
  const complete = getNetworkLocationEvidence(edgeRequest("1.0.0.1", {
    "x-kurioticket-edge-country": "NG", "x-kurioticket-edge-city": "Lagos",
    "x-kurioticket-edge-subdivision-code": "LA", "x-kurioticket-edge-subdivision-name": "Lagos%20State",
  }), observedAt);
  assert.deepEqual(await resolveNetworkLocation(complete, options), complete.observation);
  assert.deepEqual(calls, ["8.8.8.8", "1.1.1.1", "9.9.9.9", "4.2.2.2"]);
});

test("uses the best coherent detail without combining an unconfirmed subdivision with a city", async t => {
  withSettings(fn => t.after(fn));
  const options = { allowMaxMind: true, allowIpinfo: true };
  t.mock.method(globalThis, "fetch", async (input: string) => {
    const endpoint = new URL(input);
    assert.equal(endpoint.host, "geoip.maxmind.com");
    const country = { country: { iso_code: "NG" } };
    if (endpoint.pathname.endsWith("/9.9.9.10")) {
      return Response.json({ ...country, city: { names: { en: "Lagos" } } });
    }
    return Response.json(maxMindCity("NG", "Abuja", "FC", "Federal Capital Territory"));
  });
  const fromRegion = (ip: string) => getNetworkLocationEvidence(edgeRequest(ip, {
    "x-kurioticket-edge-country": "NG", "x-kurioticket-edge-subdivision-code": "LA",
    "x-kurioticket-edge-subdivision-name": "Lagos%20State",
  }), observedAt);
  const city = await resolveNetworkLocation(fromRegion("9.9.9.10"), options);
  assert.equal(formatNetworkLocation(city), "Lagos, Nigeria");
  assert.equal(city?.subdivisionCode, null);
  const disputed = await resolveNetworkLocation(fromRegion("9.9.9.11"), options);
  assert.equal(formatNetworkLocation(disputed), "Lagos State, Nigeria");
  assert.equal(disputed?.source, "edge");
});

test("uses IPinfo Lite only for the exact accepted address and preserves the customer MaxMind contract", async t => {
  withSettings(fn => t.after(fn));
  process.env.ADMIN_NETWORK_LOCATION_MAXMIND_ENABLED = "false";
  const evidence = getNetworkLocationEvidence(edgeRequest("208.67.222.222"), observedAt);
  const options = { allowMaxMind: true, allowIpinfo: true };
  const hosts: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string) => {
    const url = new URL(input);
    hosts.push(url.host);
    assert.equal(decodeURIComponent(url.pathname.split("/").at(-1)!), "208.67.222.222");
    if (url.host === "api.ipinfo.io") return Response.json({ country_code: "NG", country: "Nigeria", city: "Ignored" });
    return Response.json({ registered_country: { iso_code: "NG" }, subdivisions: [{ iso_code: "LA", names: { en: "Lagos State" } }],
      city: { names: { en: "Lagos" } }, location: { latitude: 6, longitude: 3 } });
  });
  assert.equal(networkLocationCanEnrich(evidence, { allowMaxMind: true }), false);
  const country = await resolveNetworkLocation(evidence, options);
  assert.equal(country?.source, "ipinfo-lite");
  assert.equal(country?.city, null);
  assert.equal(country?.countryCode, "NG");
  const customer = await resolveMaxMindGeoIpLocationForRequest(new Request("https://example.invalid/", {
    headers: { "cf-connecting-ip": "208.67.222.222" },
  }));
  assert.equal(customer?.countryCode, "NG");
  assert.equal(customer?.region, "LA");
  assert.equal(customer?.latitude, 6);
  process.env.ADMIN_NETWORK_LOCATION_MAXMIND_ENABLED = "true";
  assert.equal(await resolveNetworkLocation(evidence, { allowMaxMind: true }), null,
    "MaxMind's address registration country is not the visitor's network geography");
  assert.deepEqual(hosts, ["api.ipinfo.io", "geoip.maxmind.com", "geoip.maxmind.com"]);
});

test("a failed MaxMind lookup retains trusted country or falls back to IPinfo for the same visitor", async t => {
  withSettings(fn => t.after(fn));
  const options = { allowMaxMind: true, allowIpinfo: true };
  const responses: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string) => {
    const endpoint = new URL(input);
    responses.push(endpoint.hostname + endpoint.pathname);
    if (endpoint.hostname === "geoip.maxmind.com") return new Response(null, { status: 503 });
    if (endpoint.pathname !== "/lite/208.67.220.220") return new Response(null, { status: 403 });
    return Response.json({ country_code: "US", country: "United States" });
  });
  const country = getNetworkLocationEvidence(edgeRequest("208.67.220.221", { "x-kurioticket-edge-country": "NG" }), observedAt);
  const withoutCountry = getNetworkLocationEvidence(edgeRequest("208.67.220.220"), observedAt);
  const neitherProvider = getNetworkLocationEvidence(edgeRequest("208.67.220.222"), observedAt);
  assert.deepEqual(await resolveNetworkLocation(country, options), country.observation);
  assert.equal((await resolveNetworkLocation(withoutCountry, options))?.countryCode, "US");
  assert.equal(await resolveNetworkLocation(neitherProvider, options), null);
  assert.deepEqual(responses, [
    "geoip.maxmind.com/geoip/v2.1/city/208.67.220.221",
    "geoip.maxmind.com/geoip/v2.1/city/208.67.220.220", "api.ipinfo.io/lite/208.67.220.220",
    "geoip.maxmind.com/geoip/v2.1/city/208.67.220.222", "api.ipinfo.io/lite/208.67.220.222",
  ]);
});

test("MaxMind rate limits and provider errors preserve earlier trusted country", async t => {
  withSettings(fn => t.after(fn));
  const options = { allowMaxMind: true, allowIpinfo: true };
  const first = getNetworkLocationEvidence(edgeRequest("198.41.0.4", { "x-kurioticket-edge-country": "NG" }), observedAt);
  const second = getNetworkLocationEvidence(edgeRequest("192.5.5.241", { "x-kurioticket-edge-country": "NG" }), observedAt);
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 429, headers: { "Retry-After": "20" } }));
  assert.deepEqual(await resolveNetworkLocation(first, options), first.observation);
  assert.deepEqual(await resolveNetworkLocation(second, options), second.observation);
  assert.equal(fetch.mock.callCount(), 1);
});

test("lookup cache normalizes IPv6, deduplicates in flight, expires entries and enforces a request budget", async () => {
  let now = 1000;
  const cache = createLocationLookupCache<string>({
    maxEntries: 2, maxPending: 1, maxRequests: 2, deadlineMs: 500,
    positiveTtlMs: () => 200, negativeTtlMs: 20, now: () => now,
  });
  let finish: () => void = () => {};
  let calls = 0;
  const lookup = async (ip: string) => {
    assert.equal(ip, "2001:4860:4860::8844");
    calls += 1;
    if (calls === 1) await new Promise<void>(resolve => { finish = resolve; });
    return { value: "NG", outcome: "success" } as const;
  };
  const first = cache("2001:4860:4860:0:0:0:0:8844", lookup);
  const second = cache("2001:4860:4860::8844", lookup);
  assert.equal(await cache("1.0.0.1", lookup), null, "one underlying outstanding call at a time");
  finish();
  assert.deepEqual(await Promise.all([first, second]), ["NG", "NG"]);
  assert.equal(await cache("2001:4860:4860::8844", lookup), "NG");
  assert.equal(calls, 1);
  now += 201;
  assert.equal(await cache("2001:4860:4860::8844", lookup), "NG");
  now += 201;
  assert.equal(await cache("2001:4860:4860::8844", lookup), null, "third dispatch in one budget window is declined");
  assert.equal(calls, 2);
  now += 60_000;
  assert.equal(await cache("2001:4860:4860::8844", lookup), "NG");
  assert.equal(calls, 3);
});

test("lookup deadline cancels optional work and the negative cache absorbs immediate retries", async () => {
  let calls = 0;
  let aborted = false;
  const cache = createLocationLookupCache<string>({
    maxEntries: 2, maxPending: 1, maxRequests: 2, deadlineMs: 10,
    positiveTtlMs: () => 200, negativeTtlMs: 500,
  });
  const waitForAbort = (_: string, signal: AbortSignal) => new Promise<never>((_resolve, reject) => {
    calls += 1;
    signal.addEventListener("abort", () => { aborted = true; reject(new Error("aborted")); }, { once: true });
  });
  assert.equal(await cache("1.0.0.1", waitForAbort), null);
  assert.equal(await cache("1.0.0.1", waitForAbort), null);
  assert.equal(aborted, true);
  assert.equal(calls, 1);
});
