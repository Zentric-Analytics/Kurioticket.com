import assert from "node:assert/strict";
import test from "node:test";
import type { Prisma } from "@/generated/prisma/client";
import { resolveOverviewRange } from "@/lib/adminOverviewRange";
import { journeyCalendarTimeZone, journeyDetailCalendarWindow, journeyWindow } from "@/lib/adminJourneyDateRange";
import { createStoredNetworkLocationObservation, readNetworkLocationObservation } from "@/lib/networkLocationObservation";
import { createAdminJourneyService, type AdminJourneyDatabase } from "./adminJourneyCore";
import { parseAdminJourneyQuery } from "./adminJourneyContract";

const now = new Date("2026-10-22T12:00:00Z");
const at = new Date("2026-10-22T10:00:00Z");
function journey(id = "journey-002") {
  return {
    id, visitorId: "visitor-001", userId: null, startedAt: at, firstEventAt: at, lastEventAt: at,
    products: ["FLIGHT"], providers: ["Example Air"], providerCount: BigInt(1), eventCount: BigInt(4), searchCount: BigInt(1),
    searchCompleted: BigInt(1), resultsViewed: BigInt(1), flightDetailsViewed: BigInt(0), offerSelected: BigInt(1), providerDealSelected: BigInt(0), handoffStarted: BigInt(1),
  };
}
function event(id = "event-001") {
  return {
    id, type: "PROVIDER_HANDOFF_STARTED", createdAt: at, product: "FLIGHT", provider: "Example Air", sourcePage: "/flights/details/example?email=secret@example.test#private",
    searchHistoryId: "search-001", requestId: "74dd7c72-15e7-4b9f-bcba-b6f2b91b1956", searchProduct: "FLIGHT",
    origin: "LHR", destination: "JFK", checkIn: null, checkOut: null, searchStatus: "SUCCESS", resultCount: 4, latencyMs: 100,
    redirectLogId: "redirect-001", redirectProduct: "FLIGHT", redirectProvider: "Example Air", route: "LHR-JFK", destinationUrl: "https://user:secret@provider.example/checkout?token=private",
    tokenHash: "must-not-escape", query: { email: "private@example.test" }, metadata: { private: "must-not-escape" },
  };
}
function summary() {
  return {
    identities: BigInt(3), guests: BigInt(1), registered: BigInt(2), registeredAccounts: BigInt(1), journeys: BigInt(4), rawEvents: BigInt(12),
    searchCompletedIdentities: BigInt(3), searchCompletedJourneys: BigInt(4), searchCompletedEvents: BigInt(5),
    resultsViewedIdentities: BigInt(2), resultsViewedJourneys: BigInt(3), resultsViewedEvents: BigInt(3),
    flightDetailsViewedIdentities: BigInt(0), flightDetailsViewedJourneys: BigInt(0), flightDetailsViewedEvents: BigInt(0),
    offerSelectedIdentities: BigInt(1), offerSelectedJourneys: BigInt(1), offerSelectedEvents: BigInt(2),
    providerDealSelectedIdentities: BigInt(0), providerDealSelectedJourneys: BigInt(0), providerDealSelectedEvents: BigInt(0),
    handoffStartedIdentities: BigInt(1), handoffStartedJourneys: BigInt(1), handoffStartedEvents: BigInt(2),
    searches: BigInt(5), successfulSearches: BigInt(3), partialSearches: BigInt(1), failedSearches: BigInt(1), exactHandoffs: BigInt(1), uncorrelatedHandoffs: BigInt(1),
  };
}
function coverage(overrides: Record<string, bigint> = {}) {
  return {
    total: BigInt(0), withVisitorIdentity: BigInt(0), withoutVisitorIdentity: BigInt(0),
    inConsentedJourneys: BigInt(0), outsideConsentedJourneys: BigInt(0),
    exactSearchLinks: BigInt(0), eligibleWithoutExactSearch: BigInt(0),
    withRequestId: BigInt(0), flights: BigInt(0), hotels: BigInt(0), cars: BigInt(0), ...overrides,
  };
}

