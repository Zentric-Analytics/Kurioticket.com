import assert from "node:assert/strict";
import test from "node:test";
import { createHotelWorkProbeController, type HotelProbeOwner, type HotelProbeState } from "./hotelWorkProbeController";
const grant = { data: { allowed: true, version: 1, fixtureCounts: [3710, 10204], maximumRunMs: 60000 } };
function fixture() {
  let time = 0, revision = 0, foreground = true, eligible = true;
  let owner: HotelProbeOwner | null = { id: "test-admin", token: "fixture-only" };
  let authorize: (owner: HotelProbeOwner, signal: AbortSignal) => Promise<unknown> = async () => grant;
  const events: HotelProbeState[] = [], timers = new Set<() => void>();
  let calls = 0;
  const controller = createHotelWorkProbeController({ eligible: () => eligible, foreground: () => foreground,
    revision: () => revision, readOwner: async () => owner, now: () => time,
    authorize: (identity, signal) => { calls++; return authorize(identity, signal); },
    schedule(callback, delay) { assert.equal(delay, 60000); timers.add(callback); return () => { timers.delete(callback); }; },
    publish: state => events.push(state) });
  return { controller, events, timers, calls: () => calls,
    time(value: number) { time = value; }, account(value: HotelProbeOwner | null) { owner = value; revision++; },
    foreground(value: boolean) { foreground = value; }, eligible(value: boolean) { eligible = value; },
    authorize(value: typeof authorize) { authorize = value; } };
}

test("probe permits one fixed workload only after fresh authorization and releases watchdog on completion", async () => {
  const f = fixture();
  assert.equal(await f.controller.start(3710), true);
  assert.equal(await f.controller.start(10204), false); assert.equal(f.calls(), 1);
  assert.equal(f.events.at(-1)?.phase, "running");
  f.controller.complete(f.events.at(-1)!.runId, true);
  assert.equal(f.events.at(-1)?.outcome, "complete"); assert.equal(f.timers.size, 0);
  assert.equal(await f.controller.start(10204), true); assert.equal(f.calls(), 2);
  f.controller.dispose(); assert.equal(f.timers.size, 0);
  assert.ok(f.events.every(Object.isFrozen));
  assert.doesNotMatch(JSON.stringify(f.events), /test-admin|fixture-only/);
});

test("stale gate response after account replacement cannot mount work", async () => {
  const f = fixture(); let resolve!: (value: unknown) => void;
  f.authorize(() => new Promise(done => { resolve = done; }));
  const pending = f.controller.start(3710); await Promise.resolve();
  f.account({ id: "replacement", token: "other-fixture" }); resolve(grant);
  assert.equal(await pending, false); assert.equal(f.events.at(-1)?.outcome, "account-changed");
  assert.equal(f.events.some(event => event.phase === "running"), false); assert.equal(f.timers.size, 0);
});

test("watchdog aborts an unsettled gate and late resolution cannot resume or affect another run", async () => {
  const f = fixture(); let resolve!: (value: unknown) => void; let signal!: AbortSignal;
  f.authorize((_owner, suppliedSignal) => { signal = suppliedSignal; return new Promise(done => { resolve = done; }); });
  const pending = f.controller.start(3710); await Promise.resolve();
  const watchdog = [...f.timers][0]; watchdog();
  assert.equal(signal.aborted, true); assert.equal(f.events.at(-1)?.outcome, "timeout");
  f.authorize(async () => grant); assert.equal(await f.controller.start(10204), true);
  resolve(grant); assert.equal(await pending, false);
  assert.equal(f.events.at(-1)?.phase, "running"); f.controller.dispose();
});

test("late completion checks the logical deadline even before a delayed watchdog callback", async () => {
  const f = fixture(); await f.controller.start(10204); const id = f.events.at(-1)!.runId;
  f.time(61000); f.controller.complete(id, true);
  assert.equal(f.events.at(-1)?.outcome, "timeout"); assert.equal(f.timers.size, 0);
});

test("background, logout and explicit cancellation end the active run exactly once", async () => {
  for (const reason of ["background", "account-changed", "cancelled"] as const) {
    const f = fixture(); await f.controller.start(3710); const id = f.events.at(-1)!.runId;
    f.controller.cancel(reason); f.controller.complete(id, true); f.controller.dispose();
    assert.equal(f.events.filter(event => event.phase === "terminal").length, 1);
    assert.equal(f.events.at(-1)?.outcome, reason); assert.equal(f.timers.size, 0);
  }
});

test("missing owner, invalid grant and ineligible environment cannot start synthetic work", async () => {
  const f = fixture(); f.eligible(false); assert.equal(await f.controller.start(3710), false); assert.equal(f.calls(), 0);
  f.eligible(true); f.foreground(false); assert.equal(await f.controller.start(3710), false); assert.equal(f.calls(), 0);
  f.foreground(true); f.account(null); assert.equal(await f.controller.start(3710), false); assert.equal(f.calls(), 0);
  f.account({ id: "test-admin", token: "fixture-only" }); f.authorize(async () => ({ data: { allowed: true } }));
  assert.equal(await f.controller.start(3710), false); assert.equal(f.events.at(-1)?.outcome, "failed");
  f.controller.dispose(); assert.equal(await f.controller.start(10204), false);
});
