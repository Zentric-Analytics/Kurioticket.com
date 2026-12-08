import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { z } from "zod";

import { priceAlertSchema } from "@/lib/validation";
import * as protocol from "@/shared/priceAlertMutationProtocol";
import * as commandService from "@/services/priceAlertMutationCommand";
import * as tracking from "@/services/priceTrackingService";

const routeSource = readFileSync("src/app/api/price-alerts/route.ts", "utf8");
const statusRouteSource = readFileSync("src/app/api/price-alerts/[id]/route.ts", "utf8");
const serviceSource = readFileSync("src/services/priceTrackingService.ts", "utf8");

test("price alert API keeps auth, malformed JSON, validation and duplicate handling", () => {
  assert.match(routeSource, /requireWebApiSession\(\)/);
  assert.doesNotMatch(routeSource, /getServerSession\(authOptions\)/);
  assert.match(routeSource, /status: 401/);
  assert.match(routeSource, /request\.json\(\)/);
  assert.match(routeSource, /status: 400/);
  assert.match(routeSource, /DuplicatePriceAlertError/);
  assert.match(routeSource, /status: 409/);
});

test("price alert service detects active or paused flight duplicates without database uniqueness", () => {
  assert.match(serviceSource, /status: \{ in: \["ACTIVE", "PAUSED"\] \}/);
  assert.match(serviceSource, /flightPriceAlertDuplicateKey/);
  assert.doesNotMatch(serviceSource, /@@unique/);
});

test("flight price alert schema hardens canonical creation payload", () => {
  const parsed = priceAlertSchema.safeParse({
    type: "FLIGHT",
    origin: "jfk",
    destination: "lhr",
    targetPrice: "450.00",
    currency: "usd",
    query: {
      tripType: "round-trip",
      origin: "jfk",
      destination: "lhr",
      departureDate: "2026-08-10",
      returnDate: "2026-08-20",
      adults: 1,
      children: 0,
      infants: 0,
      travelers: 1,
      cabinClass: "economy",
      currency: "usd",
      unsafe: "ignored",
    },
  });
  assert.equal(parsed.success, true);
  if (!parsed.success) return;
  assert.equal(parsed.data.currency, "USD");
  assert.deepEqual(parsed.data.query, {
    tripType: "round-trip",
    origin: "JFK",
    destination: "LHR",
    departureDate: "2026-08-10",
    returnDate: "2026-08-20",
    adults: 1,
    children: 0,
    infants: 0,
    travelers: 1,
    cabinClass: "economy",
    currency: "USD",
  });
  assert.equal(priceAlertSchema.safeParse({ ...parsed.data, query: { ...parsed.data.query, tripType: "multi-city" } }).success, false);
});

test("automatic Flight alerts require and preserve a current baseline while TARGET stays compatible", () => {
  const common = { type: "FLIGHT" as const, origin: "JFK", destination: "LHR", currency: "EUR", query: { tripType: "one-way", origin: "JFK", destination: "LHR", departureDate: "2099-08-10", adults: 1, children: 0, infants: 0, travelers: 1, cabinClass: "economy", currency: "EUR" } };
  const automatic = priceAlertSchema.safeParse({ ...common, mode: "AUTOMATIC", baselinePrice: 612.5 });
  assert.ok(automatic.success);
  assert.equal(automatic.data.type, "FLIGHT");
  assert.equal(automatic.data.mode, "AUTOMATIC");
  assert.ok("baselinePrice" in automatic.data);
  assert.equal(automatic.data.baselinePrice, 612.5);
  assert.equal(priceAlertSchema.safeParse({ ...common, mode: "AUTOMATIC" }).success, false);
  assert.equal(priceAlertSchema.safeParse({ ...common, mode: "TARGET", targetPrice: 500 }).success, true);
  assert.equal(priceAlertSchema.safeParse({ ...common, mode: "TARGET" }).success, false);
});

