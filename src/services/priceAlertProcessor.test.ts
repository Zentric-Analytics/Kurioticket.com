import assert from "node:assert/strict";
import test from "node:test";

import type { NormalizedHotelResult } from "@/lib/types";
import type { Notification, Prisma } from "@/generated/prisma/client";
import { buildPriceAlertIdempotencyKey, CAR_AUTOMATIC_DROP_RATIO, isAuthorizedCronRequest, processDuePriceAlerts as processDuePriceAlertsWithControls, resolveAlertPrice, selectFlightPriceAlertResult, selectHotelPriceAlertResult, type ResolvedPrice } from "@/services/priceAlertProcessor";

const processDuePriceAlerts: typeof processDuePriceAlertsWithControls = (options) => processDuePriceAlertsWithControls({ featureEnabled: async () => true, ...options });

const now = new Date("2026-07-10T00:00:00.000Z");
type TestDb = NonNullable<NonNullable<Parameters<typeof processDuePriceAlerts>[0]>["db"]>;
type AlertRecord = Awaited<ReturnType<TestDb["priceAlert"]["findMany"]>>[number];
type EmailResult = Awaited<ReturnType<import("@/services/priceAlertProcessor").OptionalEmailSender>>;
type Update = { where: Record<string, unknown>; data: Record<string, unknown> };

function alert(overrides: Partial<AlertRecord> = {}): AlertRecord {
  return {
    id: "alert-1",
    userId: "user-1",
    type: "FLIGHT",
    origin: "JFK",
    destination: "LAX",
    targetPrice: 200,
    currency: "USD",
    status: "ACTIVE",
    mode: "TARGET",
    baselinePrice: null,
    lastNotifiedPrice: null,
    lastNotifiedAt: null,
    query: {},
    nextCheckAt: new Date(now.getTime() - 1000),
    user: { email: "user@example.com", name: "User" },
    ...overrides,
  };
}

function db(alerts: AlertRecord[], options: { notificationFailures?: number; forceTriggerRace?: boolean } = {}) {
  const state = { alerts, snapshots: [] as Array<Record<string, unknown>>, notifications: [] as Notification[], updates: [] as Update[], updateMany: [] as Update[], notificationFailures: options.notificationFailures ?? 0, forceTriggerRace: options.forceTriggerRace ?? false };
  const clientBase = {
    state,
    priceAlert: {
      async findMany(args: { where: { status: string; nextCheckAt: { lte: Date } }; take: number }) {
        return state.alerts.filter((a) => a.status === args.where.status && a.nextCheckAt && a.nextCheckAt <= args.where.nextCheckAt.lte).slice(0, args.take);
      },
      async update(args: { where: { id: string }; data: Record<string, unknown> }) {
        state.updates.push(args);
        const found = state.alerts.find((a) => a.id === args.where.id);
        if (found) Object.assign(found, args.data);
        return found;
      },
      async updateMany(args: { where: { id?: string; status?: string; nextCheckAt?: Date | null }; data: Record<string, unknown> }) {
        state.updateMany.push(args);
        if (state.forceTriggerRace && args.data.status === "TRIGGERED") { state.forceTriggerRace = false; return { count: 0 }; }
        let count = 0;
        for (const found of state.alerts) {
          const matchesId = !args.where.id || found.id === args.where.id;
          const matchesStatus = !args.where.status || found.status === args.where.status;
          const matchesNext = !Object.hasOwn(args.where, "nextCheckAt") || found.nextCheckAt === args.where.nextCheckAt;
          if (matchesId && matchesStatus && matchesNext) {
            Object.assign(found, args.data);
            count += 1;
          }
        }
        return { count };
      },
    },
    priceSnapshot: { async create(args: { data: Record<string, unknown> }) { state.snapshots.push(args.data); return args.data; } },
    notification: {
      async createMany(args: { data: Prisma.NotificationCreateManyInput[]; skipDuplicates: boolean }) {
        if (state.notificationFailures > 0) { state.notificationFailures -= 1; throw new Error("notification_failed"); }
        const data = args.data[0];
        if (state.notifications.some((item) => item.eventKey === data.eventKey)) return { count: 0 };
        const created: Notification = {
          id: `notification-${state.notifications.length + 1}`,
          userId: data.userId, type: data.type, channel: data.channel ?? "IN_APP",
          title: data.title, body: data.body, eventKey: data.eventKey ?? null,
          actionPath: data.actionPath ?? null, readAt: null, deletedAt: null,
          createdAt: now, metadata: data.metadata ? JSON.parse(JSON.stringify(data.metadata)) : null,
        };
        state.notifications.push(created);
        return { count: 1 };
      },
      async findUnique(args: { where: { eventKey: string } }) { return state.notifications.find((item) => item.eventKey === args.where.eventKey) ?? null; },
    },
  };
  type FakeClient = typeof clientBase & { $transaction<T>(fn: (tx: TestDb) => Promise<T>): Promise<T> };
  const client: FakeClient = {
    ...clientBase,
    async $transaction<T>(fn: (tx: TestDb) => Promise<T>) {
      const before = structuredClone({ alerts: state.alerts, snapshots: state.snapshots, notifications: state.notifications, updates: state.updates, updateMany: state.updateMany });
      try { return await fn(client); }
      catch (error) {
        for (const snapshot of before.alerts) {
          const current = state.alerts.find((candidate) => candidate.id === snapshot.id);
          if (current) { for (const key of Object.keys(current)) Reflect.deleteProperty(current, key); Object.assign(current, snapshot); }
          else state.alerts.push(snapshot);
        }
        for (let index = state.alerts.length - 1; index >= 0; index -= 1) if (!before.alerts.some((snapshot) => snapshot.id === state.alerts[index].id)) state.alerts.splice(index, 1);
        state.snapshots.splice(0, state.snapshots.length, ...before.snapshots);
        state.notifications.splice(0, state.notifications.length, ...before.notifications);
        state.updates.splice(0, state.updates.length, ...before.updates);
        state.updateMany.splice(0, state.updateMany.length, ...before.updateMany);
        throw error;
      }
    },
  };
  return client;
}

