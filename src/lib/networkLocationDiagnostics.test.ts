import assert from "node:assert/strict";
import test from "node:test";
import { recordNetworkLocationIngress } from "./networkLocationDiagnostics";

test("location diagnostics count only ingress classes and require opt-in", t => {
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
  assert.equal(report.mock.callCount(), 0);

  now += 60_000;
  recordNetworkLocationIngress("verified-render");
  assert.deepEqual(report.mock.calls[0].arguments, ["[admin-network-location]", {
    "ingress.verified-render": { count: 1, totalMs: 0, maxMs: 0 },
    "ingress.authenticated-edge": { count: 1, totalMs: 0, maxMs: 0 },
    "ingress.unavailable": { count: 1, totalMs: 0, maxMs: 0 },
  }]);
});
