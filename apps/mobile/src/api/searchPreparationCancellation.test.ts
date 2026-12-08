import assert from "node:assert/strict";
import test from "node:test";
import { nativeTravelApiHarness } from "./testsupport/travelApiHarness";
import { abortTravelRequest } from "./travelTransportFailure";

const requestId = "e920ef92-db0f-4959-9262-1657fd404d23";
async function until(check: () => boolean) {
  for (let n = 0; n < 100 && !check(); n++) await Promise.resolve();
  assert.ok(check(), "expected asynchronous boundary must settle without releasing storage");
}
const searches = ["searchFlights", "searchHotels", "searchCars", "searchHotelsProgressive"] as const;
for (const method of searches) for (const stage of ["session", "visitor-headers"] as const) {
  test(`${method} settles cancellation during ${stage} without waiting for shared storage`, async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const h = nativeTravelApiHarness("android", "0.3.0", undefined, undefined, {
      ...(stage === "session" ? { beforeSessionRead: () => gate } : {}),
      visitor: { headers: async () => { if (stage === "visitor-headers") await gate; return {}; }, trackingContext: () => null },
    });
    const controller = new AbortController(); let removals = 0;
    const remove = controller.signal.removeEventListener;
    Object.defineProperty(controller.signal, "removeEventListener", { value(...args: unknown[]) {
      removals++; return Reflect.apply(remove, controller.signal, args);
    } });
    let settled = false; let code: unknown;
    const options = { signal: controller.signal, requestId };
    const work = (method === "searchHotelsProgressive" ? h.api[method]({}, null, options) : h.api[method]({}, options))
      .then(() => { settled = true; code = "unexpected-success"; }, (error: { code?: string }) => { settled = true; code = error.code; });
    await until(() => h.diagnostics.some(event => event.phase === "preparation-start" && event.stage === stage));
    abortTravelRequest(controller, "screen-cleanup");
    await until(() => settled);
    assert.equal(code, "cancelled"); assert.equal(h.calls.length, 0);
    assert.equal(h.diagnostics.some(event => event.phase === "timer-start"), false);
    assert.equal(h.diagnostics.filter(event => event.phase === "terminal").length, 1);
    const expectedRemovals = stage === "session" ? 1 : 2;
    assert.equal(removals, expectedRemovals);
    const eventCount = h.diagnostics.length;
    release(); await work;
    for (let n = 0; n < 20; n++) await Promise.resolve();
    assert.equal(h.calls.length, 0); assert.equal(h.diagnostics.length, eventCount);
    assert.equal(removals, expectedRemovals, "late storage completion cannot repeat settlement or listener cleanup");
  });
}

test("already cancelled searches do not start preparation and unknown abort text stays private", async () => {
  let reads = 0;
  const h = nativeTravelApiHarness("ios", "0.3.0", undefined, undefined, { beforeSessionRead: async () => { reads++; } });
  const controller = new AbortController(); abortTravelRequest(controller, "private-account-token");
  await assert.rejects(h.api.searchFlights({}, { signal: controller.signal, requestId }), (error: { code?: string }) => error.code === "cancelled");
  assert.equal(reads, 0); assert.equal(h.calls.length, 0);
  assert.doesNotMatch(JSON.stringify(h.diagnostics), /private-account-token/);
});

test("native abort implementations that ignore reason still preserve supersession and UI deadline classifications", async () => {
  class NoReasonController extends AbortController { override abort() { super.abort(); } }
  for (const reason of ["superseded", "ui-deadline"]) {
    const h = nativeTravelApiHarness("ios", "0.3.0", undefined, undefined, { beforeSessionRead: () => new Promise(() => {}) });
    const controller = new NoReasonController();
    const work = h.api.searchFlights({}, { signal: controller.signal, requestId });
    await until(() => h.diagnostics.some(event => event.phase === "preparation-start"));
    const rejected = assert.rejects(work, (error: { code?: string }) => error.code === reason);
    abortTravelRequest(controller, reason); await rejected;
    assert.equal(h.calls.length, 0);
    assert.equal(h.diagnostics.find(event => event.phase === "terminal")?.category, reason);
  }
});

