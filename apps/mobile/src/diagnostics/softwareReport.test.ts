import assert from "node:assert/strict";
import test from "node:test";
import { configurePreviewSoftwareReader, createPreviewSoftwareReporter } from "./softwareReport";
import { getMobileConfig, getMobileHealth } from "../api/mobileApi";
import { nativeTravelApiHarness } from "../api/testsupport/travelApiHarness";
const origin = "https://staging.kurioticket.com";
const requestId = "e920ef92-db0f-4959-9262-1657fd404d23";
const artifact = { platform: "ios", runtime: "27981e57481f1ff4f79037bb8b38ad5f1ccd7739", updateId: "01a22fca-41a8-7aa5-a677-83e8dab9aa60", channel: "preview", nativeBuild: "62", buildSource: "ios-bundle", isEmbeddedLaunch: false };

test("software reader registration is lazy and health/production/unknown destinations never read SDK constants", () => {
  let reads = 0; const reporter = createPreviewSoftwareReporter();
  reporter.configure(() => { reads++; return artifact; }); assert.equal(reads, 0);
  for (const [path, url] of [["/api/mobile/v1/health", origin], ["/api/mobile/v1/config", "https://kurioticket.com"], ["/api/cars/search", "https://staging.kurioticket.com.evil.invalid"], ["/api/redirect", origin]]) assert.deepEqual(reporter.headers(path, url), {});
  assert.equal(reads, 0);
  const headers = reporter.headers("/api/mobile/v1/config", origin);
  assert.equal(reads, 1); assert.equal(headers["x-kt-software-update"], artifact.updateId);
  assert.equal(headers["x-kt-software-launch"], "ota");
});

test("missing modules/metadata and unknown raw embedded state remain unknown without inventing a build", () => {
  const reporter = createPreviewSoftwareReporter();
  assert.deepEqual(reporter.headers("/api/cars/search", origin), {});
  reporter.configure(() => { throw Error("private-native-module-value"); });
  assert.deepEqual(reporter.headers("/api/cars/search", origin), {});
  reporter.configure(() => ({ platform: "android", runtime: artifact.runtime, embedded: false, nativeBuildVersion: "53", applicationVersion: "0.3.0", isEmbeddedLaunch: undefined }));
  const headers = reporter.headers("/api/cars/search", origin);
  assert.equal(headers["x-kt-software-launch"], undefined); assert.equal(headers["x-kt-software-build"], undefined);
  assert.doesNotMatch(JSON.stringify(headers), /53|0\.3\.0|private/);
  reporter.configure(() => ({ ...artifact, platform: "web" }));
  assert.deepEqual(reporter.headers("/api/cars/search", origin), {});
});

test("existing bootstrap uses exactly its health/config requests; only config carries private artifact headers", async t => {
  const previous = process.env.EXPO_PUBLIC_API_BASE_URL;
  process.env.EXPO_PUBLIC_API_BASE_URL = origin;
  t.after(() => { if (previous === undefined) delete process.env.EXPO_PUBLIC_API_BASE_URL; else process.env.EXPO_PUBLIC_API_BASE_URL = previous; configurePreviewSoftwareReader(() => undefined); });
  let reads = 0; const calls: Array<{ url: string; init?: RequestInit }> = [];
  configurePreviewSoftwareReader(() => { reads++; return artifact; });
  const config = { data: { apiVersion: "v1", minimumSupportedAppVersion: null, latestAppVersion: null, maintenanceMode: false,
    features: { flights: true, hotels: false, cars: false, pushNotifications: false, socialAuthentication: true } } };
  const fetcher = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input); calls.push({ url, init });
    return Response.json(url.endsWith("/health") ? { data: { available: true, apiVersion: "v1" } } : config);
  };
  assert.equal((await getMobileHealth(fetcher)).ok, true); assert.equal(reads, 0);
  const result = await getMobileConfig(fetcher); assert.equal(result.ok, true); assert.equal(reads, 1);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].init?.headers, { Accept: "application/json" });
  assert.equal(new Headers(calls[1].init?.headers).get("x-kt-software-update"), artifact.updateId);
  assert.ok(calls.every(call => call.init?.method === "GET" && call.init?.signal));
  if (result.ok) assert.deepEqual(result.data, config);
});

test("artifact reporting preserves every search payload and all existing identity/authorization headers", async t => {
  t.after(() => configurePreviewSoftwareReader(() => undefined));
  for (const method of ["searchFlights", "searchHotels", "searchCars", "searchHotelsProgressive"] as const) {
    const body = { synthetic: "criteria" };
    const invoke = (h: ReturnType<typeof nativeTravelApiHarness>) => method === "searchHotelsProgressive"
      ? h.api[method](body, null, { requestId, sandboxDisplay: true }) : h.api[method](body, { requestId, sandboxDisplay: true });
    configurePreviewSoftwareReader(() => undefined);
    const baseline = nativeTravelApiHarness("android", "0.3.0"); await invoke(baseline);
    configurePreviewSoftwareReader(() => ({ ...artifact, platform: "android", nativeBuild: undefined }));
    const candidate = nativeTravelApiHarness("android", "0.3.0"); await invoke(candidate);
    assert.equal(candidate.calls.length, 1); assert.equal(candidate.calls[0].url, baseline.calls[0].url);
    assert.equal(candidate.calls[0].init.body, baseline.calls[0].init.body);
    const headers = new Headers(candidate.calls[0].init.headers);
    assert.equal(headers.get("x-kt-software-runtime"), artifact.runtime);
    for (const key of [...headers.keys()]) if (key.startsWith("x-kt-software-")) headers.delete(key);
    assert.deepEqual([...headers.entries()], [...new Headers(baseline.calls[0].init.headers).entries()]);
  }
});

test("throwing optional readers and production search destinations preserve normal transport", async t => {
  t.after(() => configurePreviewSoftwareReader(() => undefined));
  let reads = 0;
  configurePreviewSoftwareReader(() => { reads++; throw Error("private-runtime-value"); });
  const staging = nativeTravelApiHarness("ios", "0.3.0");
  assert.equal((await staging.api.searchFlights({}, { requestId })).status, "empty"); assert.equal(reads, 1);
  const production = nativeTravelApiHarness("android", "0.3.0", "https://kurioticket.com");
  assert.equal((await production.api.searchCars({}, { requestId })).status, "empty"); assert.equal(reads, 1);
  assert.ok([...new Headers(staging.calls[0].init.headers).keys()].every(key => !key.startsWith("x-kt-software-")));
});
