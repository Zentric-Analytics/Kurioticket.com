import assert from "node:assert/strict";
import test from "node:test";
import { isSavedMutationReceipt } from "@/shared/savedMutationProtocol";
import { savedMutationReceiptMatchesSearch } from "./savedMutationSearchScope";
import { createSavedItemWriter, createSavedItemRemover, createSavedItemReceiptWriter, createSavedItemReceiptRemover,
  SavedItemNotFoundError, SavedMutationConflictError,
  createSavedItemInputSchema } from "./savedRecentService";

type Item = Record<string, unknown> & { id: string; userId: string };
type Audit = { id?: string; name: string; userId: string; metadata: Record<string, unknown> };
type Command = { userId: string; environment: string; key: string; accountSessionId: string; fingerprint: string; expiresAt: Date; savedItemId: string | null; auditId?: string | null };
type State = { items: Item[]; audit: Audit[]; commands: Command[] };
function makeDatabase(failAudit = false, onLock?: (statement: string) => void) {
  let state: State = { items: [], audit: [], commands: [] };
  let nextItem = 0;
  const itemLocks: unknown[] = [];
  const db = () => ({ $transaction: async (work: (tx: unknown) => Promise<unknown>) => {
    const draft = { items: state.items.map(item => ({ ...item })), audit: [...state.audit], commands: [...state.commands] };
    const model = (type: string) => ({
      findFirst: async ({ where }: { where: Record<string, unknown> }) =>
        draft.items.find(item => item._model === type && Object.entries(where).every(([k, value]) => {
          if (k === "payload" || k === "query") return true; // metadata tested separately
          return JSON.stringify(item[k] ?? null) === JSON.stringify(value ?? null);
        })) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const item: Item = { ...data, id: "saved-" + (++nextItem), userId: String(data.userId), _model: type };
        draft.items.push(item); return item;
      },
      upsert: async ({ where, create }: { where: { userId_signature: { userId: string; signature: string } }; create: Record<string, unknown> }) => {
        const old = draft.items.find(item => item._model === type && item.userId === where.userId_signature.userId && item.signature === where.userId_signature.signature);
        if (old) return old;
        const item: Item = { ...create, id: "saved-" + (++nextItem), userId: String(create.userId), _model: type };
        draft.items.push(item); return item;
      },
      deleteMany: async ({ where }: { where: { id: string; userId: string } }) => {
        const before = draft.items.length;
        draft.items = draft.items.filter(item => !(item._model === type && item.id === where.id && item.userId === where.userId));
        return { count: before - draft.items.length };
      },
    });
    const tx = {
      $executeRaw: async (parts: TemplateStringsArray, key: unknown) => {
        const statement = parts.join("?");
        if (statement.includes("saved-item-retry")) itemLocks.push(key);
        onLock?.(statement);
        return 1;
      },
      savedFlight: model("flight"), savedHotel: model("hotel"),
      savedCar: model("car"), savedSearch: model("search"),
      analyticsEvent: { create: async ({ data }: { data: Audit }) => {
        if (failAudit) throw new Error("Audit write failed");
        const row = { ...data, id: data.id ?? "audit-" + draft.audit.length };
        draft.audit.push(row); return row;
      } },
      savedMutationCommand: {
        findUnique: async ({ where: { userId_environment_key: key } }: { where: { userId_environment_key: Pick<Command, "userId" | "environment" | "key"> } }) =>
          draft.commands.find(command => command.userId === key.userId && command.environment === key.environment && command.key === key.key) ?? null,
        create: async ({ data }: { data: Command }) => { draft.commands.push(data); return data; },
      },
    };
    const value = await work(tx);
    state = draft;
    return value;
  } });
  return { db: db as never, get: () => state, itemLocks };
}
const car = createSavedItemInputSchema.parse({
  type: "car", resultId: "car-001", provider: "partner", modelName: "Sedan",
  categoryLabel: "Economy", pickupLocation: "London", dropoffLocation: "London",
  pickupDate: "2027-01-01", pickupTime: "10:00", dropoffDate: "2027-01-03", dropoffTime: "10:00",
  driverAge: 30, totalPrice: 100, currency: "USD", payload: { result: { id: "car-001" } },
});
const hotel = createSavedItemInputSchema.parse({
  type: "hotel", provider: "partner", hotelName: "Test Hotel", destination: "Paris",
  checkIn: "2027-01-01T00:00:00Z", checkOut: "2027-01-02T00:00:00Z",
  totalPrice: 99, currency: "USD", payload: { hotelResultId: "hotel-001" },
});
const flight = createSavedItemInputSchema.parse({
  type: "flight", provider: "partner", airlineName: "Air Test",
  originAirport: "LOS", destinationAirport: "LHR",
  departureTime: "2027-01-01T10:00:00Z", arrivalTime: "2027-01-01T17:00:00Z",
  price: 100, currency: "USD", payload: { flightResultId: "flight-001" },
});