const resolved = (overrides: Partial<ResolvedPrice> = {}) => ({ provider: "Duffel", price: 150, currency: "USD", payload: {}, ...overrides });

function discoveryHotel(overrides: Partial<Extract<NormalizedHotelResult, { inventoryKind: "discovery" }>> = {}): NormalizedHotelResult {
  return {
    id: "hotel-discovery",
    provider: "Google Hotels",
    name: "Discovery Hotel",
    rating: 4,
    location: "Paris",
    amenities: [],
    roomType: "Hotel",
    cancellationInfo: "Check provider",
    valueScore: 70,
    travelConfidenceScore: 75,
    arrivalSuitabilityScore: 80,
    recommendationReasons: [],
    badges: [],
    inventoryKind: "discovery",
    ...overrides,
  };
}

function bookableHotel(overrides: Partial<Exclude<NormalizedHotelResult, { inventoryKind: "discovery" }>> = {}): NormalizedHotelResult {
  return {
    id: "hotel-bookable",
    provider: "Booking",
    name: "Bookable Hotel",
    rating: 4,
    location: "Paris",
    amenities: [],
    roomType: "Standard",
    cancellationInfo: "Free cancellation",
    valueScore: 90,
    travelConfidenceScore: 85,
    arrivalSuitabilityScore: 82,
    recommendationReasons: [],
    badges: [],
    pricePerNight: 100,
    totalPrice: 300,
    currency: "USD",
    bookingUrl: "https://example.com/book",
    partnerRedirectUrl: "https://example.com/partner",
    ...overrides,
  };
}

function malformedLegacyHotel(overrides: Record<string, unknown> = {}): NormalizedHotelResult {
  return JSON.parse(JSON.stringify({
    id: "hotel-legacy",
    provider: "Legacy",
    name: "Legacy Hotel",
    rating: 3,
    location: "Paris",
    amenities: [],
    roomType: "Legacy",
    cancellationInfo: "Check provider",
    valueScore: 50,
    travelConfidenceScore: 50,
    arrivalSuitabilityScore: 50,
    recommendationReasons: [],
    badges: [],
    pricePerNight: 100,
    totalPrice: 300,
    currency: "USD",
    bookingUrl: "https://example.com/legacy-book",
    partnerRedirectUrl: "",
    ...overrides,
  }));
}

