import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { resolveMaxMindGeoIpLocationForRequest } from "./geo/maxmind";
import { createLocationLookupCache } from "./geo/locationLookupCache";
import {
  createNetworkLocationObservation,
  formatNetworkLocation,
  networkLocationForStorage,
  networkLocationRecordedIp,
  readNetworkLocationObservation,
  readStoredNetworkLocationObservation,
} from "./networkLocationObservation";
import { getNetworkLocationEvidence, networkLocationCanEnrich, resolveNetworkLocation } from "./networkLocationResolution";

const observedAt = new Date("2026-01-01T12:00:00.000Z");
const edgeSecret = "fixture".repeat(5);
const allowIpinfo = { allowIpinfo: true };

function withSettings(t: TestContext) {
  const locationSettings = {
    BOT_EDGE_SECRET: edgeSecret,
    GEOIP_PROVIDER: "maxmind",
    ADMIN_NETWORK_LOCATION_DIAGNOSTICS_ENABLED: "false",
    MAXMIND_GEOIP_ENABLED: "true",
    MAXMIND_ACCOUNT_ID: "fixture-account",
    MAXMIND_LICENSE_KEY: "fixture-license",
    IPINFO_TOKEN: "fixture-ipinfo",
  };
  const previous = Object.fromEntries(Object.keys(locationSettings).map(key => [key, process.env[key]]));
  Object.assign(process.env, locationSettings);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

function edgeRequest(ip: string | null, fields: Record<string, string> = {}) {
  return new Request("https://example.invalid/", { headers: {
    "x-kurioticket-edge-auth": edgeSecret,
    "x-kurioticket-edge-version": "1",
    ...(ip === null ? {} : { "x-kurioticket-edge-ip": ip }),
    ...fields,
  }});
}

test("keeps historical country and timestamp and redacts retired details in the public projection", () => {
  const observation = createNetworkLocationObservation({
    countryCode: "ng", city: " Lagos ", subdivisionCode: "LA", subdivisionName: "Lagos State",
    observedAt: observedAt.toISOString(), source: "edge",
  });
  assert.equal(readStoredNetworkLocationObservation(observation)?.version, 1);
  assert.equal(observation?.city, "Lagos");
  assert.equal(observation?.subdivisionCode, "NG-LA");
  assert.equal(readNetworkLocationObservation(observation)?.countryCode, "NG");
  assert.equal(formatNetworkLocation(observation), "Nigeria");
  assert.deepEqual(readNetworkLocationObservation(observation), {
    ...observation, city: null, subdivisionCode: null, subdivisionName: null, precision: "country",
  });
  assert.equal(networkLocationRecordedIp({ ...observation, publicIp: "8.8.4.4" }), null);
  assert.equal(readNetworkLocationObservation({ ...observation, observedAt: "2026-02-30T07:00:00.000Z" }), null);
  assert.equal(readNetworkLocationObservation({ ...observation, precision: "country" }), null);
});

test("captures and validates IPv4 and IPv6 independently of signed geography", t => {
  withSettings(t);
  for (const ip of ["8.8.4.4", "2001:4860:4860:0:0:0:0:8844"]) {
    const evidence = getNetworkLocationEvidence(edgeRequest(ip, {
      "x-kurioticket-edge-country": "CI", "x-kurioticket-edge-city": "Yamoussoukro",
      "cf-ipcountry": "US", "x-forwarded-for": "1.1.1.1", "cf-worker": "downstream-worker.example",
    }), observedAt);
    assert.deepEqual(evidence.observation, {
      version: 2, publicIp: ip, observedAt: observedAt.toISOString(), ingress: "authenticated-edge",
      countryCode: null, resolvedAt: null, source: null,
    });
    assert.equal(evidence.publicIp, ip);
    assert.equal(evidence.signedEdgeCountry, "CI");
    assert.equal(networkLocationRecordedIp(evidence.observation), ip);
    const projection = readNetworkLocationObservation(evidence.observation);
    assert.equal(Object.hasOwn(projection!, "publicIp"), false);
    assert.deepEqual(readNetworkLocationObservation(projection), projection);
    assert.equal(networkLocationRecordedIp(projection), null);
    assert.equal(networkLocationForStorage(evidence.observation, false), null);
    assert.deepEqual(networkLocationForStorage(evidence.observation, true), evidence.observation);
  }
  const raw = new Request("https://example.invalid/", { headers: {
    "cf-connecting-ip": "8.8.8.8", "cf-ipcountry": "NG", "cf-ipcity": "Lagos",
  }});
  const invalid = [
    raw, edgeRequest("8.8.8.8", { "x-kurioticket-edge-auth": "untrusted" }),
    edgeRequest("", { "x-kurioticket-edge-country": "NG" }),
    ...["10.0.0.1", "::ffff:10.0.0.1", "bad IP", "127.0.0.1", "2606:4700::1, 1.1.1.1",
      "2a06:98c0:3600:0:0:0:0:103"].map(ip => edgeRequest(ip, { "x-kurioticket-edge-country": "NG" })),
  ];
  for (const request of invalid) {
    const evidence = getNetworkLocationEvidence(request, observedAt);
    assert.equal(evidence.observation, null);
    assert.equal(evidence.publicIp, null);
    assert.equal(networkLocationCanEnrich(evidence, allowIpinfo), false);
  }
  const good = getNetworkLocationEvidence(edgeRequest("8.8.8.8"), observedAt);
  for (const bad of [
    { ...good.observation, publicIp: "10.0.0.1" }, { ...good.observation, publicIp: "8.8.8.8:443" },
    { ...good.observation, publicIp: "2001:db8::1" }, { ...good.observation, version: 8 },
    { ...good.observation, countryCode: "US" }, { ...good.observation, source: "maxmind" },
  ]) {
    assert.equal(readStoredNetworkLocationObservation(bad), null);
    assert.equal(readNetworkLocationObservation(bad), null);
  }
});

test("keeps independently authenticated addressless country without an IP lookup", async t => {
  withSettings(t);
  const proof = {
    "x-kurioticket-edge-geo-version": "1", "x-kurioticket-edge-country": "NG",
    "x-kurioticket-edge-subdivision-name": "Lagos%20State",
  };
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Addressless evidence must never trigger a provider request");
  });
  const evidence = getNetworkLocationEvidence(edgeRequest(null, proof), observedAt);
  assert.equal(evidence.publicIp, null);
  assert.equal(evidence.signedEdgeCountry, undefined);
  assert.equal(evidence.observation?.version, 1);
  assert.equal(networkLocationCanEnrich(evidence, allowIpinfo), false);
  assert.equal(formatNetworkLocation(await resolveNetworkLocation(evidence, allowIpinfo)), "Nigeria");
  for (const request of [
    edgeRequest(null, { ...proof, "x-kurioticket-edge-geo-version": "2" }),
    edgeRequest(null, { ...proof, "x-kurioticket-edge-auth": "invalid" }),
    edgeRequest("10.0.0.1", proof),
  ]) {
    const rejected = getNetworkLocationEvidence(request, observedAt);
    assert.equal(rejected.observation, null);
    assert.equal(rejected.publicIp, null);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test("dispatches only strict IPinfo for exact accepted addresses and retains independently observed timestamps", async t => {
  withSettings(t);
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
    const url = new URL(input);
    assert.equal(url.host, "api.ipinfo.io");
    assert.equal(url.search, "");
    assert.equal(new Headers(init.headers).get("authorization"), "Bearer fixture-ipinfo");
    assert.equal(init.redirect, "error");
    const ip = decodeURIComponent(url.pathname.split("/").at(-1)!);
    requests.push(ip);
    switch (ip) {
      case "1.1.1.1": return Response.json({ country_code: "NG", ip, city: "Ignored" });
      case "2001:4860:4860::8844": return Response.json({ country_code: "GB", ip: "2001:4860:4860:0000:0000:0000:0000:8844" });
      default: throw new Error("Unexpected lookup address");
    }
  });
  const one = getNetworkLocationEvidence(edgeRequest("1.1.1.1", { "x-kurioticket-edge-country": "US" }), observedAt);
  const two = getNetworkLocationEvidence(edgeRequest("2001:4860:4860:0:0:0:0:8844"), new Date(+observedAt + 1000));
  assert.equal(networkLocationCanEnrich(one, allowIpinfo), true);
  assert.deepEqual(await resolveNetworkLocation(one), one.observation);
  for (const malformed of [{ ...one, publicIp: "1.0.0.1" }, { ...one, observedAt: two.observedAt },
    { ...one, ingress: "verified-render" as const }]) {
    assert.equal(await resolveNetworkLocation(malformed, allowIpinfo), null);
  }
  for (const [evidence, countryCode] of [[one, "NG"], [two, "GB"]] as const) {
    const country = await resolveNetworkLocation(evidence, allowIpinfo);
    assert.equal(country?.version, 2);
    assert.equal(country?.countryCode, countryCode);
    assert.equal(country?.source, "ipinfo-lite");
    assert.equal(country?.observedAt, evidence.observedAt);
    assert.equal(networkLocationRecordedIp(country), evidence.publicIp);
    assert.ok(country?.resolvedAt && country.resolvedAt >= evidence.observedAt);
    const withoutIp = networkLocationForStorage(country, false);
    assert.equal(withoutIp?.version, 1);
    assert.equal(withoutIp?.countryCode, countryCode);
    assert.equal(withoutIp?.observedAt, evidence.observedAt);
    assert.equal(withoutIp?.resolvedAt, country.resolvedAt);
    assert.equal(networkLocationRecordedIp(withoutIp), null);
  }
  assert.equal((await resolveNetworkLocation(one, allowIpinfo))?.countryCode, "NG");
  assert.deepEqual(requests, ["1.1.1.1", "2001:4860:4860::8844"]);
});