test("Hotel price alert schema requires and preserves complete matching stay context", () => {
  const input = { type: "HOTEL", destination: "Paris", targetPrice: 800, mode: "TARGET", currency: "eur", query: { destination: "Paris", checkIn: "2099-04-01", checkOut: "2099-04-03", guests: 2, rooms: 1, hotelId: "hotel-42", hotelName: "Hotel Paris", unsafe: "ignored" } };
  const parsed = priceAlertSchema.safeParse(input);
  assert.equal(parsed.success, true);
  if (!parsed.success) return;
  assert.deepEqual(parsed.data.query, { destination: "Paris", checkIn: "2099-04-01", checkOut: "2099-04-03", guests: 2, rooms: 1, hotelId: "hotel-42", hotelName: "Hotel Paris" });
  assert.equal(parsed.data.currency, "EUR");
  assert.equal(priceAlertSchema.safeParse({ ...input, query: { ...input.query, rooms: undefined } }).success, false);
  assert.equal(priceAlertSchema.safeParse({ ...input, destination: "London" }).success, false);
  assert.equal(priceAlertSchema.safeParse({ ...input, query: { ...input.query, hotelId: undefined } }).success, false);
  const native = priceAlertSchema.safeParse({ ...input, query: { destination: "Paris", checkIn: "2099-04-01", checkOut: "2099-04-03", guests: 2, rooms: 1 } });
  assert.equal(native.success, true);
  if (native.success) assert.deepEqual(native.data.query, { destination: "Paris", checkIn: "2099-04-01", checkOut: "2099-04-03", guests: 2, rooms: 1 });
});

test("Hotel alert storage retains explicit occupancy, pet choice and ordered rooms without filling legacy fields", () => {
  const base = { type: "HOTEL", destination: "Paris", targetPrice: 800, mode: "TARGET", currency: "USD" };
  const stay = { destination: "Paris", checkIn: "2099-04-01", checkOut: "2099-04-03", guests: 4, rooms: 2 };
  const roomComposition = [{ adults: 1, children: 2 }, { adults: 1, children: 0 }];
  const modern = { ...stay, adults: 2, children: 2, petFriendly: false, roomComposition };
  assert.deepEqual(priceAlertSchema.parse({ ...base, query: modern }).query, modern);
  const compositionOnly = { ...stay, roomComposition, petFriendly: true };
  assert.deepEqual(priceAlertSchema.parse({ ...base, query: compositionOnly }).query, compositionOnly);
  assert.deepEqual(priceAlertSchema.parse({ ...base, query: stay }).query, stay);
  assert.deepEqual(priceAlertSchema.parse({ ...base, query: { ...stay, adults: 4, children: 0 } }).query,
    { ...stay, adults: 4, children: 0 });
  for (const invalid of [
    { adults: 3 }, { children: "2" }, { children: null }, { petFriendly: "false" }, { roomComposition: roomComposition.slice(0, 1) },
    { hotelId: 123 }, { hotelId: null }, { checkOut: "2099-04-31" },
  ]) {
    assert.equal(priceAlertSchema.safeParse({ ...base, query: { ...modern, ...invalid } }).success, false, JSON.stringify(invalid));
  }
});

test("Hotel alert mutation rejects inconsistent criteria before storage and writes only the canonical query", async () => {
  const mutations: { query: unknown; baselinePrice?: number }[] = [];
  const now = new Date();
  const db = { $transaction: async <T>(execute: (tx: unknown) => Promise<T>) => execute({
    $executeRaw: async () => 0,
    priceAlert: {
      findMany: async () => [],
      create: async ({ data }: { data: { query: unknown; baselinePrice?: number } }) => {
        mutations.push(data);
        return { ...data, id: "hotel-alert-test", status: "ACTIVE", createdAt: now, updatedAt: now };
      },
    },
    analyticsEvent: { create: async () => undefined },
  }) };
  const writer = tracking.createPriceAlertMutationService(() => db as never, async () => true);
  const stay = { destination: "Paris", checkIn: "2099-04-01", checkOut: "2099-04-03", guests: 3, adults: 2, children: 1,
    rooms: 2, roomComposition: [{ adults: 1, children: 1 }, { adults: 1, children: 0 }], petFriendly: false };
  const input = { type: "HOTEL" as const, userId: "owner", destination: "Paris", targetPrice: 800, baselinePrice: 900, currency: "USD", query: stay };
  await assert.rejects(writer.createPriceAlertWithReceipt({ ...input, query: { ...stay, adults: 3 } }), tracking.PriceAlertUnavailableError);
  assert.equal(mutations.length, 0);
  const selected = { ...stay, hotelId: "hotel-without-display-label" };
  assert.equal(priceAlertSchema.safeParse({ ...input, query: selected }).success, false);
  const result = await writer.createPriceAlertWithReceipt({ ...input, query: { ...selected, unknown: "ignored" } });
  assert.deepEqual(mutations.map(({ query, baselinePrice }) => ({ query, baselinePrice })), [{ query: selected, baselinePrice: 900 }]);
  assert.deepEqual(result.alert.query, selected);
});