for (const stage of ["session", "visitor-headers"] as const) {
  test(`late ${stage} rejection after cancellation is consumed without another terminal event`, async t => {
    let rejectStorage!: (error: Error) => void;
    const gate = new Promise<never>((_resolve, reject) => { rejectStorage = reject; });
    let unhandled = 0;
    const onUnhandled = () => { unhandled++; };
    process.on("unhandledRejection", onUnhandled); t.after(() => process.removeListener("unhandledRejection", onUnhandled));
    const h = nativeTravelApiHarness("android", "0.3.0", undefined, undefined, {
      ...(stage === "session" ? { beforeSessionRead: () => gate } : {}),
      visitor: { headers: async () => { if (stage === "visitor-headers") await gate; return {}; }, trackingContext: () => null },
    });
    const controller = new AbortController();
    const work = h.api.searchCars({}, { signal: controller.signal, requestId });
    await until(() => h.diagnostics.some(event => event.phase === "preparation-start" && event.stage === stage));
    const rejected = assert.rejects(work, (error: { code?: string }) => error.code === "cancelled");
    abortTravelRequest(controller, "screen-cleanup"); await rejected;
    const eventCount = h.diagnostics.length;
    rejectStorage(new Error("private-late-storage-value"));
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(unhandled, 0); assert.equal(h.calls.length, 0); assert.equal(h.diagnostics.length, eventCount);
    assert.doesNotMatch(JSON.stringify(h.diagnostics), /private-late-storage-value/);
  });
}

for (const sessionReadFails of [true, false]) {
  test(`a ${sessionReadFails ? "session" : "Visitor"} preparation failure retains fallback and removes listeners`, async () => {
    const h = nativeTravelApiHarness("ios", "0.3.0", undefined, undefined, {
      beforeSessionRead: async () => { if (sessionReadFails) throw Error("private-store-value"); },
      visitor: { headers: async () => { throw Error("private-visitor-value"); }, trackingContext: () => null },
    });
    const controller = new AbortController(); let removals = 0;
    const remove = controller.signal.removeEventListener;
    Object.defineProperty(controller.signal, "removeEventListener", { value(...args: unknown[]) {
      removals++; return Reflect.apply(remove, controller.signal, args);
    } });
    const result = await h.api.searchFlights({}, { signal: controller.signal, requestId });
    assert.equal(result.status, "empty"); assert.equal(h.calls.length, 1);
    assert.equal(removals, sessionReadFails ? 2 : 3);
    const headers = new Headers(h.calls[0].init.headers);
    assert.equal(headers.has("Authorization"), !sessionReadFails);
    assert.equal(headers.has("x-kt-visitor"), false);
    assert.equal(h.diagnostics.filter(event => event.phase === "preparation-complete" && event.category === "failed").length, 1);
    assert.doesNotMatch(JSON.stringify(h.diagnostics), /private-store-value|private-visitor-value/);
  });
}

test("normal search completion removes preparation and transport listeners before a later abort", async () => {
  const h = nativeTravelApiHarness("android", "0.3.0");
  const controller = new AbortController(); let removals = 0;
  const remove = controller.signal.removeEventListener;
  Object.defineProperty(controller.signal, "removeEventListener", { value(...args: unknown[]) {
    removals++; return Reflect.apply(remove, controller.signal, args);
  } });
  await h.api.searchHotels({}, { signal: controller.signal, requestId });
  assert.equal(removals, 3); assert.equal(h.calls.length, 1);
  const eventCount = h.diagnostics.length;
  abortTravelRequest(controller, "superseded");
  await Promise.resolve(); assert.equal(h.diagnostics.length, eventCount); assert.equal(removals, 3);
});

test("non-search preparation keeps its existing cancellation timing and never sends a cancelled request", async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const h = nativeTravelApiHarness("ios", "0.3.0", undefined, undefined, { beforeSessionRead: () => gate });
  const controller = new AbortController(); let settled = false;
  const work = h.api.flightDetails("synthetic-offer", { signal: controller.signal })
    .then(() => { settled = true; return "unexpected-success"; }, (error: { code?: string }) => { settled = true; return error.code; });
  // Non-search requests have no operational diagnostic ID; allow storage entry.
  for (let n = 0; n < 20; n++) await Promise.resolve();
  abortTravelRequest(controller, "superseded");
  for (let n = 0; n < 20; n++) await Promise.resolve();
  assert.equal(settled, false); assert.equal(h.calls.length, 0);
  release(); assert.equal(await work, "cancelled"); assert.equal(h.calls.length, 0);
});
