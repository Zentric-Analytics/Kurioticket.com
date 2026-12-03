import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as engine from "./hotelPresentationWork";
import * as runner from "./hotelFilterOptionsWorkRunner";
import { emptyHotelFilters } from "./hotelFilters";
import { hotelWorkFixture } from "./hotelFilterWork.fixture";
import type { useHotelPresentation as Hook } from "./useHotelPresentation";
import { buildHotelFilterOptions } from "./hotelFilters";
import type { useHotelFacetSnapshot as FacetHook } from "./useHotelFacetSnapshot";

const rootRequire = createRequire(path.resolve("../../package.json"));
const React = rootRequire("react") as typeof import("react");
const { createRoot } = rootRequire("react-dom/client") as typeof import("react-dom/client");
const { JSDOM } = rootRequire("jsdom") as typeof import("jsdom");

async function mount() {
  const dom = new JSDOM("<main></main>");
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key)); Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  const exported: Record<string, unknown> = {};
  const bindings: Record<string, unknown> = { react: React, "./hotelPresentationWork": engine, "./hotelFilterOptionsWorkRunner": runner };
  runInNewContext(ts.transpileModule(readFileSync("src/features/search/useHotelPresentation.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports: exported, require(name: string) { assert.ok(name in bindings, name); return bindings[name]; } });
  const usePresentation = exported.useHotelPresentation as typeof Hook;
  const callbacks = new Map<number, () => void>(), late: (() => void)[] = [];
  let id = 0, builds = 0, projections = 0, fail = false;
  const events: import("./useHotelPresentation").HotelPresentationObservation[] = [];
  const schedule: runner.HotelWorkScheduler = callback => { const own = ++id; callbacks.set(own, callback); return () => { if (callbacks.delete(own)) late.push(callback); }; };
  const services: NonNullable<Parameters<typeof Hook>[1]> = { schedule, now: () => 0, observe: event => events.push(event),
    createWork(input) { builds++; if (fail) throw new Error("synthetic construction failure"); return engine.createHotelPresentationWork(input); },
    createPriceWork(input, prepared) { projections++; return engine.createHotelPriceProjectionWork(input, prepared); },
  };
  let input: Parameters<typeof Hook>[0] = { hotels: hotelWorkFixture(32, true), filters: emptyHotelFilters(), sort: "cheapest",
    rates: { USD: 1, EUR: .8 }, currency: "USD", visibleLimit: 2, attempt: "search:1", enabled: true, foreground: true };
  let latest: ReturnType<typeof Hook>;
  const root = createRoot(dom.window.document.querySelector("main")!);
  function Component() { latest = usePresentation(input, services); return React.createElement("span", null, latest.status); }
  async function render(update: Partial<typeof input> = {}) { input = { ...input, ...update }; await React.act(async () => root.render(React.createElement(React.StrictMode, null, React.createElement(Component)))); }
  async function drain() { let turns = 0; while (callbacks.size) { assert.ok(turns++ < 1000); const [key, callback] = callbacks.entries().next().value!; callbacks.delete(key); await React.act(async () => callback()); } }
  async function flushLate() { while (late.length) await React.act(async () => late.shift()!()); }
  await render();
  return { render, drain, flushLate, callbacks, events, value: () => latest!, input: () => input,
    builds: () => builds, projections: () => projections, fail: (value: boolean) => { fail = value; },
    async dispose() { await React.act(async () => root.unmount()); dom.window.close(); for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key); } },
  };
}
async function mounted(run: (fixture: Awaited<ReturnType<typeof mount>>) => Promise<void>) { const f = await mount(); try { await run(f); } finally { await f.dispose(); } }

test("presentation publishes coherent rows prices and ownership without restarting on completion", () => mounted(async f => {
  assert.equal(f.value().status, "pending"); assert.equal(f.value().snapshot, null);
  await f.drain(); const value = f.value(); assert.equal(value.status, "ready");
  assert.equal(value.snapshot?.value.sorted.length, 32); assert.equal(value.snapshot?.value.prices.size, 2);
  assert.ok(value.snapshot?.value.filtered.every(row => f.input().hotels.includes(row)));
  const before = f.builds(); await f.render(); assert.equal(f.callbacks.size, 0); assert.equal(f.builds(), before);
}));

test("filter changes retain only a labelled previous snapshot then atomically publish new matches", () => mounted(async f => {
  await f.drain(); const previous = f.value().snapshot;
  await f.render({ filters: { ...emptyHotelFilters(), facilities: ["pool"] } });
  assert.equal(f.value().status, "pending"); assert.equal(f.value().snapshot, previous);
  assert.notEqual(f.value().generation, previous?.owner);
  await f.drain(); assert.equal(f.value().status, "ready"); assert.equal(f.value().snapshot?.value.sorted.length, 16);
  assert.equal(f.value().snapshot?.owner.filters.facilities[0], "pool");
}));