async function run(alerts: AlertRecord[], options: { price?: Partial<ResolvedPrice>; emailThrows?: boolean; emailResult?: EmailResult; notificationFailures?: number; forceTriggerRace?: boolean; processor?: Record<string, unknown> } = {}) {
  const fakeDb = db(alerts, options);
  const emails: Array<Parameters<import("@/services/priceAlertProcessor").OptionalEmailSender>[0]> = [];
  const counts = await processDuePriceAlerts({
    now,
    db: fakeDb,
    resolvePrice: async () => resolved(options.price),
    sendEmail: async (input: Parameters<import("@/services/priceAlertProcessor").OptionalEmailSender>[0]) => { emails.push(input); if (options.emailThrows) throw new Error("email_failed"); return options.emailResult ?? { skipped: false, id: "email-1" }; },
    ...options.processor,
  });
  return { counts, fakeDb, emails };
}

test("ignores non-due alerts", async () => {
  const { counts, emails } = await run([alert({ nextCheckAt: new Date(now.getTime() + 1000) })]);
  assert.equal(counts.processed, 0);
  assert.equal(emails.length, 0);
});

test("ignores PAUSED/TRIGGERED alerts", async () => {
  const { counts } = await run([alert({ status: "PAUSED" }), alert({ id: "alert-2", status: "TRIGGERED" })]);
  assert.equal(counts.processed, 0);
});

test("enabled preferences send and trigger", async () => {
  const a = alert();
  const { counts, emails, fakeDb } = await run([a]);
  assert.equal(counts.sent, 1);
  assert.equal(a.status, "TRIGGERED");
  assert.equal(a.nextCheckAt, null);
  assert.equal(emails.length, 1);
  assert.equal(fakeDb.state.snapshots.length, 1);
  assert.equal(fakeDb.state.notifications.length, 1);
  assert.equal(counts.eventsCreated, 1);
});

test("disabled master skips email but still triggers", async () => {
  const a = alert();
  const { counts, fakeDb } = await run([a], { emailResult: { skipped: true, reason: "preferences_disabled" } });
  assert.equal(counts.skippedByPreferences, 1);
  assert.equal(a.status, "TRIGGERED");
  assert.equal(fakeDb.state.notifications.length, 1);
});

test("disabled priceAlerts skips email but still triggers", async () => {
  const a = alert();
  const { counts } = await run([a], { emailResult: { skipped: true, reason: "preferences_disabled" } });
  assert.equal(counts.skippedByPreferences, 1);
  assert.equal(a.status, "TRIGGERED");
});

test("above-target does not send", async () => {
  const { counts, emails } = await run([alert()], { price: { price: 250 } });
  assert.equal(counts.notTriggered, 1);
  assert.equal(emails.length, 0);
});

test("missing target does not send", async () => {
  const { counts, emails } = await run([alert({ targetPrice: null })]);
  assert.equal(counts.notTriggered, 1);
  assert.equal(emails.length, 0);
});

test("currency mismatch does not send", async () => {
  const { counts, emails } = await run([alert()], { price: { currency: "EUR" } });
  assert.equal(counts.notTriggered, 1);
  assert.equal(emails.length, 0);
});

test("provider failure retries", async () => {
  const fakeDb = db([alert()]);
  const counts = await processDuePriceAlerts({ now, db: fakeDb, resolvePrice: async () => { throw new Error("provider_failed"); } });
  assert.equal(counts.failed, 1);
  const nextCheckAt = fakeDb.state.updateMany.at(-1)?.data.nextCheckAt;
  assert.ok(nextCheckAt instanceof Date && nextCheckAt > now);
});

test("email failure does not revert TRIGGERED", async () => {
  const a = alert();
  const { counts, fakeDb } = await run([a], { emailThrows: true });
  assert.equal(counts.failed, 1);
  assert.equal(a.status, "TRIGGERED");
  assert.equal(fakeDb.state.notifications.length, 1);
});

test("canonical persistence failure rolls back trigger and a retry completes", async () => {
  const a = alert();
  const fakeDb = db([a], { notificationFailures: 1 });
  const emails: unknown[] = [];
  const process = (processingTime = now) => processDuePriceAlerts({ now: processingTime, db: fakeDb, resolvePrice: async () => resolved(), sendEmail: async (input) => { emails.push(input); return { skipped: false, id: "email-1" }; } });
  const first = await process();
  assert.equal(first.failed, 1);
  assert.equal(a.status, "ACTIVE");
  assert.equal(fakeDb.state.notifications.length, 0);
  assert.equal(emails.length, 0);
  const second = await process(new Date(now.getTime() + 2 * 60 * 60 * 1000));
  assert.equal(second.eventsCreated, 1);
  assert.equal(a.status, "TRIGGERED");
  assert.equal(fakeDb.state.notifications.length, 1);
  assert.equal(emails.length, 1);
});

