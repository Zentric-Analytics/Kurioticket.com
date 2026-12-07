import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import type { MobileSavedItem } from "../api/travelApi";
import { SavedRepository } from "./savedRepositoryCore";
import type { useSavedSelection } from "./useCanonicalSaved";
import type { useSavedAccountRefresh } from "./useSavedAccount";

const requireRoot = createRequire(path.resolve("../../package.json"));
const React = requireRoot("react") as typeof import("react");
const { createRoot } = requireRoot("react-dom/client") as typeof import("react-dom/client");
const { JSDOM } = requireRoot("jsdom") as typeof import("jsdom");

function load<T>(name: string, bindings: Record<string, unknown>): T {
  const exports = {};
  runInNewContext(ts.transpileModule(readFileSync(`src/storage/${name}.ts`, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, require: (key: string) => key === "react" ? React : bindings[key] ?? {} });
  return exports as T;
}

test("only focused screens refresh Saved while scrolling and unrelated changes stay local to cards", async () => {
  const dom = new JSDOM("<main></main>");
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true });
  }

  let requests = 0;
  const owner = new SavedRepository("one", {
    readCache: async () => [], writeCache: async () => undefined,
    list: async () => { requests++; return { items: [], summary: {} }; },
    create: async value => ({ item: { ...value, id: "saved", createdAt: "2026-12-07" } as MobileSavedItem }),
    remove: async () => undefined,
    readDestinations: async () => [], writeDestinations: async () => undefined,
    readFlights: async () => [], writeFlights: async () => undefined,
  });
  const session = { user: { id: "one" }, expires: "2100-01-01" };
  const foreground = new Set<(state: string) => void>();
  const focused = React.createContext(true);
  const account = load<{ useSavedAccountRefresh: typeof useSavedAccountRefresh }>("useSavedAccount", {
    "./sessionEvents": { getSessionRevision: () => 0 },
    "./sessionStorage": { readSession: async () => session, subscribeSession() {} },
    "./savedRepository": { savedRepositoryFor: () => owner },
    "react-native": { AppState: { addEventListener(_: string, listener: (state: string) => void) {
      foreground.add(listener);
      return { remove: () => foreground.delete(listener) };
    } } },
    "expo-router": { useFocusEffect(effect: () => void | (() => void)) {
      const active = React.useContext(focused);
      React.useEffect(() => active ? effect() : undefined, [active, effect]);
    } },
  });
  const { useSavedSelection: selectSaved } = load<{ useSavedSelection: typeof useSavedSelection }>("useCanonicalSaved", { "./useSavedAccount": account });
  const renders = new Map<number, number>();
  const Card = React.memo(function Card({ id }: { id: number }) {
    selectSaved(value => value.cars.has(String(id)));
    renders.set(id, (renders.get(id) ?? 0) + 1);
    return null;
  });
  function Results({ start }: { start: number }) {
    account.useSavedAccountRefresh();
    return Array.from({ length: 12 }, (_, index) => React.createElement(Card, { key: start + index, id: start + index }));
  }

  const root = createRoot(dom.window.document.querySelector("main")!);
  const render = (start: number, active = true) => React.act(async () => {
    root.render(React.createElement(focused.Provider, { value: active }, React.createElement(Results, { start })));
  });
  try {
    await render(0);
    assert.equal(requests, 1);
    await render(4);
    assert.equal(requests, 1, "four newly mounted cards do not fetch");
    const before = new Map(renders);
    await React.act(async () => { await owner.toggleDestination("fr-paris"); });
    assert.deepEqual(renders, before, "an unrelated save and its reconciliation do not render Car cards");
    assert.equal(requests, 2);

    await render(4, false);
    assert.equal(foreground.size, 0);
    await render(4);
    assert.equal(requests, 3, "returning to results refreshes the account");
    assert.equal(foreground.size, 1);
    await React.act(async () => foreground.forEach(notify => { notify("background"); notify("active"); notify("active"); }));
    assert.equal(requests, 4, "concurrent foreground notifications coalesce");
  } finally {
    await React.act(async () => root.unmount());
    dom.window.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
