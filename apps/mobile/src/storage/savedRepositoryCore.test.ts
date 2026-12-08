import assert from "node:assert/strict";
import test from "node:test";
import type { CarResult, CreateMobileSavedItem, CreateMobileSavedItemResponse, DeleteMobileSavedItemResponse, FlightResult, HotelResult, MobileSavedItem } from "../api/travelApi";
import { carSavedSignature, flightSavedSignature, mapCarToSaved, mapFlightToSaved } from "./savedMapping";
import { SavedRepository, type SavedRepositoryDependencies } from "./savedRepositoryCore";

const flight = (id = "offer-old", provider = "duffel", departureTime = "2030-01-01T10:00:00Z") => ({
  id, provider, airlineName: "Example Air", originAirport: "LOS", destinationAirport: "LHR",
  departureTime, arrivalTime: "2030-01-01T16:00:00Z", price: 500, currency: "USD",
} as FlightResult);
const car = { id: "car-1", modelName: "Toyota Corolla", categoryLabel: "Compact", pickupLocation: "Lagos Airport", returnLocation: "Lagos Airport", rentalCompanyName: "Acme Cars", offers: [{ id: "offer-1", bookingProviderName: "Provider", rentalCompanyName: "Acme Cars", totalPrice: 120, pricePerDay: 60, currency: "USD" }] } as unknown as CarResult;
const carParams = { pickupLocation: "Lagos Airport", dropoffLocation: "Lagos Airport", pickupDate: "2030-01-01", pickupTime: "10:00", dropoffDate: "2030-01-03", dropoffTime: "10:00", driverAge: "30" };
const serverItem = (value: FlightResult, id = "saved-1") => ({
  ...mapFlightToSaved(value), id, createdAt: "2030-01-01T00:00:00Z",
} as MobileSavedItem);
const deferred = <T>() => { let resolve!: (value: T) => void; let reject!: (error: Error) => void; const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; }); return { promise, resolve, reject }; };
function harness(initial: MobileSavedItem[] = []) {
  let remote = [...initial];
  const creates: CreateMobileSavedItem[] = [];
  const removes: string[] = [];
  let createImpl: (value: CreateMobileSavedItem) => Promise<CreateMobileSavedItemResponse> = async value => {
    const item = { ...value, id: `saved-${creates.length}`, createdAt: new Date().toISOString() } as MobileSavedItem;
    remote = [...remote, item]; return { item };
  };
  let removeImpl: (type: MobileSavedItem["type"], id: string) => Promise<DeleteMobileSavedItemResponse | void> = async (_type, id) => { remote = remote.filter(item => item.id !== id); };
  const dependencies: SavedRepositoryDependencies = {
    readCache: async () => remote, writeCache: async () => undefined, list: async () => ({ items: remote, summary: {} }),
    create: value => { creates.push(value); return createImpl(value); }, remove: (type, id) => { removes.push(id); return removeImpl(type, id); },
    readDestinations: async () => [], writeDestinations: async () => undefined, readFlights: async () => [], writeFlights: async () => undefined,
  };
  const repository = new SavedRepository("user", dependencies);
  return { repository, dependencies, creates, removes, setCreate: (fn: typeof createImpl) => { createImpl = fn; }, setRemove: (fn: typeof removeImpl) => { removeImpl = fn; } };
}

test("a failed concurrent save cannot roll back another successful save", async () => {
  const h = harness(); await h.repository.refresh();
  const failed = deferred<{ item: MobileSavedItem }>();
  const successfulFlight = flight("b", "other-provider");
  h.setCreate(value => value.provider === "duffel" ? failed.promise : Promise.resolve({ item: { ...value, id: "successful", createdAt: "2030-01-01" } as MobileSavedItem }));
  const first = h.repository.toggleFlight(flight());
  const rejected = assert.rejects(first, /offline/);
  await h.repository.toggleFlight(successfulFlight);
  failed.reject(new Error("offline")); await rejected;
  assert.equal(h.repository.snapshot().flights.has(flightSavedSignature(successfulFlight)), true);
  assert.equal(h.repository.snapshot().flights.has(flightSavedSignature(flight())), false);
});
test("deactivation during a request clears private data and ignores late responses", async () => {
  const h = harness([serverItem(flight())]); await h.repository.refresh();
  const pending = deferred<{ item: MobileSavedItem }>(); h.setCreate(() => pending.promise);
  const operation = h.repository.toggleFlight(flight("second", "other-provider"));
  h.repository.deactivate();
  pending.resolve({ item: serverItem(flight("second", "other-provider")) }); await operation;
  assert.equal(h.repository.snapshot().items.length, 0);
  await assert.rejects(h.repository.toggleFlight(flight()), /Account changed/);
});
test("late cleanup cannot erase a replacement repository's newer account cache", async () => {
  let cache: MobileSavedItem[] = [];
  const item = serverItem(flight());
  const deps: SavedRepositoryDependencies = { readCache: async () => cache, writeCache: async (_user, items) => { cache = items; }, list: async () => ({ items: [item], summary: {} }), create: async () => ({ item }), remove: async () => undefined, readDestinations: async () => [], writeDestinations: async () => undefined, readFlights: async () => [], writeFlights: async () => undefined };
  const old = new SavedRepository("same-account", deps); await old.refresh();
  old.deactivate(() => false); // The registry has already installed a new owner.
  const replacement = new SavedRepository("same-account", deps); await replacement.refresh();
  assert.equal(cache[0].id, item.id); assert.equal(old.snapshot().items.length, 0);
});