test("a real Save and Unsave write exactly one auditable event each, for every travel product", async () => {
  for (const input of [flight, hotel, car]) {
    const fixture = makeDatabase();
    const writer = createSavedItemWriter(fixture.db, true);
    const remove = createSavedItemRemover(fixture.db);
    const saved = await writer("user-a", input, { applicationSource: "IOS" });
    assert.equal(fixture.get().audit.length, 1);
    assert.equal(fixture.get().audit[0].name, "saved_item_confirmed");
    assert.equal(fixture.get().audit[0].metadata.product, input.type.toUpperCase());
    assert.equal(fixture.get().audit[0].metadata.recordPurpose, "essential_account_audit");
    assert.equal(fixture.get().audit[0].metadata.applicationSource, "IOS");
    const repeat = await writer("user-a", input, { applicationSource: "ANDROID" });
    assert.equal(repeat.id, saved.id);
    assert.equal(fixture.get().audit.length, 1, "idempotent save must not be another user action");
    await assert.rejects(() => remove("user-b", { type: input.type, id: saved.id }), SavedItemNotFoundError);
    assert.equal(fixture.get().audit.length, 1);
    await remove("user-a", { type: input.type, id: saved.id }, { applicationSource: "ANDROID" });
    assert.equal(fixture.get().items.length, 0);
    assert.equal(fixture.get().audit.length, 2);
    assert.equal(fixture.get().audit[1].name, "saved_item_removed");
    assert.equal(fixture.get().audit[1].metadata.product, input.type.toUpperCase());
    assert.equal(fixture.get().audit[1].metadata.recordPurpose, "essential_account_audit");
    assert.equal(fixture.get().audit[1].metadata.applicationSource, "ANDROID");
    assert.equal(fixture.get().audit[1].metadata.savedItemId, saved.id);
  }
});

test("account audit failure rolls back a saved mutation, preventing false success", async () => {
  const fixture = makeDatabase(true);
  const writer = createSavedItemWriter(fixture.db, true);
  await assert.rejects(() => writer("user-a", car));
  assert.equal(fixture.get().items.length, 0);
  assert.equal(fixture.get().audit.length, 0);
});

test("repeat Unsaves do not produce duplicate records", async () => {
  const fixture = makeDatabase();
  const writer = createSavedItemWriter(fixture.db, true);
  const remove = createSavedItemRemover(fixture.db);
  const saved = await writer("user-a", car);
  await remove("user-a", { type: "car", id: saved.id });
  await assert.rejects(() => remove("user-a", { type: "car", id: saved.id }), SavedItemNotFoundError);
  assert.equal(fixture.get().audit.length, 2);
});

const commandExpiry = new Date(Date.now() + 60_000);
const command = (key: string, accountSessionId = "session-a") => ({ key, expiresAt: commandExpiry, accountSessionId });

