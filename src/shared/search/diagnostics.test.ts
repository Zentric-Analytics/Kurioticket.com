import assert from "node:assert/strict";
import test from "node:test";
import { createSearchDiagnostics, measureSearchPreparation } from "./diagnostics";
const requestId = "e920ef92-db0f-4959-9262-1657fd404d23";
test("diagnostics allowlist rejects payload/identity fields and arbitrary error text", () => {
  const events: Record<string, unknown>[] = []; let time = 10;
  const trace = createSearchDiagnostics("flight", requestId, "native", { now: () => time, platform: "android", sink: e => events.push(e) });
  time = 25;
  trace("terminal", { count: 120, category: "private-token", durationMs: NaN, ...{ payload: "secret", ip: "192.0.2.1", trackingId: "private" } });
  assert.deepEqual(events, [{ version: 1, product: "flight", requestId, source: "native", phase: "terminal", elapsedMs: 15, platform: "android", count: 120 }]);
});
test("failing logging and clocks cannot fail a search", () => {
  const trace = createSearchDiagnostics("hotel", requestId, "server", { now: () => { throw Error(); }, sink: () => { throw Error(); } });
  assert.doesNotThrow(() => trace("cache-complete", { category: "success" }));
});
test("request correlation is scoped and never accepts session or supplier tracking IDs", () => {
  const events: Record<string, unknown>[] = [];
  createSearchDiagnostics("car", "private-tracking-id", "server", { sink: e => events.push(e) })("initiation");
  createSearchDiagnostics("car", requestId, "server", { sink: e => events.push(e) })("admission");
  assert.equal(events.length, 1); assert.equal(events[0].requestId, requestId);
});

test("preparation reports only stage and duration, retaining the exact result and failure", async () => {
  const events: Record<string, unknown>[] = []; let now = 10;
  const trace = createSearchDiagnostics("hotel", requestId, "native", { now: () => now, sink: event => events.push(event) });
  const privateResult = { token: "never-log-a-credential" };
  assert.equal(await measureSearchPreparation(trace, "session", async () => { now = 40; return privateResult; }, () => now), privateResult);
  const failure = new Error("never-log-storage-path");
  await assert.rejects(measureSearchPreparation(trace, "visitor-headers", async () => { now = 90; throw failure; }, () => now), error => error === failure);
  assert.deepEqual(events.map(event => [event.phase,event.stage,event.durationMs,event.category]), [
    ["preparation-start","session",undefined,undefined], ["preparation-complete","session",30,"success"],
    ["preparation-start","visitor-headers",undefined,undefined], ["preparation-complete","visitor-headers",50,"failed"],
  ]);
  assert.doesNotMatch(JSON.stringify(events), /credential|storage-path|token/);
});

test("preparation clocks and diagnostics cannot affect required work", async () => {
  let calls = 0;
  const trace = () => { throw new Error("sink unavailable"); };
  assert.equal(await measureSearchPreparation(trace, "session", async () => ++calls, () => { throw Error("clock unavailable"); }), 1);
  assert.equal(calls, 1);
});

test("preparation omits duration when either clock reading fails or moves backwards", async () => {
  for (const readings of [[undefined,10_000],[10_000,undefined],[NaN,10_000],[10_000,NaN],[10_000,9_000]]) {
    const events: Record<string, unknown>[] = [];
    const trace = createSearchDiagnostics("hotel", requestId, "native", { sink:event=>events.push(event) });
    let index = 0;
    const clock = () => { const value=readings[index++]; if(value===undefined)throw Error("clock failed");return value; };
    assert.equal(await measureSearchPreparation(trace,"session",async()=>42,clock),42);
    assert.equal(events.find(event=>event.phase==="preparation-complete")?.durationMs,undefined);
  }
});

test("cache labels accept only fixed stages and a boolean requirement", () => {
  const events: Record<string, unknown>[] = [];
  const trace = createSearchDiagnostics("hotel", requestId, "server", { sink: event => events.push(event) });
  trace("cache-complete", { stage: "cohort", required: true });
  trace("cache-complete", { stage: "private-identity" as never, required: "private-token" as never });
  assert.equal(events[0].stage, "cohort"); assert.equal(events[0].required, true);
  assert.equal(events[1].stage, undefined); assert.equal(events[1].required, undefined);
  assert.doesNotMatch(JSON.stringify(events), /private/);
});

test("lifecycle events also omit elapsed time when a clock sample is invalid or goes backwards", () => {
  for (const readings of [[undefined,10_000],[10_000,undefined],[NaN,10_000],[10_000,NaN],[10_000,9_000]]) {
    const events: Record<string, unknown>[] = []; let index = 0;
    const trace = createSearchDiagnostics("hotel",requestId,"native",{now:()=>{const value=readings[index++];if(value===undefined)throw Error("clock unavailable");return value;},sink:event=>events.push(event)});
    trace("terminal",{category:"success"});
    assert.equal(events.length,1); assert.equal(events[0].elapsedMs,undefined);
    assert.equal(events[0].category,"success");
  }
});