test("lost trigger race creates neither notification nor email", async () => {
  const a = alert();
  const { fakeDb, emails } = await run([a], { forceTriggerRace: true });
  assert.equal(a.status, "ACTIVE");
  assert.equal(fakeDb.state.notifications.length, 0);
  assert.equal(emails.length, 0);
});

test("duplicate runs do not send twice", async () => {
  const a = alert();
  const fakeDb = db([a]);
  const emails: unknown[] = [];
  const process = () => processDuePriceAlerts({ now, db: fakeDb, resolvePrice: async () => resolved(), sendEmail: async (input) => { emails.push(input); return { skipped: false, id: "email-1" }; } });
  await Promise.all([process(), process()]);
  assert.equal(fakeDb.state.notifications.length, 1);
  assert.equal(emails.length, 1);
});

test("correct idempotency key", () => {
  assert.equal(buildPriceAlertIdempotencyKey(alert({ targetPrice: "199.99", currency: "USD" })), "price-alert:alert-1:199.99:USD");
});

test("Cars automatic policy triggers at 2 percent but not below it", async () => {
  assert.equal(CAR_AUTOMATIC_DROP_RATIO, 0.02);
  const below = await run([alert({ type: "CAR", mode: "AUTOMATIC", baselinePrice: 486, targetPrice: null })], { price: { price: 482 } });
  assert.equal(below.counts.notTriggered, 1);
  assert.equal(below.fakeDb.state.notifications.length, 0);
  const boundary = await run([alert({ type: "CAR", mode: "AUTOMATIC", baselinePrice: 500, targetPrice: null })], { price: { price: 490 } });
  assert.equal(boundary.counts.eventsCreated, 1);
  assert.equal(boundary.fakeDb.state.notifications[0].title, "Rental price dropped 2%");
  assert.match(boundary.fakeDb.state.notifications[0].body, /\$500\.00 → \$490\.00/);
});

test("Cars automatic alerts establish a missing baseline without a false event", async () => {
  const a = alert({ type: "CAR", mode: "AUTOMATIC", baselinePrice: null, targetPrice: null });
  const { counts, fakeDb } = await run([a], { price: { price: 486 } });
  assert.equal(counts.notTriggered, 1);
  assert.equal(a.baselinePrice, 486);
  assert.equal(fakeDb.state.snapshots.length, 1);
  assert.equal(fakeDb.state.notifications.length, 0);
});

test("Cars automatic alerts compare later drops with lastNotifiedPrice", async () => {
  const a = alert({ type: "CAR", mode: "AUTOMATIC", baselinePrice: 486, targetPrice: null });
  const fakeDb = db([a]);
  const emails: unknown[] = [];
  const process = (price: number, processingTime: Date) => processDuePriceAlerts({ now: processingTime, db: fakeDb, resolvePrice: async () => resolved({ price }), sendEmail: async (input) => { emails.push(input); return { skipped: false, id: `email-${emails.length}` }; } });
  await process(475, now);
  assert.equal(a.lastNotifiedPrice, 475);
  assert.equal(fakeDb.state.notifications.length, 1);
  await process(473, new Date(now.getTime() + 24 * 60 * 60 * 1000));
  assert.equal(fakeDb.state.notifications.length, 1);
  await process(463, new Date(now.getTime() + 48 * 60 * 60 * 1000));
  assert.equal(a.lastNotifiedPrice, 463);
  assert.equal(fakeDb.state.notifications.length, 2);
  assert.equal(emails.length, 2);
});

test("Cars automatic currency mismatch cannot establish or trigger a baseline", async () => {
  const a = alert({ type: "CAR", mode: "AUTOMATIC", baselinePrice: null, targetPrice: null });
  const { counts, fakeDb } = await run([a], { price: { price: 100, currency: "EUR" } });
  assert.equal(counts.notTriggered, 1);
  assert.equal(a.baselinePrice, null);
  assert.equal(fakeDb.state.notifications.length, 0);
});

