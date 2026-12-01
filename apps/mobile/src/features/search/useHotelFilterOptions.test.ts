import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { runInNewContext } from "node:vm";
import test from "node:test";
import ts from "typescript";
import * as engine from "./hotelFilters";
import * as runner from "./hotelFilterOptionsWorkRunner";
import { hotelWorkFixture } from "./hotelFilterWork.fixture";
import type { useHotelFilterOptions as Hook } from "./useHotelFilterOptions";

// Mount the real hook through the repository's existing matching React/DOM pair.
// Native host/timer responsiveness still requires deployed-device acceptance.
const rootRequire = createRequire(path.resolve("../../package.json"));
const React = rootRequire("react") as typeof import("react");
const { createRoot } = rootRequire("react-dom/client") as typeof import("react-dom/client");
const { JSDOM } = rootRequire("jsdom") as typeof import("jsdom");

async function mounted(run: (fixture: Awaited<ReturnType<typeof mount>>) => Promise<void>, intl = Intl) {
  const fixture = await mount(intl);
  try { await run(fixture); } finally { await fixture.dispose(); }
}
async function mount(intl = Intl, observe?: NonNullable<Parameters<typeof Hook>[1]>["observe"]) {
  const dom = new JSDOM("<main></main>");
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key)); Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });
  }
  const exported: Record<string, unknown> = {};
  const bindings: Record<string, unknown> = { react: React, "./hotelFilters": engine, "./hotelFilterOptionsWorkRunner": runner };
  runInNewContext(ts.transpileModule(readFileSync("src/features/search/useHotelFilterOptions.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports: exported, require(name: string) { assert.ok(name in bindings, name); return bindings[name]; }, Intl: intl });
  const useOptions = exported.useHotelFilterOptions as typeof Hook;
  const callbacks = new Map<number, () => void>(), late: (() => void)[] = []; let nextId = 0;
  const schedule: runner.HotelWorkScheduler = callback => { const id = ++nextId; callbacks.set(id, callback); return () => { if (callbacks.delete(id)) late.push(callback); }; };
  let inputs: Parameters<typeof Hook>[0] = { hotels: hotelWorkFixture(8), destination: "Paris", rates: { USD: 1, EUR: 0.8 }, attempt: "same-key:1", cooperative: true, foreground: true };
  let services: NonNullable<Parameters<typeof Hook>[1]> = { schedule, now: () => 0, observe };
  let latest: ReturnType<typeof Hook>;
  const renders: { status: string; count?: number; maximum?: number }[] = [];
  const root = createRoot(dom.window.document.querySelector("main")!);
  function Component() {
    latest = useOptions(inputs, services);
    renders.push({ status: latest.status, count: latest.options?.starCounts[0], maximum: latest.options?.price?.maximum });
    return React.createElement("span", null, latest.status);
  }
  async function render(update: Partial<typeof inputs> = {}) { inputs = { ...inputs, ...update }; await React.act(async () => root.render(React.createElement(React.StrictMode, null, React.createElement(Component)))); }
  async function drain() {
    let turns = 0;
    while (callbacks.size) { assert.ok(turns++ < 1000); const [id, callback] = callbacks.entries().next().value!; callbacks.delete(id); await React.act(async () => callback()); }
  }
  await render();
  return {
    render, drain, renders, callbacks, late, value: () => latest!,
    async retry() { await React.act(async () => latest!.retry()); },
    async services(update: Partial<typeof services>) { services = { ...services, ...update }; await render(); },
    async dispose() {
      await React.act(async () => root.unmount()); dom.window.close();
      for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key); }
    },
  };
}

test("mounted hook hides old ready facets in the first render before cleanup, then publishes exact current generation", async () => mounted(async fixture => {
  assert.equal(fixture.value().status, "pending"); await fixture.drain(); assert.equal(fixture.value().options?.starCounts[0], 8);
  const previousRenders = fixture.renders.length;
  await fixture.render({ hotels: hotelWorkFixture(9), attempt: "same-key:2" });
  assert.equal(fixture.renders[previousRenders].status, "pending");
  assert.equal(fixture.renders[previousRenders].count, undefined);
  await fixture.drain(); assert.equal(fixture.value().options?.starCounts[0], 9);
}));

test("same-key retry, FX and destination changes supersede unfinished jobs; delayed cancelled callbacks cannot publish", async () => mounted(async fixture => {
  await fixture.render({ attempt: "same-key:2", destination: "Rome", rates: { USD: 1, EUR: 0.5 } });
  assert.ok(fixture.late.length > 0);
  for (const callback of fixture.late) await React.act(async () => callback());
  assert.equal(fixture.value().status, "pending"); assert.equal(fixture.callbacks.size, 1);
  await fixture.drain();
  const options = fixture.value().options!;
  assert.ok(options.areas.some(option => option.label.endsWith(", Rome")));
  assert.equal(options.price?.valueForResult(hotelWorkFixture(2)[1]), 802);
}));

