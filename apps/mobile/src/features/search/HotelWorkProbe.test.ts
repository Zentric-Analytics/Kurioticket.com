import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { runInNewContext } from "node:vm";
import test from "node:test";
import ts from "typescript";
import * as engine from "./hotelFilters";
import * as runner from "./hotelFilterOptionsWorkRunner";
import * as controller from "./hotelWorkProbeController";
import * as fixture from "./hotelFilterWork.fixture";
import * as presentationEngine from "./hotelPresentationWork";
import * as textLookup from "./hotelFilterTextLookup";
const rootRequire = createRequire(path.resolve("../../package.json"));
const React = rootRequire("react") as typeof import("react");
const { createRoot } = rootRequire("react-dom/client") as typeof import("react-dom/client");
const { JSDOM } = rootRequire("jsdom") as typeof import("jsdom");
function load(file: string, bindings: Record<string, unknown>, globals: Record<string, unknown> = {}) {
  const exports: Record<string, unknown> = {};
  runInNewContext(ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText, { exports, require(name: string) { assert.ok(name in bindings, name); return bindings[name]; },
    Intl, performance, setTimeout, clearTimeout, ...globals });
  return exports;
}
async function mount(options: { android?: boolean; approved?: boolean; deferred?: boolean; invalidText?: boolean } = {}) {
  const dom = new JSDOM("<main></main>"); const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key)); Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });
  }
  const appListeners = new Set<(state: string) => void>(), sessionListeners = new Set<() => void>();
  const watchdogs = new Set<ReturnType<typeof setTimeout>>(); const observations: unknown[][] = [];
  let revision = 0, calls = 0; let resolveGate: ((value: unknown) => void) | undefined;
  const appState = { currentState: "active", addEventListener(_name: string, listener: (state: string) => void) { appListeners.add(listener); return { remove() { appListeners.delete(listener); } }; } };
  const hook = load("src/features/search/useHotelFilterOptions.ts", { react: React, "./hotelFilters": engine, "./hotelFilterOptionsWorkRunner": runner });
  const presentationHook = load("src/features/search/useHotelPresentation.ts", { react: React, "./hotelPresentationWork": presentationEngine, "./hotelFilterOptionsWorkRunner": runner });
  const host = (tag: string) => ({ children, onPress, disabled }: { children?: unknown; onPress?: () => void; disabled?: boolean }) => React.createElement(tag, { onClick: onPress, disabled }, children as never);
  const component = load("src/features/search/HotelWorkProbe.tsx", {
    react: React, "react/jsx-runtime": rootRequire("react/jsx-runtime"),
    "react-native": { AppState: appState, Platform: { OS: options.android === false ? "ios" : "android" }, Pressable: host("button"), Text: host("span"), View: host("div") },
    "expo-updates": { channel: "preview" },
    "../../config/environment": { getRuntimeEnvironment: () => ({ variant: "preview", channel: "preview", apiBaseUrl: "https://staging.kurioticket.com" }) },
    "../../api/travelApi": { travelApi: new Proxy({ hotelWorkProbeAccess: async () => {
      calls++; if (options.deferred) return new Promise(done => { resolveGate = done; });
      return options.approved === false ? { data: { allowed: false } } : grant;
    } }, { get(target, key) { assert.equal(key, "hotelWorkProbeAccess", "no supplier/cache API may be used"); return target[key as keyof typeof target]; } }) },
    "../../storage/sessionStorage": { readSession: async () => ({ token: "fixture-only", user: { id: "test-admin" } }), subscribeSession: (listener: () => void) => { sessionListeners.add(listener); return () => sessionListeners.delete(listener); } },
    "../../storage/sessionEvents": { getSessionRevision: () => revision },
    "./hotelFilterWork.fixture": fixture, "./useHotelFilterOptions": hook, "./hotelWorkProbeController": controller,
    "./useHotelPresentation": presentationHook, "./hotelFilters": engine,
    "./hotelFilterTextLookup": options.invalidText ? { createHotelFilterTextLookup: () => ({ lower: () => "mismatch", clear() {} }) } : textLookup,
  }, { console: { info: (...values: unknown[]) => observations.push(values) },
    setTimeout(callback: () => void, delay: number) { const timer = setTimeout(callback, delay); watchdogs.add(timer); return timer; },
    clearTimeout(timer: ReturnType<typeof setTimeout>) { clearTimeout(timer); watchdogs.delete(timer); } });
  const root = createRoot(dom.window.document.querySelector("main")!);
  await React.act(async () => root.render(React.createElement(React.StrictMode, null, React.createElement(component.HotelWorkProbe as typeof import("./HotelWorkProbe").HotelWorkProbe, { expectedUserId: "test-admin" }))));
  return { dom, observations, watchdogs, calls: () => calls,
    async click(label: string) { const button = [...dom.window.document.querySelectorAll("button")].find(button => button.textContent === label); assert.ok(button); await React.act(async () => button.click()); },
    async wait() { await React.act(async () => { await new Promise(done => setTimeout(done, 1000)); }); },
    async background() { await React.act(async () => { appState.currentState = "background"; appListeners.forEach(listener => listener("background")); }); },
    async changeAccount() { await React.act(async () => { revision++; sessionListeners.forEach(listener => listener()); resolveGate?.(grant); }); },
    async dispose() { await React.act(async () => root.unmount()); assert.equal(watchdogs.size, 0); assert.equal(appListeners.size, 0); assert.equal(sessionListeners.size, 0); dom.window.close(); for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key); } },
  };
}
const grant = { data: { allowed: true, version: 1, fixtureCounts: [3710, 10204], maximumRunMs: 60000 } };