test("Flight automatic alerts compare from their persisted baseline and remain active", async () => {
  const a = alert({ mode: "AUTOMATIC", baselinePrice: 500, targetPrice: null });
  const { counts } = await run([a], { price: { price: 420 } });
  assert.equal(counts.eventsCreated, 1);
  assert.equal(a.status, "ACTIVE");
  assert.equal(a.lastNotifiedPrice, 420);
});

test("Flight resolver selection uses the lowest live fare in the stored currency", () => {
  const flight = (id: string, price: number, currency: string, provider = "Duffel") => ({ id, price, currency, provider, partnerRedirectUrl: `https://example.com/${id}` }) as never;
  assert.deepEqual(selectFlightPriceAlertResult([flight("eur", 100, "EUR"), flight("high", 200, "USD"), flight("low", 150, "USD"), flight("sandbox", 1, "USD", "KAYAK sandbox")], "usd"), {
    provider: "Duffel", price: 150, currency: "USD", url: "https://example.com/low", payload: { resultId: "low" },
  });
});

test("hotel alert selection skips leading discovery hotel and returns following priced hotel", () => {
  assert.deepEqual(selectHotelPriceAlertResult([
    discoveryHotel(),
    bookableHotel({ id: "priced-hotel" }),
  ]), {
    provider: "Booking",
    price: 300,
    currency: "USD",
    url: "https://example.com/partner",
    payload: { resultId: "priced-hotel" },
  });
});

test("hotel alert selection returns null for all-discovery result arrays", () => {
  assert.equal(selectHotelPriceAlertResult([
    discoveryHotel({ id: "discovery-1" }),
    discoveryHotel({ id: "discovery-2", provider: "Tripadvisor" }),
  ]), null);
});

test("hotel alert selection skips zero-price results", () => {
  assert.equal(selectHotelPriceAlertResult([
    malformedLegacyHotel({ id: "zero-total", totalPrice: 0 }),
    malformedLegacyHotel({ id: "zero-nightly", pricePerNight: 0 }),
  ]), null);
});

test("hotel alert selection skips negative-price results", () => {
  assert.equal(selectHotelPriceAlertResult([
    malformedLegacyHotel({ id: "negative-total", totalPrice: -1 }),
    malformedLegacyHotel({ id: "negative-nightly", pricePerNight: -1 }),
  ]), null);
});

test("hotel alert selection skips non-finite-price results", () => {
  assert.equal(selectHotelPriceAlertResult([
    malformedLegacyHotel({ id: "nan-total", totalPrice: Number.NaN }),
    malformedLegacyHotel({ id: "infinite-nightly", pricePerNight: Number.POSITIVE_INFINITY }),
  ]), null);
});

test("hotel alert selection skips blank currency results", () => {
  assert.equal(selectHotelPriceAlertResult([
    malformedLegacyHotel({ currency: " " }),
  ]), null);
});

test("hotel alert selection uses totalPrice instead of pricePerNight", () => {
  const selected = selectHotelPriceAlertResult([
    bookableHotel({ pricePerNight: 80, totalPrice: 240 }),
  ]);
  assert.equal(selected?.price, 240);
});

test("hotel alert selection normalizes currency through hotel price details", () => {
  const selected = selectHotelPriceAlertResult([
    bookableHotel({ currency: " usd " }),
  ]);
  assert.equal(selected?.currency, "USD");
});

test("hotel alert selection prefers partnerRedirectUrl over bookingUrl", () => {
  const selected = selectHotelPriceAlertResult([
    bookableHotel({ partnerRedirectUrl: "https://example.com/partner-first", bookingUrl: "https://example.com/book-second" }),
  ]);
  assert.equal(selected?.url, "https://example.com/partner-first");
});

test("hotel alert selection uses bookingUrl when partnerRedirectUrl is empty", () => {
  const selected = selectHotelPriceAlertResult([
    bookableHotel({ partnerRedirectUrl: "", bookingUrl: "https://example.com/book-only" }),
  ]);
  assert.equal(selected?.url, "https://example.com/book-only");
});

test("hotel alert selection preserves supplied order when multiple priced hotels exist", () => {
  const selected = selectHotelPriceAlertResult([
    bookableHotel({ id: "first-priced", provider: "First", totalPrice: 500 }),
    bookableHotel({ id: "second-priced", provider: "Second", totalPrice: 100 }),
  ]);
  assert.equal(selected?.provider, "First");
  assert.deepEqual(selected?.payload, { resultId: "first-priced" });
});

