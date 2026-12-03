import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { runInNewContext } from "node:vm";
import test from "node:test";
import ts from "typescript";
import * as policy from "./hotelOptionsRollout";
import type { useHotelOptionsRollout as Hook } from "./useHotelOptionsRollout";

const rootRequire = createRequire(path.resolve("../../package.json"));
const React = rootRequire("react") as typeof import("react");
const { createRoot } = rootRequire("react-dom/client") as typeof import("react-dom/client");
const { JSDOM } = rootRequire("jsdom") as typeof import("jsdom");
const config = (enabled: boolean, presentation = false) => ({ ok: true, data: { data: { apiVersion: "v1", environment: "staging", maintenanceMode: false,
  clientExecution: { version: 1, androidHotelOptionsCooperative: enabled, androidHotelPresentationCooperative: presentation } } } });

async function fixture(context: { platform?: string; variant?: string; channel?: string; api?: string; hotelResults?: boolean } = {}) {
  const dom = new JSDOM("<main></main>");
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key)); Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  const listeners = new Set<(state: string) => void>(), timers = new Map<number, { callback: () => void; delay: number }>();
  const requests: { resolve: (value: unknown) => void; reject: (error: Error) => void }[] = [];
  let timerId = 0, calls = 0;
  const appState = { currentState: "active", addEventListener(_name: string, callback: (state: string) => void) { listeners.add(callback); return { remove: () => listeners.delete(callback) }; } };
  const bindings: Record<string, unknown> = {
    react: React, "react-native": { AppState: appState, Platform: { OS: context.platform ?? "android" } }, "expo-updates": { channel: context.channel ?? "preview" },
    "../../api/mobileApi": { getMobileConfig() { calls++; return new Promise((resolve, reject) => requests.push({ resolve, reject })); } },
    "../../config/apiUrl": { getApiBaseUrl: () => ({ ok: true, baseUrl: context.api ?? "https://staging.kurioticket.com" }) },
    "../../config/environment": { getRuntimeEnvironment: () => ({ variant: context.variant ?? "preview" }) }, "./hotelOptionsRollout": policy,
  };
  const exported: Record<string, unknown> = {};
  runInNewContext(ts.transpileModule(readFileSync("src/features/search/useHotelOptionsRollout.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports: exported, require(name: string) { assert.ok(name in bindings, name); return bindings[name]; },
    setTimeout(callback: () => void, delay: number) { const id = ++timerId; timers.set(id, { callback, delay }); return id; },
    clearTimeout(id: number) { timers.delete(id); },
  });
  const usePolicy = exported.useHotelOptionsRollout as typeof Hook;
  let value: ReturnType<typeof Hook>, hotelResults = context.hotelResults ?? true;
  const root = createRoot(dom.window.document.querySelector("main")!);
  function Component() { value = usePolicy(hotelResults); return React.createElement("span", null, String(value.enabled)); }
  async function render(hotel = hotelResults) { hotelResults = hotel; await React.act(async () => root.render(React.createElement(React.StrictMode, null, React.createElement(Component)))); }
  await render();
  return {
    render, calls: () => calls, value: () => value!, timers, listeners,
    async emit(state: string) { await React.act(async () => { appState.currentState = state; for (const listener of [...listeners]) listener(state); }); },
    async resolve(value: unknown) { const pending = requests.shift(); assert.ok(pending); await React.act(async () => pending.resolve(value)); },
    async reject() { const pending = requests.shift(); assert.ok(pending); await React.act(async () => pending.reject(Error("synthetic config outage"))); },
    async tick(delay = 60000) { const first = [...timers].find(([, timer]) => timer.delay === delay); assert.ok(first, `timer ${delay}`); timers.delete(first[0]); await React.act(async () => first[1].callback()); },
    async dispose() {
      await React.act(async () => root.unmount());
      await React.act(async () => { for (const request of requests.splice(0)) request.resolve({ ok: false }); });
      assert.equal(timers.size, 0); assert.equal(listeners.size, 0); dom.window.close();
      for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key); }
    },
  };
}
async function mounted(context: Parameters<typeof fixture>[0], run: (value: Awaited<ReturnType<typeof fixture>>) => Promise<void>) {
  const value = await fixture(context); try { await run(value); } finally { await value.dispose(); }
}

