import assert from "node:assert/strict";
import test from "node:test";
import { nativeTravelApiHarness } from "./testsupport/travelApiHarness";

const requestId = "e920ef92-db0f-4959-9262-1657fd404d23";
async function until(check: () => boolean) {
  for (let n = 0; n < 100 && !check(); n++) await Promise.resolve();
  assert.ok(check(), "expected preparation boundary must be reached");
}

test("native search separately measures session and visitor preparation before its transport timer", async () => {
  let releaseSession!: () => void, releaseVisitor!: () => void;
  const session = new Promise<void>(resolve => { releaseSession = resolve; });
  const visitor = new Promise<void>(resolve => { releaseVisitor = resolve; });
  const harness = nativeTravelApiHarness("android", "0.3.0", undefined, undefined, {
    beforeSessionRead: () => session,
    visitor: { headers: async () => { await visitor; return {}; }, trackingContext: () => null },
  });
  const work = harness.api.searchFlights({}, { requestId });
  await until(() => harness.diagnostics.some(event => event.stage === "session"));
  assert.equal(harness.calls.length, 0);
  assert.equal(harness.diagnostics.some(event => event.phase === "timer-start"), false);
  releaseSession();
  await until(() => harness.diagnostics.some(event => event.stage === "visitor-headers"));
  assert.equal(harness.calls.length, 0);
  releaseVisitor(); await work;
  const phases = harness.diagnostics.map(event => `${event.phase}:${event.stage ?? ""}`);
  assert.deepEqual(phases.slice(0,6), ["initiation:","preparation-start:session","preparation-complete:session","preparation-start:visitor-headers","preparation-complete:visitor-headers","timer-start:"]);
  assert.equal(harness.calls.length, 1);
  assert.doesNotMatch(JSON.stringify(harness.diagnostics), /test-user|test-session|Bearer|x-kt-visitor/);
});

for (const failedStage of ["session", "visitor-headers"] as const) {
  test(`a ${failedStage} preparation failure preserves the search and redacts the exception`, async () => {
    const harness = nativeTravelApiHarness("ios", "0.3.0", undefined, undefined, {
      beforeSessionRead: async () => { if (failedStage === "session") throw Error("private-secure-store-value"); },
      visitor: { headers: async () => { throw Error("private-visitor-token"); }, trackingContext: () => null },
    });
    const result = await harness.api.searchFlights({}, { requestId });
    assert.equal(result.status, "empty"); assert.equal(harness.calls.length, 1);
    const preparations = harness.diagnostics.filter(event => event.phase === "preparation-complete");
    assert.deepEqual(preparations.map(event => [event.stage, event.category]), failedStage === "session"
      ? [["session", "failed"]] : [["session", "success"], ["visitor-headers", "failed"]]);
    assert.doesNotMatch(JSON.stringify(harness.diagnostics), /private|token|secure-store/);
  });
}
