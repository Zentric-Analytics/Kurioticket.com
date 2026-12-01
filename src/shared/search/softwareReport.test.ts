import assert from "node:assert/strict";
import test from "node:test";
import { isPreviewSoftwareDestination, nativeSoftwareReportHeaders, normalizeReportedNativeSoftware, parseNativeSoftwareReport } from "./diagnostics";
const id = "01a22fca-41a8-7aa5-a677-83e8dab9aa60";
const runtime = "27981e57481f1ff4f79037bb8b38ad5f1ccd7739";

test("software artifact reports round-trip only the fixed allowlist and retain opaque runtime case", () => {
  const input = { platform: "ios", runtime: runtime.toUpperCase(), updateId: id.toUpperCase(), nativeBuild: "62", buildSource: "ios-bundle", channel: "preview", launch: "ota",
    projectId: "private-project", apiBaseUrl: "https://private.invalid", password: "private-secret", accountId: "private-account", version: "9.9.9" };
  const report = parseNativeSoftwareReport(new Headers(nativeSoftwareReportHeaders(input)));
  assert.deepEqual(report, { trust: "client-reported", platform: "ios", runtime: runtime.toUpperCase(), updateId: id, nativeBuild: "62", buildSource: "ios-bundle", channel: "preview", launch: "ota" });
  assert.doesNotMatch(JSON.stringify(report), /private|9\.9\.9/);
  assert.equal(normalizeReportedNativeSoftware({ platform: "ios", runtime: "production-0.3.2" })?.runtime, "production-0.3.2");
});

test("unknown launch and missing binary build stay absent, including OTA-owned version fields", () => {
  for (const platform of ["ios", "android"]) {
    const report = normalizeReportedNativeSoftware({ platform, runtime, nativeBuild: "53", appVersion: "0.3.0", android: { versionCode: 53 }, embedded: false });
    assert.equal(report?.nativeBuild, undefined); assert.equal(report?.launch, undefined);
  }
  assert.equal(normalizeReportedNativeSoftware({ platform: "ios", runtime, launch: "ota" })?.launch, undefined);
  assert.equal(normalizeReportedNativeSoftware({ platform: "ios", runtime, launch: "embedded" })?.launch, "embedded");
  for (const nativeBuild of ["0", "1.2", "unavailable", "https://private.invalid", "1".repeat(10)]) {
    assert.equal(normalizeReportedNativeSoftware({ platform: "ios", runtime, nativeBuild, buildSource: "ios-bundle" })?.nativeBuild, undefined);
  }
});

test("invalid fields, header duplicates, oversized reports and throwing readers are omitted safely", () => {
  assert.deepEqual(nativeSoftwareReportHeaders({ platform: "android", runtime: "unavailable", updateId: "private-token", channel: "arbitrary" }), {});
  assert.equal(parseNativeSoftwareReport(new Headers({ "x-kt-software-report": "1, 1", "x-kt-software-platform": "ios", "x-kt-software-runtime": runtime })), undefined);
  assert.equal(parseNativeSoftwareReport(new Headers({ "x-kt-software-report": "1", "x-kt-software-platform": "ios", "x-kt-software-runtime": "x".repeat(129) })), undefined);
  const excessive = new Headers({ "x-kt-software-report": "1" });
  for (const field of ["platform", "runtime", "update", "build", "build-source", "channel", "launch"]) excessive.set(`x-kt-software-${field}`, "x".repeat(128));
  assert.equal(parseNativeSoftwareReport(excessive), undefined);
  assert.equal(parseNativeSoftwareReport({ get() { throw Error("private-reader"); } }), undefined);
  let reads = 0;
  const input = { platform: "ios", get runtime() { reads++; return runtime; }, get password() { throw Error("must not read extras"); } };
  assert.equal(normalizeReportedNativeSoftware(input)?.runtime, runtime); assert.equal(reads, 1);
});

test("client reporting is restricted to exact staging config/search destinations", () => {
  for (const path of ["/api/mobile/v1/config", "/api/flights/search", "/api/hotels/search", "/api/cars/search", "/api/mobile/v1/hotels/progressive"]) {
    assert.equal(isPreviewSoftwareDestination(path, "https://staging.kurioticket.com"), true);
    for (const origin of ["https://kurioticket.com", "https://staging.kurioticket.com.evil.invalid", "https://user:password@staging.kurioticket.com", "https://staging.kurioticket.com/path", "http://staging.kurioticket.com"]) assert.equal(isPreviewSoftwareDestination(path, origin), false);
  }
  for (const path of ["/api/mobile/v1/health", "/api/redirect", "/api/journey/events", "/api/flights/details", "/api/mobile/v1/config?private=1"]) assert.equal(isPreviewSoftwareDestination(path, "https://staging.kurioticket.com"), false);
});