test("background disposes unfinished work, foreground restarts locally and completed matching facets remain valid", async () => mounted(async fixture => {
  await fixture.render({ foreground: false }); assert.equal(fixture.callbacks.size, 0); assert.equal(fixture.value().status, "pending");
  for (const callback of fixture.late) await React.act(async () => callback()); assert.equal(fixture.callbacks.size, 0);
  await fixture.render({ foreground: true }); assert.equal(fixture.callbacks.size, 1); await fixture.drain();
  const completed = fixture.value().options;
  await fixture.render({ foreground: false }); await fixture.render({ foreground: true });
  assert.equal(fixture.value().options, completed); assert.equal(fixture.callbacks.size, 0);
}));

test("local failure preserves inventory ownership and local retry does not require transport", async () => mounted(async fixture => {
  let fail = true;
  const createWork: typeof engine.createHotelFilterOptionsWork = (...args) => { if (fail) throw Error("local fixture failure"); return engine.createHotelFilterOptionsWork(...args); };
  await fixture.services({ createWork }); assert.equal(fixture.value().status, "error"); assert.equal(fixture.value().options, null);
  fail = false; await fixture.retry(); assert.equal(fixture.value().status, "pending"); await fixture.drain();
  assert.equal(fixture.value().options?.starCounts[0], 8);
}));

test("synchronous compatibility fallback cancels cooperative work and is immediately complete", async () => mounted(async fixture => {
  await fixture.render({ cooperative: false }); assert.equal(fixture.value().status, "ready");
  assert.equal(fixture.value().options?.starCounts[0], 8); assert.equal(fixture.value().metrics, null); assert.equal(fixture.callbacks.size, 0);
  for (const callback of fixture.late) await React.act(async () => callback()); assert.equal(fixture.value().options?.starCounts[0], 8);
}));

test("unavailable locale capture becomes a local facet error while synchronous compatibility remains available", async () => mounted(async fixture => {
  assert.equal(fixture.value().status, "error"); assert.equal(fixture.callbacks.size, 0);
  await fixture.render({ cooperative: false }); assert.equal(fixture.value().status, "ready"); assert.equal(fixture.value().options?.starCounts[0], 8);
}, { Collator: undefined } as unknown as typeof Intl));

test("committed transitions classify cancellation without observer-driven restarts", async () => {
  const events: import("./useHotelFilterOptions").HotelOptionsWorkObservation[] = [];
  const fixture = await mount(Intl, event => events.push(event));
  try {
    const starts = events.filter(event => event.phase === "started").length;
    await fixture.services({ observe: event => events.push(event) });
    assert.equal(events.filter(event => event.phase === "started").length, starts);
    await fixture.render({ hotels: hotelWorkFixture(9) });
    assert.equal(events.filter(event => event.phase === "terminal").at(-1)?.cancellationReason, "inputs-superseded");
    await fixture.render({ foreground: false });
    assert.equal(events.filter(event => event.phase === "terminal").at(-1)?.cancellationReason, "background");
    await fixture.render({ foreground: true });
    await fixture.render({ cooperative: false });
    assert.equal(events.filter(event => event.phase === "terminal").at(-1)?.cancellationReason, "disabled");
    await fixture.render({ cooperative: true });
  } finally { await fixture.dispose(); }
  assert.equal(events.filter(event => event.phase === "terminal").at(-1)?.cancellationReason, "unmount");
  for (const start of events.filter(event => event.phase === "started")) {
    assert.equal(events.filter(event => event.phase === "terminal" && event.jobOrdinal === start.jobOrdinal).length, 1);
  }
  assert.ok(events.every(event => Object.isFrozen(event)));
});

test("completed work remains complete when observers throw or unmount cleanup runs", async () => {
  const events: import("./useHotelFilterOptions").HotelOptionsWorkObservation[] = [];
  const fixture = await mount(Intl, event => { events.push(event); throw new Error("observer failure"); });
  try {
    await fixture.drain(); assert.equal(fixture.value().status, "ready");
    assert.ok(events.find(event => event.outcome === "complete"));
    await fixture.services({ observe() { throw new Error("replacement observer"); } });
    assert.equal(fixture.callbacks.size, 0);
  } finally { await fixture.dispose(); }
  const complete = events.find(event => event.outcome === "complete")!;
  assert.equal(complete.cancellationReason, null);
  assert.equal(events.filter(event => event.phase === "terminal" && event.jobOrdinal === complete.jobOrdinal).length, 1);
});

test("initialization failures identify locale versus construction without a scheduled callback", async () => {
  const events: import("./useHotelFilterOptions").HotelOptionsWorkObservation[] = [];
  const locale = await mount({ Collator: undefined } as unknown as typeof Intl, event => events.push(event));
  try {
    assert.equal(locale.value().status, "error"); assert.equal(locale.callbacks.size, 0);
    assert.ok(events.some(event => event.phase === "terminal" && event.failureReason === "locale-unavailable" && event.units === 0));
  } finally { await locale.dispose(); }
  events.length = 0;
  const construction = await mount(Intl, event => { events.push(event); throw new Error("observer failed"); });
  try {
    await construction.services({ createWork() { throw new Error("fixture construction failure"); } });
    assert.equal(construction.value().status, "error"); assert.equal(construction.callbacks.size, 0);
    assert.equal(events.at(-1)?.failureReason, "work-construction"); assert.equal(events.at(-1)?.outcome, "failed");
  } finally { await construction.dispose(); }
});