test("web price alert status API supports authenticated pause and resume", () => {
  assert.match(statusRouteSource, /requireWebApiSession\(\)/);
  assert.match(statusRouteSource, /z\.enum\(\["ACTIVE", "PAUSED"\]\)/);
  assert.match(statusRouteSource, /updateUserPriceAlertStatus/);
  assert.match(statusRouteSource, /PriceAlertNotFoundError/);
  assert.match(statusRouteSource, /InvalidPriceAlertTransitionError/);
  assert.match(statusRouteSource, /status: 401/);
  assert.match(statusRouteSource, /status: 404/);
  assert.match(statusRouteSource, /status: 409/);
});

type RouteHandlers = {
  GET?: (request: Request) => Promise<Response>;
  POST?: (request: Request) => Promise<Response>;
  PATCH?: (request: Request, context: { params: Promise<{ id: string }> }) => Promise<Response>;
  DELETE?: (request: Request, context: { params: Promise<{ id: string }> }) => Promise<Response>;
};

function loadHandlers(source: string, dependencies: Record<string, unknown>) {
  const handlers: RouteHandlers = {};
  runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, {
    exports: handlers, Request, Response,
    require(name: string) { assert.ok(name in dependencies, name); return dependencies[name]; },
  });
  return handlers;
}

const fixtureAlert = { id: "alert", status: "ACTIVE" };
const fixtureReceipt = "d65e9874-f3d1-4898-9d85-f535d234c91c";
const requestId = "cfb9247d-aafb-47da-bab3-71d64156a1d8";
const fixturePriceAlert = { type: "FLIGHT", origin: "JFK", destination: "LHR", currency: "USD", targetPrice: 450,
  query: { tripType: "one-way", origin: "JFK", destination: "LHR", departureDate: "2099-08-10",
    adults: 1, children: 0, infants: 0, travelers: 1, cabinClass: "economy", currency: "USD" } };

test("an essential price-alert audit write failure rolls back the alert and command so the exact retry can safely commit", async () => {
  type FixtureData = { id?: string } & Record<string, unknown>;
  let committed = { alerts: [] as FixtureData[], audits: [] as FixtureData[], commands: [] as FixtureData[] };
  let auditAvailable = false;
  const now = new Date();
  const database = { $transaction: async <T>(callback: (tx: unknown) => Promise<T>) => {
    const draft = structuredClone(committed);
    const value = await callback({
      $executeRaw: async () => 0,
      priceAlert: {
        findMany: async () => draft.alerts,
        create: async ({ data }: { data: FixtureData }) => {
          const row = { ...data, id: "fixture-created", status: "ACTIVE", createdAt: now, updatedAt: now };
          draft.alerts.push(row);
          return row;
        },
      },
      priceAlertMutationCommand: {
        findUnique: async () => null,
        create: async ({ data }: { data: FixtureData }) => draft.commands.push(data),
      },
      analyticsEvent: { create: async ({ data }: { data: FixtureData }) => {
        if (!auditAvailable) throw new Error("Fixture audit unavailable");
        return draft.audits.push(data);
      } },
    });
    committed = draft;
    return value;
  } };
  const writer = tracking.createPriceAlertMutationService(() => database as never, async () => true);
  const key = protocol.parsePriceAlertMutationCommandKey(protocol.priceAlertMutationCommandKey(globalThis.crypto.randomUUID()));
  assert.ok(key);
  const command = { ...key, accountSessionId: "device-session" };
  const input = { ...priceAlertSchema.parse(fixturePriceAlert), userId: "owner" };
  const attribution = { applicationSource: "ANDROID", platform: "Android app" } as const;
  await assert.rejects(writer.createPriceAlertWithReceipt(input, attribution, command), tracking.PriceAlertUnavailableError);
  assert.deepEqual([committed.alerts.length, committed.audits.length, committed.commands.length], [0, 0, 0]);
  auditAvailable = true;
  const outcome = await writer.createPriceAlertWithReceipt(input, attribution, command);
  assert.ok(protocol.isPriceAlertMutationReceipt(outcome.mutationReceipt));
  assert.equal(committed.alerts.length, 1);
  assert.equal(committed.audits[0].id, outcome.mutationReceipt);
  assert.equal(committed.commands[0].auditId, outcome.mutationReceipt);
  assert.equal(committed.commands[0].evidence, undefined);
});

