import assert from "node:assert/strict";
import test from "node:test";
import { packageSearchStatus, readPackageSearchRecord } from "./packageSearchRecord";

test("older package records retain their combination without invented provider outcomes", () => {
  assert.deepEqual(readPackageSearchRecord({ mode: "hotel-flight-car", packageScope: "hotel_only" }), {
    combination: "Hotel + Flight + Car", staged: true, components: [],
  });
  assert.equal(readPackageSearchRecord({ mode: "unknown" }).combination, null);
});

test("package records distinguish zero results, a stage waiting to run and provider failure", () => {
  const record = readPackageSearchRecord({ mode: "hotel-flight-car", packageScope: "staged", packageComponents: {
    flight: { outcome: "empty", resultCount: 0 },
    hotel: { outcome: "not_run", resultCount: null },
    car: { outcome: "unavailable", resultCount: 0, providers: [
      { provider: "KAYAK", status: "failed", latencyMs: 174, errorReason: "provider_timeout" },
    ] },
  } });
  assert.deepEqual(record.components.map(part => [part.product, part.outcome, part.resultCount]), [
    ["hotel", "not_run", null], ["flight", "empty", 0], ["car", "unavailable", 0],
  ]);
  assert.equal(record.components[2].providers[0].errorReason, "provider_timeout");
  assert.equal(packageSearchStatus(record.components), "PARTIAL");
});