function fixture(batches: unknown[][] = [], clock = now) {
  let authorized = true;
  let available = true;
  let failure = false;
  let authCalls = 0;
  let databaseCalls = 0;
  const queries: Prisma.Sql[] = [];
  const transactionOptions: unknown[] = [];
  const database = {
    async $transaction(work: (tx: unknown) => Promise<unknown>, options: unknown) {
      transactionOptions.push(options);
      if (failure) throw new Error("private database credentials must not escape");
      return work({
        async $executeRaw() { return 0; },
        async $queryRaw(query: Prisma.Sql) { queries.push(query); return batches.shift() ?? []; },
      });
    },
  } as unknown as AdminJourneyDatabase;
  const service = createAdminJourneyService({
    authorize: async () => { authCalls += 1; return authorized; },
    database: () => { databaseCalls += 1; return available ? database : null; },
    environment: () => "staging", now: () => clock,
  });
  return { service, queries, transactionOptions, calls: () => ({ authCalls, databaseCalls }),
    deny: () => { authorized = false; }, offline: () => { available = false; }, fail: () => { failure = true; } };
}

test("all direct admin journey readers authorize before parsing or touching the database", async () => {
  const f = fixture();
  f.deny();
  assert.deepEqual(await f.service.list({ secret: "invalid" }), { status: "forbidden" });
  assert.deepEqual(await f.service.detail("invalid"), { status: "forbidden" });
  assert.deepEqual(await f.service.summary({ limit: "999" }), { status: "forbidden" });
  assert.deepEqual(f.calls(), { authCalls: 3, databaseCalls: 0 });
});

test("strict validation rejects bad filters before a database connection is requested", async () => {
  const f = fixture();
  assert.equal((await f.service.list({ visitorId: "../secret" })).status, "invalid");
  assert.equal((await f.service.detail("../../secret")).status, "invalid");
  assert.equal((await f.service.summary({ environment: "all" })).status, "invalid");
  assert.equal(f.calls().databaseCalls, 0);
});

test("empty, unavailable storage, and an inaccessible journey are distinct results", async () => {
  const f = fixture();
  const empty = await f.service.list();
  assert.equal(empty.status, "ok");
  if (empty.status === "ok") assert.deepEqual(empty.data.items, []);
  assert.deepEqual(await f.service.detail("journey-001"), { status: "not_found" });
  f.offline();
  assert.deepEqual(await f.service.list(), { status: "unavailable" });
  assert.deepEqual(await f.service.summary(), { status: "unavailable" });
});

test("storage failures return no partial result or private database diagnostic", async () => {
  const f = fixture();
  f.fail();
  for (const result of [await f.service.list(), await f.service.detail("journey-001"), await f.service.summary()]) {
    assert.deepEqual(result, { status: "unavailable" });
    assert.doesNotMatch(JSON.stringify(result), /credentials|SELECT|password/);
  }
});

test("list pages expose a bounded safe DTO and continue from the last included timestamp and ID", async () => {
  const f = fixture([[{ ...journey(), tokenHash: "private", metadata: { secret: true } }, journey("journey-001")]]);
  const result = await f.service.list({ limit: "1", product: "FLIGHT" });
  assert.equal(result.status, "ok");
  if (result.status !== "ok") return;
  assert.equal(result.data.items.length, 1);
  assert.equal(result.data.items[0].id, "journey-002");
  assert.equal(result.data.items[0].eventCount, 4);
  assert.deepEqual(result.data.items[0].identity, { kind: "guest", visitorId: "visitor-001", userId: null });
  assert.doesNotMatch(JSON.stringify(result), /tokenHash|metadata|private/);
  const continuation = parseAdminJourneyQuery({ cursor: result.data.nextCursor! }, "list", now, "staging");
  assert.equal(continuation.status, "ok");
  if (continuation.status === "ok") {
    assert.equal(continuation.data.cursor?.id, "journey-002");
    assert.equal(continuation.data.cursor?.at, at.toISOString());
    assert.equal(continuation.data.scope.product, "FLIGHT");
  }
  assert.deepEqual(f.transactionOptions[0], { isolationLevel: "RepeatableRead", maxWait: 1000, timeout: 10000 });
});