test("replacement attempts hide previous rows immediately and reject late cancelled jobs", () => mounted(async f => {
  await f.drain(); await f.render({ filters: { ...emptyHotelFilters(), facilities: ["pool"] } });
  await f.render({ attempt: "search:2", hotels: hotelWorkFixture(7, true), filters: emptyHotelFilters() });
  assert.equal(f.value().snapshot, null); await f.flushLate(); assert.equal(f.value().snapshot, null);
  await f.drain(); assert.equal(f.value().snapshot?.value.sorted.length, 7); assert.equal(f.value().snapshot?.owner.attempt, "search:2");
}));

test("foreground and disable transitions cancel scheduled work and cannot publish late", () => mounted(async f => {
  await f.render({ foreground: false }); assert.equal(f.callbacks.size, 0); await f.flushLate(); assert.equal(f.value().snapshot, null);
  await f.render({ foreground: true }); await f.drain(); assert.equal(f.value().status, "ready");
  await f.render({ enabled: false }); assert.equal(f.value().status, "idle"); assert.equal(f.value().snapshot, null);
  await f.flushLate(); assert.equal(f.value().snapshot, null);
}));

test("reveal and currency projection reuse only identical immutable base ownership", () => mounted(async f => {
  await f.drain(); const initial = f.value().snapshot!; const builds = f.builds();
  await f.render({ visibleLimit: 4, currency: "EUR" }); await f.drain();
  assert.equal(f.builds(), builds); assert.equal(f.projections(), 1);
  assert.equal(f.value().snapshot?.value.sorted, initial.value.sorted); assert.equal(f.value().snapshot?.value.filtered, initial.value.filtered);
  assert.equal(f.value().snapshot?.value.prices.size, 4);
  assert.ok([...f.value().snapshot!.value.prices.values()].every(price => price.nightly?.currency === "EUR"));
  await f.render({ rates: { USD: 1, EUR: .7 } }); await f.drain(); assert.equal(f.builds(), builds + 1);
  await f.render({ filters: emptyHotelFilters() }); await f.drain(); assert.equal(f.builds(), builds + 2);
}));

test("failed construction remains a local error and explicit retry completes the current owner", () => mounted(async f => {
  await f.drain(); const previous = f.value().snapshot; f.fail(true);
  await f.render({ filters: { ...emptyHotelFilters(), facilities: ["pool"] } }); assert.equal(f.value().status, "error"); assert.equal(f.value().snapshot, previous);
  assert.equal(f.callbacks.size, 0); f.fail(false); await React.act(async () => f.value().retry());
  await f.drain(); assert.equal(f.value().status, "ready"); assert.equal(f.value().snapshot?.value.filtered.length, 16);
}));

test("generic shared runner completes a falsey value instead of scheduling forever", () => {
  const callbacks: (() => void)[] = []; let result: number | undefined, disposed = 0;
  runner.runHotelWork({ work: { step: () => ({ done: true, value: 0 }), dispose: () => { disposed++; } }, isCurrent: () => true,
    schedule: callback => { callbacks.push(callback); return () => {}; }, now: () => 0, onComplete: value => { result = value; }, onError: () => assert.fail("unexpected error") });
  callbacks.shift()!(); assert.equal(result, 0); assert.equal(callbacks.length, 0); assert.equal(disposed, 1);
});

test("facet retention is limited to the same enabled search/destination/FX scope", async () => {
  const dom = new JSDOM("<main></main>");
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key)); Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  const exported: Record<string, unknown> = {};
  runInNewContext(ts.transpileModule(readFileSync("src/features/search/useHotelFacetSnapshot.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports: exported, require(name: string) { assert.equal(name, "react"); return React; } });
  const hook = exported.useHotelFacetSnapshot as typeof FacetHook;
  const options = buildHotelFilterOptions(hotelWorkFixture(8), "Paris", { USD: 1, EUR: .8 });
  let enabled = true, scope = {}, state: Parameters<typeof FacetHook>[2] = { status: "ready", options, metrics: null };
  let latest: ReturnType<typeof FacetHook>;
  function Component() { latest = hook(enabled, scope, state); return null; }
  const root = createRoot(dom.window.document.querySelector("main")!);
  const render = () => React.act(async () => root.render(React.createElement(React.StrictMode, null, React.createElement(Component))));
  try {
    await render(); assert.equal(latest!.options, options); assert.equal(latest!.updating, false);
    state = { status: "pending", options: null, metrics: null }; await render(); assert.equal(latest!.options, options); assert.equal(latest!.updating, true);
    state = { status: "error", options: null, metrics: null }; await render(); assert.equal(latest!.options, options); assert.equal(latest!.updating, false);
    scope = {}; await render(); assert.equal(latest!.options, null);
    state = { status: "ready", options, metrics: null }; await render();
    enabled = false; state = { status: "pending", options: null, metrics: null }; await render(); assert.equal(latest!.options, null);
    enabled = true; await render(); assert.equal(latest!.options, null);
  } finally {
    await React.act(async () => root.unmount()); dom.window.close();
    for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key); }
  }
});