test("canonical flight identity ignores transient offer ids but preserves provider and departure", () => {
  assert.equal(flightSavedSignature(flight("same")), flightSavedSignature(flight("same")));
  assert.equal(flightSavedSignature(flight("offer-old")), flightSavedSignature(flight("offer-new")));
  assert.notEqual(flightSavedSignature(flight("offer", "duffel", "2030-01-01T10:00:00Z")), flightSavedSignature(flight("offer", "duffel", "2030-01-01T11:00:00Z")));
  assert.notEqual(flightSavedSignature(flight("offer", "duffel")), flightSavedSignature(flight("offer", "amadeus")));
});

test("save and remove publish optimistic and final canonical snapshots", async () => {
  const save = harness(); await save.repository.refresh();
  const saveSnapshots: boolean[] = []; save.repository.subscribe(value => saveSnapshots.push(value.flights.has(flightSavedSignature(flight()))));
  await save.repository.toggleFlight(flight());
  assert.equal(saveSnapshots.includes(true), true); assert.equal(save.repository.snapshot().flights.has(flightSavedSignature(flight())), true);
  const remove = harness([serverItem(flight())]); await remove.repository.refresh();
  const removeSnapshots: boolean[] = []; remove.repository.subscribe(value => removeSnapshots.push(value.flights.has(flightSavedSignature(flight()))));
  await remove.repository.toggleFlight(flight("offer-new"));
  assert.equal(removeSnapshots.includes(false), true); assert.deepEqual(remove.removes, ["saved-1"]); assert.equal(remove.creates.length, 0);
  assert.equal(remove.repository.snapshot().flights.has(flightSavedSignature(flight())), false);
});

test("Car save and remove reconcile through the account repository", async () => {
  const h = harness(); await h.repository.refresh();
  await h.repository.toggleCar(car, carParams);
  const signature = carSavedSignature(car, carParams)!;
  assert.equal(h.repository.snapshot().cars.has(signature), true);
  assert.equal(h.creates[0]?.type, "car");
  assert.deepEqual((h.creates[0]?.payload as { searchParams?: unknown }).searchParams, carParams);
  await h.repository.toggleCar(car, carParams);
  assert.equal(h.repository.snapshot().cars.has(signature), false);
  assert.deepEqual(h.removes, ["saved-1"]);
});

test("Car identity includes the complete rental context", async () => {
  const h = harness(); await h.repository.refresh();
  await h.repository.toggleCar(car, carParams);
  const laterTrip = { ...carParams, pickupDate: "2030-02-01", dropoffDate: "2030-02-03" };
  assert.notEqual(carSavedSignature(car, carParams), carSavedSignature(car, laterTrip));
  await h.repository.toggleCar(car, laterTrip);
  assert.equal(h.creates.length, 2);
  assert.deepEqual(h.removes, []);
});

test("persisted server hashes do not replace the canonical Car identity", async () => {
  const { resultId: _omittedResultId, ...persisted } = mapCarToSaved(car, carParams)!;
  const saved = { ...persisted, signature: "server-sha256", id: "saved-car", createdAt: "2030-01-01T00:00:00Z" } as MobileSavedItem;
  const h = harness([saved]); await h.repository.refresh();
  assert.equal(h.repository.snapshot().cars.has(carSavedSignature(car, carParams)!), true);
  await h.repository.toggleCar(car, carParams);
  assert.deepEqual(h.removes, ["saved-car"]);
  assert.equal(h.creates.length, 0);
});