test("detail redacts URLs and metadata while keeping exact versus legacy handoff correlation explicit", async () => {
  const searchQuery = { searchNetwork: { ipAddress: "8.8.4.4", countryCode: "NG" } };
  const handoffLocation = createStoredNetworkLocationObservation({ publicIp: "2606:4700:4700::1111", countryCode: "GB", ingress: "verified-render",
    observedAt: at.toISOString(), resolvedAt: new Date(+at + 100).toISOString(), source: "ipinfo-lite" });
  const f = fixture([[journey()], [
    { ...event(), searchQuery, handoffLocation },
    { ...event("event-002"), searchHistoryId: null, sourcePage: "https://attacker.example/private", handoffLocation },
    { ...event("event-003"), product: null, searchHistoryId: null, sourcePage: "native_flight_details" },
    { ...event("event-004"), searchHistoryId: null, sourcePage: "/account/private-reference" },
  ]]);
  const result = await f.service.detail("journey-002");
  assert.equal(result.status, "ok");
  if (result.status !== "ok") return;
  assert.equal(result.data.events[0].sourcePage, "/flights/details");
  assert.equal(result.data.events[0].handoff?.destinationDomain, "provider.example");
  assert.equal(result.data.events[0].handoff?.searchCorrelation, "exact");
  assert.deepEqual(result.data.events[0].handoff?.location, readNetworkLocationObservation(handoffLocation));
  assert.deepEqual(result.data.events[0].handoff?.ipReference, { kind: "handoff", id: "redirect-001", environment: "staging", observedAt: at.toISOString() });
  assert.deepEqual(result.data.events[0].search?.location, { observation: null, countryCode: "NG",
    ipReference: { kind: "search", id: "search-001", environment: "staging", observedAt: null } });
  assert.equal(result.data.events[1].handoff?.searchCorrelation, "unavailable");
  assert.equal(result.data.events[1].search, null);
  assert.equal(result.data.events[1].sourcePage, null);
  assert.equal(result.data.events[2].sourcePage, "/native_flight_details");
  assert.equal(result.data.events[3].sourcePage, null);
  assert.equal(result.data.events[3].handoff?.searchCorrelation, "unavailable");
  assert.doesNotMatch(JSON.stringify(result), /tokenHash|destinationUrl|metadata|query|secret|private|attacker|8\.8\.4\.4|2606:4700/);
});

test("verified save and share details retain exact event order and redact unsafe result references", async () => {
  const linked = [
    { ...event("save-step"), type: "RESULT_SAVED", action: "local_saved",
      resultReference: "flight-ref", redirectLogId: null, destinationUrl: null },
    { ...event("share-step"), type: "RESULT_SHARED", action: "share_link_copied",
      resultReference: "private@provider.example/sensitive", redirectLogId: null, destinationUrl: null },
    { ...event("unsave-step"), type: "RESULT_UNSAVED", action: "local_unsaved",
      resultReference: "flight-ref", redirectLogId: null, destinationUrl: null },
  ];
  const f = fixture([[journey()], linked]);
  const result = await f.service.detail("journey-002");
  assert.equal(result.status, "ok");
  if (result.status !== "ok") return;
  assert.deepEqual(result.data.events.map(row => row.type), ["RESULT_SAVED", "RESULT_SHARED", "RESULT_UNSAVED"]);
  assert.equal(result.data.events[0].action, "local_saved");
  assert.equal(result.data.events[0].resultReference, "flight-ref");
  assert.equal(result.data.events[1].action, "share_link_copied");
  assert.equal(result.data.events[1].resultReference, null);
  assert.doesNotMatch(JSON.stringify(result), /private@provider|sensitive|tokenHash/);
});

test("Journey History shows all recorded price alert transitions and only their own platform", async () => {
  const stages = ["PRICE_ALERT_CREATED", "PRICE_ALERT_PAUSED", "PRICE_ALERT_REACTIVATED", "PRICE_ALERT_DELETED"];
  const sources = ["WEB", "ANDROID", "IOS", "UNKNOWN"];
  const recorded = stages.map((type, index) => ({
    ...event("alert-" + index), type, redirectLogId: null, sourcePage: null,
    alertMode: "TARGET", alertCurrency: "USD", alertTargetPrice: "350.00",
    alertApplicationSource: sources[index],
    alertPlatform: index === 0 ? "Mobile web (reported)" : "Desktop web (reported)",
  }));
  const f = fixture([[journey()], recorded]);
  const result = await f.service.detail("journey-002");
  assert.equal(result.status, "ok");
  if (result.status !== "ok") return;
  assert.deepEqual(result.data.events.map(row => row.type), stages);
  assert.deepEqual(result.data.events.map(row => row.alertActionPlatform), ["Mobile web (reported)", "Android app", "iOS app", undefined]);
  assert.equal(result.data.events[2].alertDetails?.targetPrice, "350.00");
  for (const stage of stages) assert.ok(f.queries[1].sql.includes(stage));
});

