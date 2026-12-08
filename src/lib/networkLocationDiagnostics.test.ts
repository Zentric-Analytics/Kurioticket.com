import assert from "node:assert/strict";
import test from "node:test";
import { recordNetworkLocationAvailability, recordNetworkLocationIngress } from "./networkLocationDiagnostics";

test("location diagnostics report aggregate ingress and availability only after opt-in", t => {
  const enabled = process.env.ADMIN_NETWORK_LOCATION_DIAGNOSTICS_ENABLED;
  t.after(() => {
    if (enabled === undefined) delete process.env.ADMIN_NETWORK_LOCATION_DIAGNOSTICS_ENABLED;
    else process.env.ADMIN_NETWORK_LOCATION_DIAGNOSTICS_ENABLED = enabled;
  });
  let now = 100_000;
  t.mock.method(Date, "now", () => now);
  const report = t.mock.method(console, "info", () => undefined);

  delete process.env.ADMIN_NETWORK_LOCATION_DIAGNOSTICS_ENABLED;
  recordNetworkLocationIngress("verified-render");
  process.env.ADMIN_NETWORK_LOCATION_DIAGNOSTICS_ENABLED = "true";
  recordNetworkLocationIngress("verified-render");
  recordNetworkLocationIngress("authenticated-edge");
  recordNetworkLocationIngress("unavailable");
  const observation = {
    version: 2, publicIp: "8.8.8.8", countryCode: null, source: null, ingress: "verified-render",
    observedAt: "2026-01-01T00:00:00.000Z", resolvedAt: null,
  } as const;
  recordNetworkLocationAvailability("guest-page", "desktop_web", observation);
  recordNetworkLocationAvailability("guest-page", "desktop_web", {
    ...observation, countryCode: "NG", source: "ipinfo-lite", resolvedAt: observation.observedAt,
  });
  assert.equal(report.mock.callCount(), 0);

  now += 60_000;
  recordNetworkLocationIngress("verified-render");
  assert.deepEqual(report.mock.calls[0].arguments, ["[admin-network-location]", {
    "ingress.verified-render": { count: 1, totalMs: 0, maxMs: 0 },
    "ingress.authenticated-edge": { count: 1, totalMs: 0, maxMs: 0 },
    "ingress.unavailable": { count: 1, totalMs: 0, maxMs: 0 },
    "guest-page.desktop-web.observed.verified-render.ip-only": { count: 1, totalMs: 0, maxMs: 0 },
    "guest-page.desktop-web.observed.verified-render.country": { count: 1, totalMs: 0, maxMs: 0 },
  }]);
});