test("an optional search is fixed at mutation time without recording it in the essential audit", async t => {
  const previous = process.env.AUTH_SECRET;
  process.env.AUTH_SECRET = "test-only-saved-receipt-scope-fixture-secret";
  t.after(() => {
    if (previous === undefined) delete process.env.AUTH_SECRET;
    else process.env.AUTH_SECRET = previous;
  });
  const fixture = makeDatabase();
  const write = createSavedItemReceiptWriter(fixture.db, true);
  const remove = createSavedItemReceiptRemover(fixture.db);
  const searchRequestId = "3f9c2c09-c2b2-4bc4-b0bb-a89f02aac11b";
  const otherRequestId = "d425eef9-263a-4c89-9fe9-f61ae2f356a8";
  const scoped = { ...command("save"), searchRequestId };
  const saved = await write("user-a", hotel, {}, scoped);
  const scope = fixture.get().commands[0];
  assert.ok(saved.mutationReceipt);
  assert.equal(savedMutationReceiptMatchesSearch(scope, saved.mutationReceipt, searchRequestId), true);
  assert.equal(savedMutationReceiptMatchesSearch(scope, saved.mutationReceipt, otherRequestId), false);
  assert.equal(savedMutationReceiptMatchesSearch({ ...scope, accountSessionId: "session-b" }, saved.mutationReceipt, searchRequestId), false);
  assert.ok(!JSON.stringify(fixture.get()).includes(searchRequestId));
  await assert.rejects(() => write("user-a", hotel, {}, command("save")), SavedMutationConflictError);
  await assert.rejects(() => write("user-a", hotel, {}, { ...scoped, searchRequestId: otherRequestId }), SavedMutationConflictError);
  assert.deepEqual(await write("user-a", hotel, {}, { ...scoped, searchScopeAllowed: false }), saved);

  const deletion = { type: "hotel", id: saved.item.id } as const;
  const denied = { ...command("remove"), searchRequestId, searchScopeAllowed: false };
  const unsaved = await remove("user-a", deletion, {}, denied);
  assert.ok(unsaved.mutationReceipt);
  assert.equal(savedMutationReceiptMatchesSearch(fixture.get().commands[1], unsaved.mutationReceipt, searchRequestId), false);
  assert.deepEqual(await remove("user-a", deletion, {}, { ...denied, searchScopeAllowed: true }), unsaved);
  assert.equal(fixture.get().audit.length, 2);
});

test("each keyed result mutation returns its exact commit receipt and replays without duplicating it", async () => {
  for (const input of [flight, hotel, car]) {
    const fixture = makeDatabase();
    const write = createSavedItemReceiptWriter(fixture.db, true);
    const remove = createSavedItemReceiptRemover(fixture.db);
    const saved = await write("user-a", input, { applicationSource: "ANDROID" }, command("save"));
    assert.ok(isSavedMutationReceipt(saved.mutationReceipt));
    assert.equal(fixture.get().audit[0].id, saved.mutationReceipt);
    assert.equal(fixture.get().commands[0].auditId, saved.mutationReceipt);
    assert.equal(fixture.get().commands[0].accountSessionId, "session-a");
    assert.deepEqual(await write("user-a", input, {}, command("save")), saved);

    const deletion = { type: input.type, id: saved.item.id };
    const unsaved = await remove("user-a", deletion, { applicationSource: "ANDROID" }, command("unsave"));
    assert.ok(isSavedMutationReceipt(unsaved.mutationReceipt));
    assert.notEqual(unsaved.mutationReceipt, saved.mutationReceipt);
    assert.equal(fixture.get().audit[1].id, unsaved.mutationReceipt);
    assert.equal(fixture.get().audit[1].metadata.resultId, fixture.get().audit[0].metadata.resultId);
    assert.deepEqual(await remove("user-a", deletion, {}, command("unsave")), unsaved);
    assert.equal(fixture.get().audit.length, 2);
    assert.equal(fixture.get().commands.length, 2);
  }
});

test("a command is bound to its normalized input, method, account and originating session", async () => {
  const fixture = makeDatabase();
  const write = createSavedItemReceiptWriter(fixture.db, true);
  const remove = createSavedItemReceiptRemover(fixture.db);
  assert.equal(car.type, "car");
  const saved = await write("user-a", car, {}, command("same-key"));
  await assert.rejects(() => write("user-a", { ...car, totalPrice: 110 }, {}, command("same-key")), SavedMutationConflictError);
  await assert.rejects(() => write("user-a", car, {}, command("same-key", "session-b")), SavedMutationConflictError);
  await assert.rejects(() => remove("user-a", { type: "car", id: saved.item.id }, {}, command("same-key")), SavedMutationConflictError);
  const other = await write("user-b", car, {}, command("same-key", "session-b"));
  assert.ok(isSavedMutationReceipt(other.mutationReceipt));
  assert.notEqual(other.mutationReceipt, saved.mutationReceipt);
  assert.equal(fixture.get().items.length, 2);
  assert.equal(fixture.get().audit.length, 2);
});

test("a no-op POST consumes its key and a stale replay never recreates or substitutes an item", async () => {
  const fixture = makeDatabase();
  const write = createSavedItemReceiptWriter(fixture.db, true);
  const remove = createSavedItemReceiptRemover(fixture.db);
  const original = await write("user-a", hotel, {}, command("save"));
  const noChange = await write("user-a", hotel, {}, command("already-saved"));
  assert.deepEqual(noChange, { item: original.item });
  assert.equal(fixture.get().audit.length, 1);
  await remove("user-a", { type: "hotel", id: original.item.id }, {}, command("unsave"));
  for (const key of ["save", "already-saved"]) {
    await assert.rejects(() => write("user-a", hotel, {}, command(key)), SavedMutationConflictError);
  }
  assert.equal(fixture.get().items.length, 0);
  const replacement = await write("user-a", hotel, {}, command("replacement"));
  assert.notEqual(replacement.item.id, original.item.id);
  await assert.rejects(() => write("user-a", hotel, {}, command("save")), SavedMutationConflictError);
  await remove("user-a", { type: "hotel", id: original.item.id }, {}, command("unsave"));
  assert.equal(fixture.get().items[0].id, replacement.item.id);
  assert.equal(fixture.get().audit.length, 3);
});