test("historical journey filter detail exposes only exact approved selection sets", async () => {
  const valid = [{ group: "facilities", option: "wifi" }];
  const filter = { ...event(), type: "SEARCH_FILTER_APPLIED", product: "HOTEL", filterGroup: "facilities" };
  const f = fixture([[journey()], [
    { ...filter, id: "known", filterSelections: valid },
    { ...filter, id: "unverified", filterSelections: [...valid, { group: "facilities", option: "private guest text" }] },
    { ...filter, id: "wrong-product", filterSelections: [{ group: "airports", option: "JFK" }] },
  ]]);
  const result = await f.service.detail("journey-002");
  assert.equal(result.status, "ok");
  if (result.status !== "ok") return;
  assert.deepEqual(result.data.events.map(row => row.filterSelections), [valid, null, null]);
  assert.ok(result.data.events.every(row => row.filterGroup === "facilities"));
  assert.doesNotMatch(JSON.stringify(result), /private guest text/);
});

test("new flight stages are preserved separately from offer selection and expose only safe references", async () => {
  const f = fixture([[journey()], [
    { ...event("opened"), type: "FLIGHT_DETAILS_VIEWED", redirectLogId: null,
      destinationUrl: null, sourcePage: "/flight-results", resultReference: "flight_01" },
    { ...event("fare"), type: "OFFER_SELECTED", redirectLogId: null,
      destinationUrl: null, sourcePage: "/flight-details", resultReference: "fare_01" },
    { ...event("deal"), type: "PROVIDER_DEAL_SELECTED", redirectLogId: null,
      destinationUrl: null, sourcePage: "/flight-details", resultReference: "deal_01" },
    { ...event("invalid"), type: "PROVIDER_DEAL_SELECTED", redirectLogId: null,
      destinationUrl: null, sourcePage: "/flight-details", resultReference: "https://private.invalid/redirect?token=secret" },
  ]]);
  const result = await f.service.detail("journey-002");
  assert.equal(result.status, "ok");
  if (result.status !== "ok") return;
  assert.deepEqual(result.data.events.map(x => x.type),
    ["FLIGHT_DETAILS_VIEWED", "OFFER_SELECTED", "PROVIDER_DEAL_SELECTED", "PROVIDER_DEAL_SELECTED"]);
  assert.deepEqual(result.data.events.map(x => x.resultReference),
    ["flight_01", "fare_01", "deal_01", null]);
  assert.doesNotMatch(JSON.stringify(result), /private.invalid|token=secret/);
});

test("journey detail exposes route confirmation only on the matching Flight stage and source", async () => {
  const opening = { ...event("opened"), type: "FLIGHT_DETAILS_VIEWED", redirectLogId: null,
    sourcePage: "/flight-results", flightDetailsRouteOpened: true };
  const f = fixture([[journey()], [
    opening,
    { ...opening, id: "old", flightDetailsRouteOpened: undefined },
    { ...opening, id: "wrong-source", sourcePage: "/flight-details" },
    { ...opening, id: "wrong-stage", type: "OFFER_SELECTED" },
  ]]);
  const result = await f.service.detail("journey-002");
  assert.equal(result.status, "ok");
  if (result.status === "ok") {
    assert.deepEqual(result.data.events.map(row => row.flightDetailsRouteOpened), [true, undefined, undefined, undefined]);
  }
});