test("IPinfo rejection, an address mismatch and timeout preserve only the exact initial IP", async t => {
  withSettings(t);
  const calls: string[] = [];
  let aborted = false;
  t.mock.method(console, "warn", () => undefined);
  t.mock.method(globalThis, "fetch", async (input: string, options: RequestInit) => {
    const endpoint = new URL(input);
    calls.push(endpoint.host + endpoint.pathname);
    if (endpoint.pathname.endsWith("/9.9.9.9")) return new Promise<never>((_, reject) => {
      options.signal?.addEventListener("abort", () => {
        aborted = true;
        reject(new DOMException("synthetic deadline", "AbortError"));
      }, { once: true });
    });
    if (endpoint.pathname.endsWith("/208.67.220.220")) return Response.json({ country_code: "NG", ip: "1.1.1.1" });
    return new Response(null, { status: 403 });
  });
  for (const ip of ["8.8.8.8", "208.67.220.220", "9.9.9.9"]) {
    const evidence = getNetworkLocationEvidence(edgeRequest(ip, { "x-kurioticket-edge-country": "US" }), observedAt);
    assert.deepEqual(await resolveNetworkLocation(evidence, allowIpinfo), evidence.observation);
    assert.deepEqual(await resolveNetworkLocation(evidence, allowIpinfo), evidence.observation);
    assert.equal(networkLocationRecordedIp(evidence.observation), ip);
    assert.equal(evidence.observation?.countryCode, null);
  }
  assert.equal(aborted, true);
  assert.deepEqual(calls, ["api.ipinfo.io/lite/8.8.8.8", "api.ipinfo.io/lite/208.67.220.220", "api.ipinfo.io/lite/9.9.9.9"]);
});

test("existing customer MaxMind flight-origin normalization and caching remain available", async t => {
  withSettings(t);
  const fetch = t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
    assert.equal(input, "https://geoip.maxmind.com/geoip/v2.1/city/208.67.222.222");
    assert.match(new Headers(init.headers).get("authorization")!, /^Basic /);
    return Response.json({ registered_country: { iso_code: "NG" }, subdivisions: [{ iso_code: "LA", names: { en: "Lagos State" } }],
      city: { names: { en: "Lagos" } }, location: { latitude: 6, longitude: 3 } });
  });
  const request = new Request("https://example.invalid/", { headers: { "cf-connecting-ip": "208.67.222.222" } });
  const customer = await resolveMaxMindGeoIpLocationForRequest(request);
  assert.equal(customer?.countryCode, "NG");
  assert.equal(customer?.region, "LA");
  assert.equal(customer?.city, "Lagos");
  assert.equal(customer?.latitude, 6);
  assert.deepEqual(await resolveMaxMindGeoIpLocationForRequest(request), customer);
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