test("a missing DELETE consumes its key and real Saved Search receipts identify essential account audits", async () => {
  const fixture = makeDatabase();
  const write = createSavedItemReceiptWriter(fixture.db, true);
  const remove = createSavedItemReceiptRemover(fixture.db);
  const missing = { type: "search", id: "saved-1" } as const;
  await assert.rejects(() => remove("user-a", missing, {}, command("missing")), SavedItemNotFoundError);
  assert.equal(fixture.get().commands[0].savedItemId, null);
  assert.equal(fixture.get().audit.length, 0);
  const input = createSavedItemInputSchema.parse({ type: "search", searchType: "package", label: "Package", query: {} });
  const saved = await write("user-a", input, {}, command("save-search"));
  assert.ok(isSavedMutationReceipt(saved.mutationReceipt));
  assert.deepEqual(await write("user-a", input, {}, command("save-search")), saved);
  assert.deepEqual(await write("user-a", input, {}, command("already-saved-search")), { item: saved.item });
  assert.equal(saved.item.id, missing.id);
  await assert.rejects(() => remove("user-a", missing, {}, command("missing")), SavedItemNotFoundError);
  assert.equal(fixture.get().items.length, 1);
  const removed = await remove("user-a", missing, {}, command("remove-search"));
  assert.ok(isSavedMutationReceipt(removed.mutationReceipt));
  assert.notEqual(removed.mutationReceipt, saved.mutationReceipt);
  assert.deepEqual(await remove("user-a", missing, {}, command("remove-search")), removed);
  assert.deepEqual(fixture.get().audit.map(({ id, name, metadata }) => [id, name, metadata.product, metadata.savedType, metadata.recordPurpose]), [
    [saved.mutationReceipt, "saved_item_confirmed", "PACKAGE", "search", "essential_account_audit"],
    [removed.mutationReceipt, "saved_item_removed", "PACKAGE", "search", "essential_account_audit"],
  ]);
});

test("an account audit write failure rolls back the command and the item", async () => {
  const fixture = makeDatabase(true);
  await assert.rejects(() => createSavedItemReceiptWriter(fixture.db, true)("user-a", hotel, {}, command("save")));
  assert.equal(fixture.get().items.length, 0);
  assert.equal(fixture.get().commands.length, 0);
  assert.equal(fixture.get().audit.length, 0);
});

test("different commands serialize equivalent Hotels on the same lock without sharing a receipt", async () => {
  const fixture = makeDatabase();
  const write = createSavedItemReceiptWriter(fixture.db, true);
  const first = await write("user-a", hotel, {}, command("save"));
  const shiftedPrice = { ...hotel, totalPrice: 110, currency: "EUR" };
  const second = await write("user-a", shiftedPrice, {}, command("different-command"));
  assert.equal(fixture.itemLocks.length, 2);
  assert.equal(fixture.itemLocks[0], fixture.itemLocks[1]);
  assert.equal(second.item.id, first.item.id);
  assert.equal(second.mutationReceipt, undefined);
  await assert.rejects(() => write("user-a", shiftedPrice, {}, command("save")), SavedMutationConflictError);
  assert.equal(fixture.get().audit.length, 1);
});

test("a command that expires while waiting for its advisory lock cannot authorize a write", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 8) });
  const fixture = makeDatabase(false, statement => {
    if (statement.includes("saved-mutation-command")) t.mock.timers.tick(1);
  });
  const write = createSavedItemReceiptWriter(fixture.db, true);
  const parsedEarlier = { ...command("expires-while-locked"), expiresAt: new Date(Date.now() + 1) };
  await assert.rejects(() => write("user-a", car, {}, parsedEarlier), SavedMutationConflictError);
  assert.equal(fixture.get().items.length, 0);
  assert.equal(fixture.get().commands.length, 0);
  assert.equal(fixture.get().audit.length, 0);
});