test("Any-age and explicit age-18 Cars keep distinct identities", () => {
  assert.notEqual(carSavedSignature(car, { ...carParams, driverAge: "18-70" }), carSavedSignature(car, { ...carParams, driverAge: "18" }));
});

test("rapid duplicate Car toggles serialize one mutation per rental context", async () => {
  const h = harness(); await h.repository.refresh();
  const pending = deferred<{ item: MobileSavedItem }>();
  h.setCreate(() => pending.promise);
  const first = h.repository.toggleCar(car, carParams);
  await h.repository.toggleCar(car, carParams);
  assert.equal(h.creates.length, 1);
  assert.deepEqual(h.removes, []);
  pending.resolve({ item: { ...mapCarToSaved(car, carParams), id: "saved-car", createdAt: "2030-01-01T00:00:00Z" } as MobileSavedItem });
  await first;
});

test("rapid duplicate toggles allow one mutation while different flights remain concurrent", async () => {
  const h = harness(); await h.repository.refresh(); const first = deferred<{ item: MobileSavedItem }>(); const second = deferred<{ item: MobileSavedItem }>();
  h.setCreate(value => h.creates.length === 1 ? first.promise : second.promise);
  const a = h.repository.toggleFlight(flight("a"));
  await h.repository.toggleFlight(flight("a-refresh"));
  const bFlight = { ...flight("b"), departureTime: "2030-01-02T10:00:00Z", arrivalTime: "2030-01-02T16:00:00Z" };
  const b = h.repository.toggleFlight(bFlight);
  assert.equal(h.creates.length, 2); assert.deepEqual(h.removes, []);
  first.resolve({ item: serverItem(flight("a"), "saved-a") }); second.resolve({ item: serverItem(bFlight, "saved-b") }); await Promise.all([a, b]);
});

test("same-time airlines have independent saved and pending state", async () => {
  const american = { ...flight("american"), airlineName: "American Airlines", flightNumber: "AA101" };
  const british = { ...flight("british"), airlineName: "British Airways", flightNumber: "BA101" };
  const h = harness([serverItem(british, "saved-british")]);
  await h.repository.refresh();
  const americanCreate = deferred<{ item: MobileSavedItem }>();
  h.setCreate(() => americanCreate.promise);
  const savingAmerican = h.repository.toggleFlight(american);
  const pending = h.repository.snapshot();
  assert.equal(pending.pendingFlightKeys.has(flightSavedSignature(american)), true);
  assert.equal(pending.pendingFlightKeys.has(flightSavedSignature(british)), false);
  assert.equal(pending.flights.has(flightSavedSignature(american)), true);
  assert.equal(pending.flights.has(flightSavedSignature(british)), true);
  americanCreate.resolve({ item: serverItem(american, "saved-american") });
  await savingAmerican;
  const removal = harness([serverItem(american, "saved-american"), serverItem(british, "saved-british")]);
  await removal.repository.refresh();
  await removal.repository.toggleFlight(american);
  const afterAmericanRemoval = removal.repository.snapshot();
  assert.equal(afterAmericanRemoval.flights.has(flightSavedSignature(american)), false);
  assert.equal(afterAmericanRemoval.flights.has(flightSavedSignature(british)), true);
  assert.deepEqual(removal.removes, ["saved-american"]);
});

test("create failure rolls optimistic state back and rejects", async () => {
  const h = harness(); await h.repository.refresh(); h.setCreate(async () => { throw new Error("offline"); });
  const states: boolean[] = []; h.repository.subscribe(value => states.push(value.flights.has(flightSavedSignature(flight()))));
  await assert.rejects(h.repository.toggleFlight(flight()), /offline/); assert.equal(states.includes(true), true); assert.equal(h.repository.snapshot().flights.size, 0);
});

test("remove failure restores saved state and rejects", async () => {
  const h = harness([serverItem(flight())]); await h.repository.refresh(); h.setRemove(async () => { throw new Error("offline"); });
  const states: boolean[] = []; h.repository.subscribe(value => states.push(value.flights.has(flightSavedSignature(flight()))));
  await assert.rejects(h.repository.toggleFlight(flight("new-id")), /offline/); assert.equal(states.includes(false), true); assert.equal(h.repository.snapshot().flights.has(flightSavedSignature(flight())), true);
});

