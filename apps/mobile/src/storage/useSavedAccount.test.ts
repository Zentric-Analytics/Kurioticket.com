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

test("Saved receipts follow server acknowledgments once and respect withdrawal and account loss", async () => {
  let context: number | null = 1;
  const receipts: string[] = [];
  const identity = { trackingContext: () => context };
  const tracker = load<typeof import("../features/privacy/nativeSavedTracking")>("../features/privacy/nativeSavedTracking", {
    "expo-crypto": { randomUUID: () => "413c59f9-27bc-4d1b-b552-11277307ddc3" },
    "./visitorIdentity": { visitorIdentity: identity },
    "./nativeInteractionDelivery": { deliverNativeInteraction: (event: { action: string }) => receipts.push(event.action) },
  });
  type Write = { item: MobileSavedItem };
  type List = { items: MobileSavedItem[]; summary: Record<string, number> };
  let acknowledge!: (value: Write) => void;
  let read!: (value: List) => void;
  let remote: MobileSavedItem[] = [];
  let stored: MobileSavedItem[] = [];
  let getCalls = 0;
  let writes = 0;
  const oldRead = new Promise<List>(resolve => { read = resolve; });
  const owner = new SavedRepository("first", {
    readCache: async () => [],
    writeCache: async (_owner, items) => { stored = items; },
    list: async () => {
      if (++getCalls === 2) return oldRead;
      if (getCalls === 3) throw new Error("Offline after write");
      return { items: remote, summary: {} };
    },
    create: () => {
      writes++;
      return new Promise<Write>(resolve => { acknowledge = result => { remote = [result.item]; resolve(result); }; });
    },
    remove: async () => { writes++; remote = []; },
    readDestinations: async () => [], writeDestinations: async () => undefined,
    readFlights: async () => [], writeFlights: async () => undefined,
  });
  const actions = load<typeof import("./useCanonicalSaved")>("useCanonicalSaved", {
    "./useSavedAccount": { useSavedAccount: () => owner },
    "./favoriteAccess": { favoriteAction: () => "toggle" },
    "./savedMapping": { mapHotelToSaved: () => true },
    "../features/privacy/visitorIdentity": { visitorIdentity: identity },
    "../features/privacy/nativeSavedTracking": tracker,
  }).useSavedActions();
  const hotel = { id: "hotel-receipt", name: "Example Hotel", provider: "KAYAK", totalPrice: 100, currency: "USD" } as import("../api/travelApi").HotelResult;
  const params = { destination: "Paris", checkIn: "2030-01-01", checkOut: "2030-01-03" };
  const item = { id: "confirmed", type: "hotel", hotelName: hotel.name, provider: hotel.provider, checkIn: params.checkIn, checkOut: params.checkOut, payload: { result: hotel }, createdAt: "2030-01-01" } as MobileSavedItem;
  const toggle = () => actions.toggleHotel(hotel, params, "413c59f9-27bc-4d1b-b552-11277307ddc3");
  const turn = () => new Promise<void>(resolve => setImmediate(resolve));
  await owner.refresh();
  const pendingRead = owner.refresh();
  await Promise.resolve();
  const save = toggle();
  await toggle();
  assert.equal(writes, 1);
  assert.deepEqual(receipts, []);
  acknowledge({ item });
  await turn();
  assert.deepEqual(receipts, ["saved_item_confirmed"], "the read is still held");
  await save;
  const reconciliation = owner.refresh();
  read({ items: [], summary: {} });
  await Promise.all([pendingRead, reconciliation]);
  assert.equal(owner.snapshot().items[0]?.id, item.id);
  assert.equal(stored[0]?.id, item.id);
  assert.match(owner.snapshot().error, /saved changes remain available/);
  await toggle();
  assert.deepEqual(receipts, ["saved_item_confirmed", "saved_item_removed"]);

  const consentPending = toggle();
  context = null;
  acknowledge({ item });
  await consentPending;
  assert.equal(owner.snapshot().items[0]?.id, item.id);
  assert.equal(receipts.length, 2);
  await toggle(); // Saving and removing still work after withdrawal.
  assert.equal(owner.snapshot().items.length, 0);

  context = 2;
  const formerOwnerPending = toggle();
  owner.deactivate(); // Both sign-out and replacement deactivate the former repository.
  context = 3;
  acknowledge({ item });
  await formerOwnerPending;
  await turn();
  assert.equal(owner.snapshot().items.length, 0);
  assert.deepEqual(stored, []);
  assert.equal(receipts.length, 2);
});