test("web and native alert adapters enforce exact command transport while retaining the established API contracts", async () => {
  let webSession = "web-session";
  let active = true;
  let nativePlatform: string | null = "android";
  let analyticsConsentChoice: string | null = null;
  const captured: { method: string; attribution: unknown; command?: commandService.PriceAlertMutationCommand }[] = [];
  const dependencies = {
    "next/server": { NextResponse: { json: Response.json } },
    "zod": { z },
    "@/lib/validation": { priceAlertSchema },
    "@/shared/priceAlertMutationProtocol": protocol,
    "@/services/priceAlertMutationCommand": commandService,
    "@/lib/web-api-auth": { requireWebApiSession: async () => active ? { accountSession: { id: webSession, user: { analyticsConsentChoice } }, session: { user: { id: "owner" } } } : null },
    "@/lib/mobile-auth": { getMobileSession: async () => active ? { id: "native-session", user: { id: "owner", status: "ACTIVE", analyticsConsentChoice },
      platform: nativePlatform, appVersion: "1.7.0" } : null },
    "@/services/priceTrackingService": {
      ...tracking,
      listUserPriceAlerts: async () => [fixtureAlert],
      createPriceAlertWithReceipt: async (input: unknown, attribution: unknown, command?: commandService.PriceAlertMutationCommand) => {
        assert.equal((input as { userId: string }).userId, "owner");
        captured.push({ method: "POST", attribution, command });
        return { alert: fixtureAlert, ...(command ? { mutationReceipt: fixtureReceipt } : {}) };
      },
      updateUserPriceAlertStatusWithReceipt: async (_: unknown, attribution: unknown, command?: commandService.PriceAlertMutationCommand) => {
        captured.push({ method: "PATCH", attribution, command });
        return { alert: { ...fixtureAlert, status: "PAUSED" }, ...(command ? { mutationReceipt: fixtureReceipt } : {}) };
      },
      deleteUserPriceAlertWithReceipt: async (_: unknown, attribution: unknown, command?: commandService.PriceAlertMutationCommand) => {
        captured.push({ method: "DELETE", attribution, command });
        return { deleted: true, id: fixtureAlert.id, ...(command ? { mutationReceipt: fixtureReceipt } : {}) };
      },
    },
  };
  const web = { ...loadHandlers(routeSource, dependencies), ...loadHandlers(statusRouteSource, dependencies) } as Required<RouteHandlers>;
  const native = { ...loadHandlers(readFileSync("src/app/api/mobile/v1/price-alerts/route.ts", "utf8"), dependencies),
    ...loadHandlers(readFileSync("src/app/api/mobile/v1/price-alerts/[id]/route.ts", "utf8"), dependencies) } as Required<RouteHandlers>;
  const alertContext = { params: Promise.resolve({ id: fixtureAlert.id }) };
  const key = protocol.priceAlertMutationCommandKey("32bc4fcb-77d8-47d9-8cad-308db37b1cef");
  const skewedKey = protocol.priceAlertMutationCommandKey("32bc4fcb-77d8-47d9-8cad-308db37b1cef", Date.now() + 2 * 60_000);
  const scope = { [protocol.priceAlertMutationSearchHeader]: requestId, [protocol.priceAlertMutationResultHeader]: "selected" };
  const req = (method: string, headers: Record<string, string> = {}, body?: unknown) => new Request("https://fixture.example/api/price-alerts", {
    method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

  for (const handlers of [web, native]) {
    const listing = await handlers.GET(req("GET"));
    assert.equal(listing.headers.get(protocol.priceAlertMutationCapabilityHeader), protocol.priceAlertMutationCapability);
    assert.deepEqual(await listing.json(), { alerts: [fixtureAlert] });
  }
  assert.equal(web.DELETE, undefined);
  active = false;
  const unauthorized = await native.POST(req("POST", { [protocol.priceAlertMutationCommandHeader]: skewedKey }, fixturePriceAlert));
  assert.equal(unauthorized.status, 401);
  assert.equal(unauthorized.headers.get(protocol.priceAlertMutationClockHeader), null);
  active = true;
  webSession = "after-switch";
  const swapped = await web.POST(req("POST", { [protocol.priceAlertMutationCommandHeader]: skewedKey,
    [protocol.priceAlertMutationSessionHeader]: "web-session" }, fixturePriceAlert));
  assert.equal(swapped.status, 412);
  assert.equal(swapped.headers.get(protocol.priceAlertMutationClockHeader), null);
  webSession = "web-session";
  const badKey = await web.POST(req("POST", { [protocol.priceAlertMutationCommandHeader]: skewedKey,
    [protocol.priceAlertMutationSessionHeader]: webSession }, fixturePriceAlert));
  assert.equal(badKey.status, 400);
  assert.match(badKey.headers.get(protocol.priceAlertMutationClockHeader) ?? "", /^\d{13}$/);
  const badPayload = await native.PATCH(req("PATCH", { [protocol.priceAlertMutationCommandHeader]: key }, { status: "DELETED" }), alertContext);
  assert.equal(badPayload.status, 400);
  assert.equal(badPayload.headers.get(protocol.priceAlertMutationClockHeader), null);
  assert.equal(captured.length, 0);

  const oldCreate = await web.POST(req("POST", { "sec-ch-ua-mobile": "?0" }, { ...fixturePriceAlert, journeyRequestId: requestId }));
  assert.equal(oldCreate.status, 201);
  assert.deepEqual(await oldCreate.json(), { alert: fixtureAlert });
  assert.deepEqual(captured[0], { method: "POST", attribution: { applicationSource: "WEB", platform: "Desktop web (reported)" }, command: undefined });

  const nativeCreate = await native.POST(req("POST", { ...scope, [protocol.priceAlertMutationCommandHeader]: key,
    [protocol.priceAlertMutationSessionHeader]: "spoofed", "x-mobile-platform": "ios" }, fixturePriceAlert));
  assert.equal(nativeCreate.status, 201);
  assert.deepEqual(await nativeCreate.json(), { alert: fixtureAlert, mutationReceipt: fixtureReceipt });
  assert.equal(captured[1].command?.accountSessionId, "native-session");
  assert.deepEqual(captured[1].command?.scope, { requestId, resultId: "selected" });
  assert.deepEqual(captured[1].attribution, { applicationSource: "ANDROID", platform: "Android app", appVersion: "1.7.0" });

  const paused = await web.PATCH(req("PATCH", { ...scope, [protocol.priceAlertMutationCommandHeader]: key,
    [protocol.priceAlertMutationSessionHeader]: webSession, "sec-ch-ua-mobile": "?1", cookie: "kt_analytics_denied=1" }, { status: "PAUSED" }), alertContext);
  assert.equal(paused.status, 200);
  assert.equal((await paused.json()).mutationReceipt, fixtureReceipt);
  assert.equal(captured[2].command?.searchScopeAllowed, false);
  assert.deepEqual(captured[2].attribution, { applicationSource: "WEB", platform: "Mobile web (reported)" });

  const removed = await native.DELETE(req("DELETE", { [protocol.priceAlertMutationCommandHeader]: key }), alertContext);
  assert.deepEqual(await removed.json(), { deleted: true, id: fixtureAlert.id, mutationReceipt: fixtureReceipt });
  assert.equal(captured[3].command?.scope, undefined);
  nativePlatform = null;
  const legacyNative = await native.PATCH(req("PATCH", { "x-mobile-platform": "ios" }, { status: "PAUSED" }), alertContext);
  assert.deepEqual(await legacyNative.json(), { alert: { ...fixtureAlert, status: "PAUSED" } });
  assert.deepEqual(captured[4].attribution, { applicationSource: "UNKNOWN", appVersion: "1.7.0" });

  nativePlatform = "ios";
  const nativeOptOut = await native.PATCH(req("PATCH", { ...scope, [protocol.priceAlertMutationCommandHeader]: key,
    "x-kt-analytics-choice": "declined", "x-mobile-platform": "android" }, { status: "ACTIVE" }), alertContext);
  assert.equal(nativeOptOut.status, 200);
  assert.equal(captured[5].command?.searchScopeAllowed, false);
  assert.deepEqual(captured[5].attribution, { applicationSource: "IOS", platform: "iOS app", appVersion: "1.7.0" });

  // A previously granted client can miss a refusal made from another device.
  analyticsConsentChoice = "declined";
  for (const [index, handlers] of [web, native].entries()) {
    const result = await handlers.PATCH(req("PATCH", { ...scope, [protocol.priceAlertMutationCommandHeader]: key,
      [protocol.priceAlertMutationSessionHeader]: webSession, "x-kt-analytics-choice": "granted" }, { status: "PAUSED" }), alertContext);
    assert.equal(result.status, 200);
    assert.equal((await result.json()).mutationReceipt, fixtureReceipt);
    assert.equal(captured[6 + index].command?.searchScopeAllowed, false);
  }
});