test("successful create never republishes stale cache during canonical refresh or a later focus refresh", async () => {
  const h = harness();
  await h.repository.refresh();
  const states: boolean[] = [];
  h.repository.subscribe(value => states.push(value.flights.has(flightSavedSignature(flight()))));
  await h.repository.toggleFlight(flight());
  const optimisticIndex = states.indexOf(true);
  assert.notEqual(optimisticIndex, -1);
  assert.equal(states.slice(optimisticIndex).every(saved => saved), true);
  await h.repository.refresh();
  assert.equal(h.repository.snapshot().flights.has(flightSavedSignature(flight("new-transient-id"))), true);
});

test("successful delete never republishes a stale saved cache during canonical refresh", async () => {
  const h = harness([serverItem(flight())]);
  await h.repository.refresh();
  const states: boolean[] = [];
  h.repository.subscribe(value => states.push(value.flights.has(flightSavedSignature(flight()))));
  await h.repository.toggleFlight(flight("new-transient-id"));
  const afterOptimisticRemoval = states.slice(states.indexOf(false));
  assert.equal(afterOptimisticRemoval.every(saved => !saved), true);
  assert.equal(h.repository.snapshot().flights.size, 0);
});

test("concurrent refreshes share one request through hydration and migration", async () => {
  const response = deferred<{ items: MobileSavedItem[]; summary: Record<string, number> }>();
  let cacheReads = 0;
  let listRequests = 0;
  const repository = new SavedRepository("owner", {
    readCache: async () => { cacheReads++; return []; },
    list: () => { listRequests++; return response.promise; },
    writeCache: async () => undefined,
    create: async () => assert.fail("Unexpected migration"),
    remove: async () => undefined,
    readDestinations: async () => [],
    writeDestinations: async () => undefined,
    readFlights: async () => [],
    writeFlights: async () => undefined,
  });
  const refreshes = Array.from({ length: 20 }, () => repository.refresh());
  assert.equal(new Set(refreshes).size, 1);
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(cacheReads, 1);
  assert.equal(listRequests, 1);
  response.resolve({ items: [], summary: {} });
  await Promise.all(refreshes);
  await repository.refresh();
  assert.equal(listRequests, 2, "a later focus or explicit refresh is still allowed");
});

test("account switch during a shared list request cannot publish or cache the old owner's response", async () => {
  const response = deferred<{ items: MobileSavedItem[]; summary: Record<string, number> }>();
  const started = deferred<void>();
  const writes: Array<[string, string[]]> = [];
  const dependencies: SavedRepositoryDependencies = {
    readCache: async () => [],
    list: () => { started.resolve(); return response.promise; },
    writeCache: async (owner, items) => { writes.push([owner, items.map(item => item.id)]); },
    create: async () => assert.fail("Unexpected migration"),
    remove: async () => undefined,
    readDestinations: async () => [],
    writeDestinations: async () => undefined,
    readFlights: async () => [],
    writeFlights: async () => undefined,
  };
  const old = new SavedRepository("old-owner", dependencies);
  const refresh = old.refresh();
  await started.promise;
  assert.equal(old.refresh(), refresh);
  old.deactivate();
  const replacement = new SavedRepository("new-owner", { ...dependencies, list: async () => ({ items: [], summary: {} }) });
  await replacement.refresh();
  response.resolve({ items: [serverItem(flight())], summary: {} });
  await refresh;
  assert.deepEqual(old.readSnapshot().items, []);
  assert.deepEqual(replacement.readSnapshot().items, []);
  assert.ok(writes.every(([, ids]) => ids.length === 0));
});

const hotel = { id: "hotel-1", name: "Example Hotel", provider: "KAYAK", totalPrice: 140, currency: "USD" } as HotelResult;
const hotelParams = { destination: "Paris", checkIn: "2030-01-01", checkOut: "2030-01-03" };
const savedActions = {
  Flight: (repo: SavedRepository) => repo.toggleFlight(flight()),
  Hotel: (repo: SavedRepository) => repo.toggleHotel(hotel, hotelParams),
  Car: (repo: SavedRepository) => repo.toggleCar(car, carParams),
  Destination: (repo: SavedRepository) => repo.toggleDestination("fr-paris"),
};