test("detail continuation uses event timestamp and ID and is bound to the requested journey", async () => {
  const f = fixture([[journey()], [event(), event("event-002")]]);
  const result = await f.service.detail("journey-002", { limit: "1" });
  assert.equal(result.status, "ok");
  if (result.status !== "ok") return;
  assert.equal(result.data.events.length, 1);
  const continuation = parseAdminJourneyQuery({ cursor: result.data.nextCursor! }, "detail", now, "staging", "journey-002");
  assert.equal(continuation.status, "ok");
  if (continuation.status === "ok") assert.equal(continuation.data.cursor?.id, "event-001");
  assert.equal(parseAdminJourneyQuery({ cursor: result.data.nextCursor! }, "detail", now, "staging", "journey-003").status, "invalid");
});

test("summary keeps distinct identities, stage observations, search outcomes and operational totals separate", async () => {
  const f = fixture([[summary()], [{ total: BigInt(20), success: BigInt(15), partial: BigInt(3), failed: BigInt(2), partialWithResults: BigInt(1), partialWithoutResults: BigInt(2) }],
    [coverage({ total: BigInt(9), withVisitorIdentity: BigInt(5), withoutVisitorIdentity: BigInt(4),
      inConsentedJourneys: BigInt(5), outsideConsentedJourneys: BigInt(4),
      exactSearchLinks: BigInt(5), withRequestId: BigInt(5), flights: BigInt(4), hotels: BigInt(3), cars: BigInt(2) })]]);
  const result = await f.service.summary({ product: "FLIGHT" });
  assert.equal(result.status, "ok");
  if (result.status !== "ok") return;
  assert.deepEqual(result.data.identities, { total: 3, guests: 1, registered: 2, registeredAccounts: 1 });
  assert.equal(result.data.journeys, 4);
  assert.equal(result.data.rawEvents, 12);
  assert.deepEqual(result.data.stages.OFFER_SELECTED, { identities: 1, journeys: 1, events: 2 });
  assert.deepEqual(result.data.recordedSearches, { total: 5, success: 3, partial: 1, failed: 1 });
  assert.deepEqual(result.data.handoffCorrelation, { exactEvents: 1, uncorrelatedEvents: 1 });
  assert.deepEqual(result.data.operationalHandoffs, {
    scope: "environment_and_date_only", total: 9,
    withVisitorIdentity: 5, withoutVisitorIdentity: 4,
    inConsentedJourneys: 5, outsideConsentedJourneys: 4,
    exactSearchLinks: 5, eligibleWithoutExactSearch: 0, withRequestId: 5, flights: 4, hotels: 3, cars: 2,
  });
  assert.deepEqual(result.data.operationalSearches, { scope: "environment_and_date_only", total: 20, success: 15, partial: 3, failed: 2, partialWithResults: 1, partialWithoutResults: 2 });
  const operationalSearchSql = f.queries.find(query => query.sql.includes('FROM "SearchHistory"'));
  assert.ok(operationalSearchSql);
  assert.match(operationalSearchSql.sql, /"countAsSearch" = TRUE/, "Search Performance counts canonical searches only");
  assert.doesNotThrow(() => JSON.stringify(result));
});

test("unsafe numeric aggregates fail as unavailable instead of returning rounded counts", async () => {
  const f = fixture([[{ ...journey(), eventCount: BigInt(Number.MAX_SAFE_INTEGER) + BigInt(1) }]]);
  assert.deepEqual(await f.service.list(), { status: "unavailable" });
});

test("user-controlled provider text stays a SQL parameter across list, detail and summary", async () => {
  const provider = "x' OR TRUE; --";
  const f = fixture([[], [], [summary()], [{ total: BigInt(0), success: BigInt(0), partial: BigInt(0), failed: BigInt(0) }], [coverage()]]);
  await f.service.list({ provider });
  await f.service.detail("journey-001", { provider });
  await f.service.summary({ provider });
  for (const query of f.queries.slice(0, 3)) {
    assert.equal(query.values.includes(provider), true);
    assert.equal(query.sql.includes(provider), false);
  }
  const operationalHandoffQuery = f.queries.find(query => query.sql.includes("eligible_handoff_redirects"));
  assert.ok(operationalHandoffQuery);
  // Operational provider redirect coverage must not be narrowed by a journey-cohort filter.
  assert.equal(operationalHandoffQuery.values.includes(provider), false);
  assert.equal(operationalHandoffQuery.sql.includes(provider), false);
  assert.match(operationalHandoffQuery.sql, /r\."type"::text = 'FLIGHT'/);
  assert.match(operationalHandoffQuery.sql, /r\."type"::text = 'HOTEL'/);
  assert.match(operationalHandoffQuery.sql, /r\."metadata"->>'environment'/);
});

