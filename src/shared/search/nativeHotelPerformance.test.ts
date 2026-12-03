import assert from "node:assert/strict";
import test from "node:test";
import { createNativeHotelPerformance } from "./nativeHotelPerformance";

const id = "e920ef92-db0f-4959-9262-1657fd404d23";
function fixture(overrides: Record<string, unknown> = {}) {
  let now = 0; let tick = () => {}; let inactive = () => {}; let cancelled = 0; let unsubscribed = 0;
  const events: Record<string, unknown>[] = [];
  const model = createNativeHotelPerformance(id, {
    platform: "android", apiBaseUrl: "https://staging.kurioticket.com", active: true, operation: "request",
    now: () => now, sink: event => events.push(event),
    schedule: callback => { tick = callback; return () => { cancelled++; }; },
    subscribeInactive: callback => { inactive = callback; return () => { unsubscribed++; }; },
    ...overrides,
  });
  return { model, events, time: (value: number) => { now = value; }, tick: () => tick(), inactive: () => inactive(), cancelled: () => cancelled, unsubscribed: () => unsubscribed };
}

test("presentation work metrics retain fixed scalar privacy and unchanged per-stage limits", () => {
  const f = fixture();
  for (let i = 0; i < 20; i++) f.model.mark("work-progress", "hotel-presentation", {
    schedulerWaitMs: 12, maxSchedulerWaitMs: 4, jobOrdinal: 2, count: 10204,
    token: "private-token", rows: ["private-row"],
  } as never);
  assert.equal(f.events.length, 8);
  assert.equal(f.events[0].schedulerWaitMs, 12); assert.equal(f.events[0].maxSchedulerWaitMs, 4); assert.equal(f.events[0].jobOrdinal, 2);
  assert.doesNotMatch(JSON.stringify(f.events), /private-token|private-row/);
  f.model.mark("cooperative-complete", "hotel-presentation", { schedulerWaitMs: Infinity, maxSchedulerWaitMs: -1, jobOrdinal: NaN });
  assert.equal(f.events.at(-1)?.schedulerWaitMs, undefined); assert.equal(f.events.at(-1)?.jobOrdinal, undefined);
  f.model.dispose();
});

test("disabled surfaces execute work exactly once without touching diagnostic infrastructure", async () => {
  for (const override of [{ platform: "web" }, { apiBaseUrl: "https://kurioticket.com" }, { apiBaseUrl: "https://staging.kurioticket.com.evil" }, { active: false }, { operation: "private-value" }]) {
    let infrastructureCalls = 0;
    const fail = () => { infrastructureCalls++; throw Error("disabled diagnostics touched infrastructure"); };
    const f = fixture({ ...override, now: fail, sink: fail, schedule: fail, subscribeInactive: fail });
    let calls = 0; const value = {};
    assert.equal(f.model.evaluate("hotel-filter", 3, () => { calls++; return value; }), value);
    assert.equal(await f.model.prepare(async () => { calls++; return value; }), value);
    f.model.monitor("hotel-search")(); f.model.mark("handler-entry", "hotel-details"); f.model.dispose();
    assert.equal(calls, 2);
    assert.equal(infrastructureCalls, 0);
  }
});

test("clock and sink failures preserve result and exact original exceptions", async () => {
  const f = fixture({ now: () => { throw new Error("clock"); }, sink: () => { throw new Error("sink"); } });
  const expected = new Error("original"); const value = {};
  assert.equal(f.model.evaluate("hotel-sort", 1, () => value), value);
  assert.throws(() => f.model.evaluate("hotel-sort", 1, () => { throw expected; }), error => error === expected);
  await assert.rejects(f.model.prepare(async () => { throw expected; }), error => error === expected);
  assert.equal(await f.model.prepare(async () => value), value); f.model.dispose();
});

test("a blocked JS interval is observed even when stopped before its first callback", () => {
  const f = fixture(); const stop = f.model.monitor("session"); f.time(1250); stop(); stop();
  assert.equal(f.cancelled(), 1);
  assert.equal(f.events[0].maxEventLoopLagMs, 1000);
  assert.equal(f.events[0].sampleCount, 0);
  f.model.dispose(); assert.equal(f.unsubscribed(), 1);
});