for (const [product, toggle] of Object.entries(savedActions)) {
  test(`${product} save and unsave finish on acknowledgment while an older read remains open`, async () => {
    const { repository, dependencies, creates, removes, setCreate, setRemove } = harness();
    await repository.refresh();
    type ListResult = Awaited<ReturnType<SavedRepositoryDependencies["list"]>>;
    const oldRead = deferred<ListResult>();
    const replacement = deferred<ListResult>();
    const created = deferred<CreateMobileSavedItemResponse>();
    const deleted = deferred<DeleteMobileSavedItemResponse>();
    const saveReceipt = product === "Destination" ? undefined : "3c7930fc-bd3b-49ea-b74f-dbfc72080787";
    const removeReceipt = product === "Destination" ? undefined : "3c7930fc-bd3b-49ea-b74f-dbfc72080788";
    let reads = 0;
    dependencies.list = () => (++reads === 1 ? oldRead : replacement).promise;
    setCreate(() => created.promise);
    setRemove(() => deleted.promise);
    const refresh = repository.refresh();
    await Promise.resolve();
    const save = toggle(repository);
    assert.equal(repository.snapshot().items.length, 1);
    const optimisticId = repository.snapshot().items[0].id;
    assert.ok(optimisticId.startsWith("optimistic-"));
    assert.ok(!(await toggle(repository)));
    assert.equal(await repository.remove(repository.snapshot().items[0].type, optimisticId), false);
    assert.equal(creates.length, 1);
    assert.equal(removes.length, 0);
    const item = { ...creates[0], id: "confirmed", createdAt: "2030-01-01T00:00:00Z" } as MobileSavedItem;
    created.resolve({ item, mutationReceipt: saveReceipt });

    // Bound the assertion to one turn. A regression must fail while the old
    // request is still unresolved rather than letting the test wait forever.
    const thisTurn = () => new Promise(resolve => setImmediate(() => resolve("still pending")));
    assert.deepEqual(await Promise.race([save, thisTurn()]), product === "Destination" ? true : { action: "saved_item_confirmed", mutationReceipt: saveReceipt });
    assert.equal(repository.snapshot().items[0]?.id, "confirmed");
    assert.equal(repository.snapshot().pendingFlightKeys.size, 0);
    assert.equal(reads, 1);

    const unsave = toggle(repository);
    assert.equal(repository.snapshot().items.length, 0);
    assert.ok(!(await toggle(repository)));
    assert.equal(await repository.remove(item.type, item.id), false);
    assert.deepEqual(removes, ["confirmed"]);
    deleted.resolve({ success: true, mutationReceipt: removeReceipt });
    assert.deepEqual(await Promise.race([unsave, thisTurn()]), product === "Destination" ? true : { action: "saved_item_removed", mutationReceipt: removeReceipt });

    const afterWrites = repository.refresh();
    oldRead.resolve({ items: [item], summary: {} });
    await refresh;
    await thisTurn();
    assert.equal(reads, 2, "the two acknowledged actions share one replacement read");
    assert.deepEqual(repository.snapshot().items, [], "the old response cannot restore the removed item");
    replacement.resolve({ items: [], summary: {} });
    await afterWrites;
    assert.deepEqual(repository.snapshot().items, []);
  });
}

test("a concurrent failure still reconciles the acknowledged write without holding its completion", async () => {
  const { repository, dependencies, setCreate } = harness();
  await repository.refresh();
  const failed = deferred<{ item: MobileSavedItem }>();
  let readCount = 0;
  const readStarted = deferred<void>();
  const read = deferred<{ items: MobileSavedItem[]; summary: Record<string, number> }>();
  const saved = serverItem(flight("acknowledged", "second-provider"), "acknowledged-id");
  dependencies.list = () => { readCount++; readStarted.resolve(); return read.promise; };
  setCreate(value => value.provider === "duffel" ? failed.promise : Promise.resolve({ item: saved }));

  const first = repository.toggleFlight(flight());
  const rolledBack = assert.rejects(first, /offline/);
  assert.deepEqual(await repository.toggleFlight(flight("acknowledged", "second-provider")), { action: "saved_item_confirmed", mutationReceipt: undefined });
  assert.equal(readCount, 0);
  failed.reject(new Error("offline"));
  await rolledBack;
  await Promise.race([readStarted.promise, new Promise(resolve => setImmediate(resolve))]);
  assert.equal(readCount, 1);
  assert.deepEqual(repository.snapshot().items.map(item => item.id), [saved.id]);
  const reconciliation = repository.refresh();
  read.resolve({ items: [saved], summary: {} });
  await reconciliation;
  assert.deepEqual(repository.snapshot().items.map(item => item.id), [saved.id]);
});