test("hotel-specific alerts never use another property's cheaper price", () => {
  const hotels = [
    bookableHotel({ id: "other-hotel", totalPrice: 100 }),
    bookableHotel({ id: "selected-hotel", totalPrice: 500 }),
  ];
  assert.equal(selectHotelPriceAlertResult(hotels, "USD", "selected-hotel")?.price, 500);
  assert.equal(selectHotelPriceAlertResult(hotels, "USD", "missing-hotel"), null);
});

test("Hotel monitoring replays exact stored room and pet criteria and retains legacy omissions", async () => {
  const stay = { destination: "Paris", checkIn: "2099-04-01", checkOut: "2099-04-03", guests: 4, rooms: 2 };
  const selected = "kayak-sandbox:recorded-snapshot:selected-hotel";
  const kayak = { clientIp: "192.0.2.8" };
  const query = {
    ...stay, adults: 2, children: 2, petFriendly: true, roomComposition: [{ adults: 1, children: 2 }, { adults: 1, children: 0 }],
  };
  const seen: { search: unknown; kayak: unknown }[] = [];
  const searchHotel: NonNullable<NonNullable<Parameters<typeof resolveAlertPrice>[1]>["searchHotel"]> = async (search, options) => {
    seen.push({ search, kayak: options?.kayak });
    return { results: [bookableHotel({ id: "other-property", totalPrice: 100 }), bookableHotel({ id: selected, totalPrice: 500 })],
      providerStatuses: [], warnings: [], latencyMs: 1 };
  };
  const options = { now, kayak, searchHotel };
  const ownerAlert = { type: "HOTEL" as const, destination: "Paris" };
  assert.equal((await resolveAlertPrice(alert({ ...ownerAlert, query: { ...query, hotelId: selected, hotelName: "Selected" } }), options)).price, 500);
  assert.equal((await resolveAlertPrice(alert({ ...ownerAlert, query: stay }), options)).price, 100);
  assert.equal((await resolveAlertPrice(alert({ ...ownerAlert, query: { ...stay, hotelId: selected } }), options)).price, 500);
  assert.deepEqual(seen, [{ search: query, kayak }, { search: stay, kayak: undefined }, { search: stay, kayak }]);
});

test("Hotel monitoring rejects malformed stored stay or property scope before calling providers", async () => {
  const canonical = { destination: "Paris", checkIn: "2099-04-01", checkOut: "2099-04-03", guests: 2, rooms: 1 };
  const incompleteRooms = { guests: 3, rooms: 2, roomComposition: [{ adults: 2, children: 1 }] };
  const invalid = [null, { ...canonical, checkOut: "2099-04-31" }, { ...canonical, checkIn: "2020-04-01" },
    { ...canonical, destination: "London" }, { ...canonical, children: null }, { ...canonical, ...incompleteRooms },
    { ...canonical, hotelName: "Hotel without identity" }, { ...canonical, hotelId: 42 }, { ...canonical, hotelId: " " }];
  for (const query of invalid) {
    await assert.rejects(resolveAlertPrice(alert({ type: "HOTEL", destination: "Paris", query }), {
      now, searchHotel: async () => assert.fail("invalid Hotel criteria must never reach provider search"),
    }), /invalid_hotel_alert_criteria/);
  }
});

test("cron route authorization fails closed", () => {
  assert.equal(isAuthorizedCronRequest(new Request("https://example.com"), ""), false);
  assert.equal(isAuthorizedCronRequest(new Request("https://example.com", { headers: { authorization: "Bearer nope" } }), "secret"), false);
  assert.equal(isAuthorizedCronRequest(new Request("https://example.com", { headers: { authorization: "Bearer secret" } }), "secret"), true);
});

test("processing control disabled returns zero work before touching candidates", async () => {
  const db = { priceAlert: { findMany: async () => { throw new Error("candidate query must not run"); } } } as never;
  const result = await processDuePriceAlerts({ db, featureEnabled: async () => false });
  assert.deepEqual(result, { disabled: true, processed: 0, eventsCreated: 0, sent: 0, skippedByPreferences: 0, notTriggered: 0, failed: 0 });
});