test("rollout remains off until explicit compatible config and coalesces StrictMode config reads", async () => mounted({}, async value => {
  assert.equal(value.calls(), 1); assert.equal(value.value().enabled, false);
  await value.resolve(config(true)); assert.equal(value.value().enabled, true); assert.equal(value.timers.size, 1);
  await value.tick(); assert.equal(value.calls(), 2); await value.resolve(config(false)); assert.equal(value.value().enabled, false);
}));

test("background/foreground invalidates old replies and coalesces rapid lifecycle transitions", async () => mounted({}, async value => {
  await value.emit("background"); assert.equal(value.value().foreground, false); assert.ok([...value.timers.values()].every(timer => timer.delay !== 60000));
  await value.emit("active"); await value.emit("inactive"); await value.emit("active"); assert.equal(value.calls(), 1);
  await value.resolve(config(true)); assert.equal(value.value().enabled, false); assert.equal(value.calls(), 2);
  await value.resolve(config(true)); assert.equal(value.value().enabled, true); assert.equal(value.value().foreground, true);
  await value.emit("background"); assert.equal(value.timers.size, 0);
}));

test("outage/invalid config returns to synchronous policy and only one future refresh remains", async () => mounted({}, async value => {
  await value.resolve(config(true)); await value.tick(); await value.reject(); assert.equal(value.value().enabled, false); assert.equal(value.timers.size, 1);
  await value.tick(); await value.resolve({ ok: true, data: { data: { ...config(true).data.data, environment: "production" } } });
  assert.equal(value.value().enabled, false); assert.equal(value.timers.size, 1);
}));

test("leaving hotel results drops owned configuration subscriptions and rejects delayed responses", async () => mounted({}, async value => {
  await value.render(false); assert.equal(value.listeners.size, 0); await value.resolve(config(true));
  assert.equal(value.value().enabled, false); assert.equal(value.timers.size, 0);
  await value.render(true); assert.equal(value.calls(), 2); await value.resolve(config(false)); assert.equal(value.value().enabled, false);
}));

test("a hung abort-ignoring transport expires the policy result and its late reply cannot re-enable scheduling", async () => mounted({}, async value => {
  await value.resolve(config(true)); assert.equal(value.value().enabled, true);
  await value.tick(); assert.equal(value.calls(), 2);
  await value.tick(8000); assert.equal(value.value().enabled, false);
  await value.tick(); assert.equal(value.calls(), 2, "do not accumulate more hung config requests"); assert.equal(value.value().enabled, false);
  await value.resolve(config(true)); assert.equal(value.value().enabled, false, "ignore expired transport response");
  await value.tick(); assert.equal(value.calls(), 3); await value.resolve(config(false)); assert.equal(value.value().enabled, false);
}));

test("iOS, production, wrong channel/API and non-hotel surfaces never start configuration polling", async () => {
  for (const context of [{ platform: "ios" }, { variant: "production" }, { channel: "production" }, { api: "https://kurioticket.com" }, { hotelResults: false }]) {
    await mounted(context, async value => { assert.equal(value.calls(), 0); assert.equal(value.value().enabled, false); assert.equal(value.timers.size, 0); assert.equal(value.listeners.size, 0); });
  }
});

test("presentation policy has independent activation and fails closed on expired or late config", async () => mounted({}, async value => {
  assert.equal(value.value().presentationEnabled, false);
  await value.resolve(config(false, true)); assert.equal(value.value().presentationEnabled, true); assert.equal(value.value().enabled, false);
  await value.tick(); await value.tick(8000); assert.equal(value.value().presentationEnabled, false);
  await value.resolve(config(false, true)); assert.equal(value.value().presentationEnabled, false);
  await value.tick(); await value.resolve(config(true, false)); assert.equal(value.value().enabled, true); assert.equal(value.value().presentationEnabled, false);
  await value.render(false); assert.equal(value.value().presentationEnabled, false);
}));