test("handoff coverage fails closed on missing or irreconcilable aggregates", async () => {
  const cases = [
    coverage({ total: BigInt(2), withVisitorIdentity: BigInt(1), withoutVisitorIdentity: BigInt(0),
      inConsentedJourneys: BigInt(1), outsideConsentedJourneys: BigInt(1),
      exactSearchLinks: BigInt(1) }),
    coverage({ total: BigInt(1), withVisitorIdentity: BigInt(1),
      inConsentedJourneys: BigInt(1), exactSearchLinks: BigInt(2) }),
    coverage({ total: BigInt(1), withoutVisitorIdentity: BigInt(1),
      inConsentedJourneys: BigInt(1), exactSearchLinks: BigInt(1) }),
    coverage({ total: BigInt(2), withVisitorIdentity: BigInt(2),
      outsideConsentedJourneys: BigInt(2), flights: BigInt(2), hotels: BigInt(1) }),
  ];
  for (const bad of cases) {
    const f = fixture([[summary()], [{ total: BigInt(0), success: BigInt(0), partial: BigInt(0), failed: BigInt(0) }], [bad]]);
    assert.deepEqual(await f.service.summary(), { status: "unavailable" });
  }
  const missing = fixture([[summary()], [{ total: BigInt(0), success: BigInt(0), partial: BigInt(0), failed: BigInt(0) }]]);
  assert.deepEqual(await missing.service.summary(), { status: "unavailable" });
});

test("All time accepts the explicit epoch anchor while ordinary intervals remain capped at 90 days", () => {
  const all = parseAdminJourneyQuery({
    from: "1970-01-01T00:00:00.000Z",
    to: now.toISOString(),
  }, "list", now, "staging");
  assert.equal(all.status, "ok");
  if (all.status !== "ok") return;
  assert.equal(all.data.scope.environment, "staging");
  assert.equal(all.data.scope.from, "1970-01-01T00:00:00.000Z");
  assert.equal(parseAdminJourneyQuery({
    from: "2026-01-01T00:00:00.000Z",
    to: now.toISOString(),
  }, "list", now, "staging").status, "invalid");
  assert.equal(parseAdminJourneyQuery({
    from: "1970-01-01T00:00:00.000Z",
    to: new Date(now.getTime() + 86400000).toISOString(),
  }, "list", now, "staging").status, "invalid");
});

test("the Overview summary accepts 90 local dates spanning fall-back without extending the API limit", async () => {
  const zone = "Australia/Sydney";
  const range = resolveOverviewRange({ range: "custom", from: "2026-02-01", to: "2026-05-01" }, now, zone);
  assert.equal(range.invalidCustom, false);
  assert.equal(range.to.getTime() - range.from.getTime(), (90 * 24 + 1) * 3_600_000);
  const input = { from: range.from.toISOString(), to: range.to.toISOString() };
  const f = fixture([[summary()], [{ total: BigInt(0), success: BigInt(0), partial: BigInt(0), failed: BigInt(0) }], [coverage()]]);

  assert.equal((await f.service.summary(input)).status, "invalid");
  assert.equal((await f.service.summary(input, "UTC")).status, "invalid");
  const arbitraryRange = { ...input, from: new Date(range.from.getTime() + 60_000).toISOString() };
  assert.equal((await f.service.summary(arbitraryRange, zone)).status, "invalid");
  assert.equal(f.calls().databaseCalls, 0);

  const result = await f.service.summary(input, zone);
  assert.equal(result.status, "ok");
  if (result.status === "ok") {
    assert.equal(result.data.scope.from, input.from);
    assert.equal(result.data.scope.to, input.to);
  }
  assert.equal(f.calls().databaseCalls, 1);
});

