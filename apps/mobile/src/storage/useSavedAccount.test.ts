import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import type { CreateMobileSavedItemResponse, DeleteMobileSavedItemResponse, MobileSavedItem, NativeSavedSearchIntent } from "../api/travelApi";
import { isSavedMutationReceipt } from "../../../../src/shared/savedMutationProtocol";
import { createNativeActivityDelivery } from "../features/privacy/nativeActivityDelivery";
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
  let knownSearch = true;
  const searchId = "413c59f9-27bc-4d1b-b552-11277307ddc3";
  const saveReceipt = "6c8e883c-fd40-4505-96c5-50bd76b97dd8";
  const removeReceipt = "6c8e883c-fd40-4505-96c5-50bd76b97dd9";
  const receipts: Array<{ action: string; eventId: string; requestId: string; mutationReceipt: string; resultId: string }> = [];
  const commands: Array<NativeSavedSearchIntent | undefined> = [];
  let eventSequence = 0;
  const identity = { trackingContext: () => context };
  const tracker = load<typeof import("../features/privacy/nativeSavedTracking")>("../features/privacy/nativeSavedTracking", {
    "expo-crypto": { randomUUID: () => `413c59f9-27bc-4d1b-b552-${String(++eventSequence).padStart(12, "0")}` },
    "react-native": { Platform: { OS: "android" } },
    "../../../../../src/shared/savedMutationProtocol": { isSavedMutationReceipt },
    "./visitorIdentity": { visitorIdentity: identity },
    "./journeyEvents": { journeyEvents: { hasSearch: (requestId: string) => knownSearch && requestId === searchId } },
    "./nativeInteractionDelivery": { deliverNativeInteraction: (event: typeof receipts[number]) => receipts.push(event) },
  });
  type List = { items: MobileSavedItem[]; summary: Record<string, number> };
  let acknowledge!: (value: CreateMobileSavedItemResponse) => void;
  let missingDelete = false;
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
    create: (_value, intent) => {
      commands.push(intent);
      writes++;
      return new Promise<CreateMobileSavedItemResponse>(resolve => { acknowledge = result => { remote = [result.item]; resolve(result); }; });
    },
    remove: async (_type, _id, intent): Promise<DeleteMobileSavedItemResponse> => {
      commands.push(intent);
      writes++;
      remote = [];
      if (missingDelete) throw Object.assign(new Error("Saved item was not found"), { status: 404 });
      return { success: true, mutationReceipt: removeReceipt };
    },
    readDestinations: async () => [], writeDestinations: async () => undefined,
    readFlights: async () => [], writeFlights: async () => undefined,
  });
  const actions = load<typeof import("./useCanonicalSaved")>("useCanonicalSaved", {
    "./useSavedAccount": { useSavedAccount: () => owner },
    "./favoriteAccess": { favoriteAction: () => "toggle" },
    "../features/privacy/nativeSavedTracking": tracker,
  }).useSavedActions();
  const hotel = { id: "hotel-receipt", name: "Example Hotel", provider: "KAYAK", totalPrice: 100, currency: "USD" } as import("../api/travelApi").HotelResult;
  const params = { destination: "Paris", checkIn: "2030-01-01", checkOut: "2030-01-03" };
  const item = { id: "confirmed", type: "hotel", hotelName: hotel.name, provider: hotel.provider, checkIn: params.checkIn, checkOut: params.checkOut, payload: { result: hotel }, createdAt: "2030-01-01" } as MobileSavedItem;
  const toggle = () => actions.toggleHotel(hotel, params, searchId);
  const turn = () => new Promise<void>(resolve => setImmediate(resolve));
  await owner.refresh();
  const pendingRead = owner.refresh();
  await Promise.resolve();
  const save = toggle();
  await toggle();
  assert.equal(writes, 1);
  assert.equal(receipts.length, 0);
  assert.equal(commands[0]?.requestId, searchId);
  assert.equal(commands[0]?.context, 1);
  acknowledge({ item, mutationReceipt: saveReceipt });
  await turn();
  assert.deepEqual(receipts.map(row => row.action), ["saved_item_confirmed"], "the read is still held");
  assert.equal(receipts[0].mutationReceipt, saveReceipt);
  assert.equal(receipts[0].requestId, searchId);
  assert.equal(receipts[0].resultId, hotel.id);
  await save;
  const reconciliation = owner.refresh();
  read({ items: [], summary: {} });
  await Promise.all([pendingRead, reconciliation]);
  assert.equal(owner.snapshot().items[0]?.id, item.id);
  assert.equal(stored[0]?.id, item.id);
  assert.match(owner.snapshot().error, /saved changes remain available/);
  await toggle();
  assert.deepEqual(receipts.map(row => row.action), ["saved_item_confirmed", "saved_item_removed"]);
  assert.equal(commands[1]?.requestId, searchId);
  assert.equal(commands[1]?.context, 1);
  assert.equal(receipts[1].mutationReceipt, removeReceipt);
  assert.notEqual(receipts[0].eventId, receipts[1].eventId);

  const legacyAcknowledgment = toggle();
  acknowledge({ item });
  await legacyAcknowledgment;
  assert.equal(owner.snapshot().items[0]?.id, item.id);
  assert.equal(receipts.length, 2, "an older server's save ACK still succeeds without Analytics linkage");
  missingDelete = true;
  await toggle();
  assert.equal(owner.snapshot().items.length, 0, "an already absent item is reconciled locally");
  assert.equal(receipts.length, 2, "404 is not a confirmed mutation");
  missingDelete = false;

  knownSearch = false;
  const unavailableAtTap = toggle();
  knownSearch = true;
  acknowledge({ item, mutationReceipt: saveReceipt });
  await unavailableAtTap;
  assert.equal(receipts.length, 2, "a reference learned after tap cannot be retroactively attached");
  assert.equal(commands.at(-1), undefined);
  await actions.remove("hotel", item.id);
  assert.equal(receipts.length, 2, "an independent Saved-screen removal never attaches to a search");
  assert.equal(commands.at(-1), undefined);

  const consentPending = toggle();
  context = null;
  acknowledge({ item, mutationReceipt: saveReceipt });
  await consentPending;
  assert.equal(owner.snapshot().items[0]?.id, item.id);
  assert.equal(receipts.length, 2);
  await toggle(); // Saving and removing still work after withdrawal.
  assert.equal(owner.snapshot().items.length, 0);

  context = 2;
  const formerOwnerPending = toggle();
  owner.deactivate(); // Both sign-out and replacement deactivate the former repository.
  context = 3;
  acknowledge({ item, mutationReceipt: saveReceipt });
  await formerOwnerPending;
  await turn();
  assert.equal(owner.snapshot().items.length, 0);
  assert.deepEqual(stored, []);
  assert.equal(receipts.length, 2);
});

test("native Saved activity retries reuse one event and mutation receipt", async () => {
  let settle!: () => void;
  const complete = new Promise<void>(resolve => { settle = resolve; });
  const event = { eventId: "413c59f9-27bc-4d1b-b552-11277307ddc3", mutationReceipt: "6c8e883c-fd40-4505-96c5-50bd76b97dd8" };
  const attempts: typeof event[] = [];
  const delivery = createNativeActivityDelivery<typeof event>({
    context: () => 1,
    delay: async () => undefined,
    async send(payload) {
      attempts.push(payload);
      if (attempts.length === 1) throw Error("intermittent network");
      settle();
      return { retryable: false };
    },
  });
  delivery.deliver(event, 1);
  await complete;
  assert.deepEqual(attempts, [event, event]);
  assert.equal(attempts[0], attempts[1]);
});