test("private component runs the real hook/engine under StrictMode and releases watchdog without supplier calls", async () => {
  const f = await mount();
  try {
    await f.click("Run 3,710 synthetic offers");
    for (let i = 0; i < 5 && !f.dom.window.document.body.textContent?.includes("terminal: complete"); i++) await f.wait();
    assert.match(f.dom.window.document.body.textContent ?? "", /terminal: complete/);
    assert.equal(f.calls(), 1); assert.equal(f.watchdogs.size, 0);
    assert.ok(f.observations.length > 2 && f.observations.length <= 32);
    assert.doesNotMatch(JSON.stringify(f.observations), /test-admin|fixture-only|rate-0|City Hotel/);
  } finally { await f.dispose(); }
});

test("ineligible iOS and denied server authorization never execute synthetic work", async () => {
  const ios = await mount({ android: false });
  try { assert.equal(ios.dom.window.document.querySelectorAll("button").length, 0); assert.equal(ios.calls(), 0); } finally { await ios.dispose(); }
  const denied = await mount({ approved: false });
  try { await denied.click("Run 3,710 synthetic offers"); assert.equal(denied.observations.length, 0); assert.match(denied.dom.window.document.body.textContent ?? "", /terminal: failed/); } finally { await denied.dispose(); }
});

test("fixed staged probe replaces the real hook inventory and completes only the final fixture", async () => {
  const f = await mount();
  try {
    await f.click("Run staged 3,710 to 10,204 offers");
    for (let i = 0; i < 30 && !f.dom.window.document.body.textContent?.includes("terminal: complete"); i++) await f.wait();
    assert.match(f.dom.window.document.body.textContent ?? "", /terminal: complete/);
    const events = f.observations.map(values => JSON.parse(String(values[1])) as { phase: string; inputCount: number; outcome: string });
    assert.ok(events.some(event => event.phase === "started" && event.inputCount === 3710));
    assert.ok(events.some(event => event.phase === "started" && event.inputCount === 10204));
    assert.equal(events.at(-1)?.inputCount, 10204); assert.equal(events.at(-1)?.outcome, "complete");
    assert.equal(f.calls(), 1); assert.equal(f.watchdogs.size, 0);
  } finally { await f.dispose(); }
});

test("account replacement discards a late gate and background cancels a running probe", async () => {
  const pending = await mount({ deferred: true });
  try { await pending.click("Run 3,710 synthetic offers"); await pending.changeAccount(); assert.equal(pending.observations.length, 0); assert.equal(pending.watchdogs.size, 0); } finally { await pending.dispose(); }
  const active = await mount();
  try { await active.click("Run 10,204 synthetic offers"); await active.background(); assert.match(active.dom.window.document.body.textContent ?? "", /terminal: background/); assert.equal(active.watchdogs.size, 0); } finally { await active.dispose(); }
});

test("a native text differential mismatch fails the approved probe before full presentation work", async () => {
  const f = await mount({ invalidText: true });
  try {
    await f.click("Run 10,204 synthetic offers");
    assert.match(f.dom.window.document.body.textContent ?? "", /terminal: failed/);
    assert.ok(f.observations.every(values => JSON.parse(String(values[1])).inputCount === 0));
    assert.equal(f.calls(), 1); assert.equal(f.watchdogs.size, 0);
  } finally { await f.dispose(); }
});