test("abort, background, supersession and lifetime cancel bounded monitors", () => {
  const controller = new AbortController(); const aborted = fixture({ signal: controller.signal });
  aborted.model.monitor("hotel-search"); controller.abort(); assert.equal(aborted.cancelled(), 1);
  const background = fixture(); background.model.monitor("hotel-search"); background.inactive(); assert.equal(background.cancelled(), 1); assert.equal(background.unsubscribed(), 1);
  const superseded = fixture(); superseded.model.monitor("hotel-search"); superseded.model.dispose(); superseded.tick(); assert.equal(superseded.cancelled(), 1);
  const capped = fixture(); capped.model.monitor("hotel-search"); capped.time(60_000); capped.tick(); assert.equal(capped.cancelled(), 1); assert.equal(capped.events[0].category, "capped"); capped.model.dispose();
});

test("synchronous background notification cleans the newly returned subscription", () => {
  let removed = 0;
  const f = fixture({ subscribeInactive: (callback: () => void) => { callback(); return () => { removed++; }; } });
  f.model.monitor("session"); assert.equal(f.cancelled(), 1); assert.equal(removed, 1);
});

test("correlation is immutable across overlapping and delayed operations", () => {
  const first = fixture(); const stop = first.model.monitor("session");
  const events: Record<string, unknown>[] = [];
  const secondId = "e4cd32c7-fa37-4e07-85e4-ca4f2ac83e5e";
  const second = createNativeHotelPerformance(secondId, { platform: "ios", apiBaseUrl: "https://staging.kurioticket.com", active: true, operation: "details", sink: e => events.push(e) });
  second.mark("effect-entry", "hotel-details"); first.time(500); stop();
  assert.ok(first.events.every(e => e.requestId === id)); assert.ok(events.every(e => e.requestId === secondId));
  first.model.dispose(); second.dispose();
});

test("strict metadata and event budgets exclude arbitrary values", () => {
  const f = fixture();
  const metrics = { count: 3, durationMs: Infinity, category: "private-value", token: "private-token", url: "private-url" };
  for (let i = 0; i < 100; i++) f.model.mark("memo-evaluation", "hotel-filter", metrics as never);
  assert.equal(f.events.length, 8);
  f.model.mark("private-phase" as never, "session");
  f.model.mark("handler-entry", "private-stage" as never);
  assert.equal(f.events.length, 8);
  assert.doesNotMatch(JSON.stringify(f.events), /private|Infinity/);
  f.model.dispose();
});

test("cooperative completion exposes bounded numeric work metrics without payloads or invented timing", () => {
  const f = fixture();
  f.model.mark("cooperative-complete", "hotel-options", { count: 10204, workUnits: 350000, sliceCount: 900, maxSliceMs: 8.4, computationMs: 6040 });
  assert.equal(f.events[0].phase, "cooperative-complete"); assert.equal(f.events[0].maxSliceMs, 8.4);
  assert.equal(f.events[0].sliceCount, 900); assert.equal(f.events[0].computationMs, 6040);
  f.model.mark("cooperative-complete", "hotel-options", { workUnits: -1, maxSliceMs: Infinity, computationMs: NaN });
  assert.equal(f.events[1].maxSliceMs, undefined); assert.equal(f.events[1].computationMs, undefined); assert.equal(f.events[1].workUnits, undefined);
  for (let index = 0; index < 100; index++) f.model.mark("cooperative-complete", "hotel-options", { sliceCount: index });
  assert.equal(f.events.length, 8); f.model.dispose();
});

test("backwards and invalid clocks do not create invented scheduling delays", () => {
  const f = fixture(); const stop = f.model.monitor("session");
  f.time(-500); f.tick(); f.time(1000); f.tick(); f.time(NaN); stop();
  assert.equal(f.events[0].maxEventLoopLagMs, undefined); f.model.dispose();
});

test("mark/evaluate-only handles suppress background and aborted observations without subscriptions", () => {
  let active = true; let calls = 0; let subscriptions = 0;
  const controller = new AbortController();
  const f = fixture({ signal: controller.signal, isActive: () => active, subscribeInactive: () => { subscriptions++; return () => {}; } });
  f.model.mark("fetch-start", "hotel-details");
  active = false;
  assert.equal(f.model.evaluate("hotel-sort", 2, () => { calls++; return 42; }), 42);
  f.model.mark("response-received", "hotel-details");
  assert.equal(f.events.length, 1); assert.equal(calls, 1); assert.equal(subscriptions, 0);
  active = true; controller.abort();
  f.model.mark("state-publication", "hotel-details");
  assert.equal(f.model.evaluate("hotel-filter", 2, () => { calls++; return 43; }), 43);
  assert.equal(f.events.length, 1); assert.equal(calls, 2); f.model.dispose();
});
