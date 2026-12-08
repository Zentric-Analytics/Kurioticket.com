import assert from "node:assert/strict";
import test from "node:test";
import { createActivityDiagnostics } from "./activityDiagnostics";

test("activity diagnostics emit only known categories with an independent outcome budget", () => {
  let now = 0;
  const entries: unknown[] = [];
  const diagnose = createActivityDiagnostics("native_journey", { now: () => now, report: entry => entries.push(entry) });

  const send = diagnose as (outcome: string, reason: string, data: unknown) => void;
  send("skipped", "unrecognized data", { requestId: "private request" });
  send("arbitrary outcome", "identity_unavailable", { userId: "private account" });
  send("skipped", "identity_unavailable", { visitorId: "private visitor" });
  assert.deepEqual(entries, [{ source: "native_journey", outcome: "skipped", reason: "identity_unavailable" }]);

  for (let index = 0; index < 10; index += 1) diagnose("skipped", "search_reference_unavailable");
  assert.equal(entries.length, 5);
  diagnose("unavailable", "storage_unavailable");
  assert.deepEqual(entries.at(-1), { source: "native_journey", outcome: "unavailable", reason: "storage_unavailable" });

  now = 60_000;
  diagnose("skipped", "identity_unavailable");
  diagnose("skipped", "result_reference_invalid");
  assert.equal(entries.length, 8);
  assert.deepEqual(entries.at(-1), { source: "native_journey", outcome: "skipped", reason: "result_reference_invalid" });
});

test("an unavailable diagnostics sink cannot interrupt activity delivery", () => {
  const diagnose = createActivityDiagnostics("journey_store", { report: () => { throw new Error("output unavailable"); } });
  assert.doesNotThrow(() => diagnose("persisted", "accepted"));
});