test("Journey list, summary, detail and continuations accept 90 New York dates across fall-back", async () => {
  const zone = "America/New_York";
  const clock = new Date("2026-11-25T10:00:00.000Z");
  const selection = { range: "custom", from: "2026-08-07", to: "2026-11-04" };
  const bounds = journeyWindow(selection, clock, zone);
  assert.deepEqual(bounds, { from: "2026-08-07T04:00:00.000Z", to: "2026-11-05T05:00:00.000Z" });
  const calendarZone = journeyCalendarTimeZone(selection, zone);
  assert.equal(calendarZone, zone);
  assert.equal(journeyCalendarTimeZone({ range: "custom", ...bounds }, zone), undefined);

  const f = fixture([
    [journey(), journey("journey-001")],
    [journey("journey-001")],
    [summary()], [{ total: BigInt(0), success: BigInt(0), partial: BigInt(0), failed: BigInt(0) }], [coverage()],
    [journey()], [event("event-001"), event("event-002")],
    [journey()], [event("event-002")],
  ], clock);
  assert.equal((await f.service.list(bounds)).status, "invalid");
  assert.equal((await f.service.detail("journey-002", bounds)).status, "invalid");
  assert.equal((await f.service.list({ ...bounds, calendarTimeZone: zone })).status, "invalid");
  assert.equal((await f.service.list({ ...bounds, from: "2026-08-07T04:01:00.000Z" }, calendarZone)).status, "invalid");
  assert.equal(f.calls().databaseCalls, 0);

  const list = await f.service.list({ ...bounds, limit: "1" }, calendarZone);
  assert.ok(list.status === "ok" && list.data.nextCursor);
  assert.equal((await f.service.list({ ...bounds, cursor: list.data.nextCursor, limit: "1" }, calendarZone)).status, "ok");
  assert.equal((await f.service.summary(list.data.scope, calendarZone)).status, "ok");
  const detail = await f.service.detail("journey-002", { ...bounds, limit: "1" }, calendarZone);
  assert.ok(detail.status === "ok" && detail.data.nextCursor);
  assert.equal((await f.service.detail("journey-002", { ...bounds, cursor: detail.data.nextCursor, limit: "1" }, calendarZone)).status, "ok");
  assert.equal(parseAdminJourneyQuery({ cursor: list.data.nextCursor, environment: "production" }, "list", clock,
    "staging", undefined, calendarZone).status, "invalid");
});

test("91 local days are rejected even while the last day is too early to exceed the elapsed cap", () => {
  const selection = { range: "custom", from: "2026-02-01", to: "2026-05-02" };
  const clock = new Date("2026-05-02T04:01:00.000Z");
  assert.deepEqual(journeyWindow(selection, clock, "America/New_York"), {});
});

test("opening Journey details keeps the list's cutoff while the final local day is in progress", () => {
  const zone = "America/New_York";
  const clock = new Date("2026-11-05T04:55:00.000Z");
  const selection = { range: "custom", from: "2026-08-07", to: "2026-11-04", asOf: "2026-11-05T04:45:00.000Z" };
  assert.deepEqual(journeyDetailCalendarWindow(selection, clock, zone), {
    from: "2026-08-07T04:00:00.000Z", to: selection.asOf,
  });
  assert.equal(journeyDetailCalendarWindow({ ...selection, asOf: "2026-11-04T03:00:00.000Z" }, clock, zone).to, clock.toISOString());
});

test("All time cursor preserves consent-aware environment and original historical window", async () => {
  const f = fixture([[journey(), journey("journey-001")]]);
  const first = await f.service.list({ from: "1970-01-01T00:00:00.000Z", to: now.toISOString(), limit: "1" });
  assert.equal(first.status, "ok");
  if (first.status !== "ok") return;
  assert.ok(first.data.nextCursor);
  const continued = parseAdminJourneyQuery({ cursor: first.data.nextCursor! }, "list", now, "staging");
  assert.equal(continued.status, "ok");
  if (continued.status !== "ok") return;
  assert.equal(continued.data.scope.from, "1970-01-01T00:00:00.000Z");
  assert.equal(continued.data.scope.to, now.toISOString());
  assert.equal(continued.data.scope.environment, "staging");
  assert.equal(parseAdminJourneyQuery({ cursor: first.data.nextCursor!, environment: "production" }, "list", now, "staging").status, "invalid");
  assert.deepEqual(f.transactionOptions[0], { isolationLevel: "RepeatableRead", maxWait: 1000, timeout: 10000 });
});
