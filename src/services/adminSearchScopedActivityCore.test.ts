import assert from "node:assert/strict";
import test from "node:test";

import { createAdminSearchScopedActivityReader } from "./adminSearchScopedActivityCore";

const searchId = "search_123456";
const requestId = "c12854df-f93a-4706-89e2-ef198798db03";
const env = "staging" as const;
const time = new Date("2026-11-16T12:34:00.000Z");
const urlParams = (cursor?: string) => new URLSearchParams({ environment: env, ...(cursor ? { cursor } : {}) });

function searchRow(overrides: Record<string, unknown> = {}) {
  return {
    id: searchId, requestId, type: "FLIGHT", query: { environment: env }, createdAt: time,
    userId: null, visitorId: "guest_00001",
    visitor: { consentStatus: "GRANTED", trackingDisabledAt: null, currentUserId: null },
    ...overrides,
  };
}

function eventRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "event_000001", type: "RESULTS_VIEWED", product: "FLIGHT",
    provider: "Duffel", redirectLogId: null, metadata: { environment: env },
    createdAt: time,
    ...overrides,
  };
}

function handoffRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "handoff_000001", createdAt: time, provider: "Duffel", route: "ABV → ACC",
    price: { toString: () => "412.00" }, currency: "USD", ...overrides,
  };
}

function visitRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "visit_000001", createdAt: time, userId: null,
    metadata: { environment: env, pageKey: "flight_results", transport: "web",
      platform: "Desktop web", linkedSearchHistoryId: searchId, linkedJourneyId: "journey_1" },
    ...overrides,
  };
}

function reader(input: {
  authorized?: boolean;
  activeEnvironment?: "staging" | "production";
  search?: ReturnType<typeof searchRow> | null;
  events?: Array<ReturnType<typeof eventRow>>;
  links?: Array<{ journeyId: string }>;
  visits?: Array<ReturnType<typeof visitRow>>;
  handoffs?: Array<ReturnType<typeof handoffRow>>;
  fail?: boolean;
} = {}) {
  let searchQuery: unknown = null;
  let pageQuery: unknown = null;
  let handoffQuery: { sql: string; values: unknown[] } | null = null;
  let databaseCalls = 0;
  const eventQueries: Array<{ where: Record<string, unknown>; distinct?: string[] }> = [];
  const read = createAdminSearchScopedActivityReader({
    authorize: async () => input.authorized !== false,
    environment: () => input.activeEnvironment ?? env,
    database: () => {
      databaseCalls++;
      return {
        searchHistory: {
          findFirst: async (args: unknown) => {
            searchQuery = args;
            if (input.fail) throw new Error("simulated read failure");
            return input.search === undefined ? searchRow() : input.search;
          },
        },
        journeyEvent: {
          findMany: async (args: (typeof eventQueries)[number]) => {
            eventQueries.push(args);
            return args.distinct ? input.links ?? [] : input.events ?? [];
          },
        },
        analyticsEvent: { findMany: async (args: unknown) => { pageQuery = args; return input.visits ?? []; } },
        $queryRaw: async (args: typeof handoffQuery) => { handoffQuery = args; return input.handoffs ?? []; },
      } as never;
    },
  });
  return {
    read,
    inspected: () => ({ searchQuery, eventQueries, pageQuery, handoffQuery, databaseCalls }),
  };
}

function exactJourneyScope(instance: ReturnType<typeof reader>) {
  return (instance.inspected().eventQueries[0].where.AND as Array<Record<string, unknown>>)[0];
}

test("authorization precedes even invalid query input and database access", async () => {
  const instance = reader({ authorized: false });
  assert.equal((await instance.read("invalid", new URLSearchParams({ evil: "yes" }))).status, "forbidden");
  assert.equal(instance.inspected().databaseCalls, 0);
});

test("rejects unrecognized or duplicated filters and malformed cursors", async () => {
  const instance = reader();
  assert.equal((await instance.read(searchId, new URLSearchParams({ environment: env, userId: "victim" }))).status, "invalid");
  assert.equal((await instance.read(searchId, urlParams("tampered"))).status, "invalid");
  assert.equal((await instance.read(searchId, new URLSearchParams([["environment", env], ["environment", "production"]]))).status, "invalid");
  assert.equal(instance.inspected().databaseCalls, 0);
});

test("cross-environment activity cannot query another deployment's sessions", async () => {
  const instance = reader({ activeEnvironment: "production" });
  assert.deepEqual(await instance.read(searchId, urlParams()), {
    status: "ok", data: { events: [], nextCursor: null, searchOnly: true },
  });
  assert.equal(instance.inspected().databaseCalls, 0);
});

test("operational guest exposes the exact handoff without consulting Analytics", async () => {
  const instance = reader({
    search: searchRow({ visitorId: null, visitor: null, userId: null }),
    handoffs: [handoffRow({ destinationUrl: "https://provider.test/?token=private" })],
  });
  const result = await instance.read(searchId, urlParams());
  assert.equal(result.status, "ok");
  if (result.status !== "ok") return;
  assert.equal(result.data.searchOnly, true);
  assert.equal(result.data.events.length, 1);
  assert.equal(result.data.events[0].stage, "PROVIDER_HANDOFF_STARTED");
  assert.equal(result.data.events[0].evidence, "operational");
  assert.deepEqual(result.data.events[0].handoff, { route: "ABV → ACC", price: "412.00", currency: "USD" });
  assert.doesNotMatch(JSON.stringify(result), /provider\.test|token=private/);
  assert.equal(instance.inspected().eventQueries.length, 0);
  assert.deepEqual((instance.inspected().searchQuery as { where: unknown }).where, {
    id: searchId, query: { path: ["environment"], equals: env },
  });
  assert.ok(instance.inspected().handoffQuery?.values.includes(searchId));
  assert.ok(instance.inspected().handoffQuery?.values.includes(requestId));
});

test("withdrawn and disabled visitors never read optional interactions", async () => {
  for (const visitor of [
    { consentStatus: "WITHDRAWN", trackingDisabledAt: null },
    { consentStatus: "GRANTED", trackingDisabledAt: new Date("2026-11-15T00:00:00.000Z") },
  ]) {
    const instance = reader({ search: searchRow({ visitor }), handoffs: [handoffRow()] });
    const result = await instance.read(searchId, urlParams());
    assert.equal(result.status, "ok");
    if (result.status !== "ok") continue;
    assert.deepEqual(result.data.events.map(event => event.evidence), ["operational"]);
    assert.equal(instance.inspected().eventQueries.length, 0);
    assert.equal(instance.inspected().pageQuery, null);
  }
});

test("exact guest, registered and historically linked guest events each enforce their eligibility predicates", async () => {
  const guest = reader({ events: [eventRow()] });
  assert.equal((await guest.read(searchId, urlParams())).status, "ok");
  const where = exactJourneyScope(guest);
  assert.equal(where.searchHistoryId, searchId);
  assert.deepEqual(where.metadata, { path: ["environment"], equals: env });
  const policy = (where.journey as { is: { visitorId: string; visitor: { is: Record<string, unknown> } } }).is;
  assert.equal(policy.visitorId, "guest_00001");
  assert.equal(policy.visitor.is.consentStatus, "GRANTED");
  assert.equal(policy.visitor.is.currentUserId, null);
  assert.deepEqual(policy.visitor.is.identityLinks, { none: {} });
  for (const userId of ["account_00001", null]) {
    const account = reader({
      search: searchRow({
        userId,
        visitor: { consentStatus: "GRANTED", trackingDisabledAt: null, currentUserId: "account_00001" },
      }),
      links: [{ journeyId: "journey_1" }],
    });
    assert.equal((await account.read(searchId, urlParams())).status, "ok");
    const journey = JSON.stringify(exactJourneyScope(account).journey);
    assert.match(journey, /"currentUserId":"account_00001"/);
    assert.match(journey, /"identityLinks":\{"some":\{"userId":"account_00001"\},"none":\{"userId":\{"not":"account_00001"\}\}\}/);
    assert.match(journey, /"status":"ACTIVE","emailVerified":\{"not":null\}/);
    const pageQuery = account.inspected().pageQuery as { where: { OR: Array<{ userId: string | null }> } };
    assert.deepEqual(pageQuery.where.OR, userId ? [{ userId }] : [{ userId: null }, { userId: "account_00001" }]);
  }
});

test("verified recorded interactions include details and workflow actions with their actual meanings", async () => {
  const details = eventRow({ id: "event_details", type: "RESULT_DETAILS_OPENED", product: "HOTEL",
    metadata: { resultId: "hotel:112", observedSource: "customer_display", raw: "private",
      observedResult: { label: "Displayed hotel", amount: 150, currency: "USD", priceBasis: "per_night", provider: "Hotel provider" } } });
  const properties = [
    details,
    eventRow({ id: "event_rate", type: "RATE_DETAILS_OPENED", product: "HOTEL", metadata: { resultId: "rate-2" } }),
    eventRow({ id: "event_edit", type: "SEARCH_EDIT_APPLIED", product: "HOTEL", metadata: { editFields: ["rooms", "private", "cabin"] } }),
    eventRow({ id: "event_filter", type: "SEARCH_FILTER_APPLIED", product: "HOTEL", metadata: { filterGroup: "stars" } }),
    eventRow({ id: "event_sort", type: "SEARCH_SORT_CHANGED", product: "HOTEL", metadata: { sortMode: "rating" } }),
    eventRow({ id: "event_save", type: "RESULT_SAVED", product: "HOTEL", metadata: { action: "local_saved" } }),
    eventRow({ id: "event_unsave", type: "RESULT_UNSAVED", product: "HOTEL" }),
    eventRow({ id: "event_share", type: "RESULT_SHARED", product: "HOTEL", metadata: { action: "share_link_copied" } }),
    eventRow({ id: "event_alert", type: "PRICE_ALERT_CREATED", product: "HOTEL" }),
    eventRow({ id: "event_fake", type: "OFFER_SELECTED", product: "CAR" }),
  ];
  const instance = reader({ search: searchRow({ type: "HOTEL" }), events: properties });
  const result = await instance.read(searchId, urlParams());
  assert.equal(result.status, "ok");
  if (result.status !== "ok") return;
  assert.deepEqual(result.data.events.map(event => event.label), [
    "Result details opened", "Rate details opened", "Search edit submitted", "Results filter applied",
    "Results sort changed", "Saved locally", "Result unsaved", "Result link copied", "Price alert created",
  ]);
  assert.ok(result.data.events.every(event => event.evidence === "analytics"));
  assert.equal(result.data.events[0].observedResult?.label, "Displayed hotel");
  assert.equal(result.data.events[2].detail, "Rooms");
  assert.doesNotMatch(JSON.stringify(result), /private|OFFER_SELECTED/);
  const query = JSON.stringify(instance.inspected().eventQueries[0].where);
  for (const event of properties.slice(0, -1)) assert.match(query, new RegExp(event.type));
});

test("exact search activity labels every recorded price alert transition and its action device", async () => {
  const stages = ["PRICE_ALERT_CREATED", "PRICE_ALERT_PAUSED", "PRICE_ALERT_REACTIVATED", "PRICE_ALERT_DELETED"];
  const sources = ["WEB", "ANDROID", "IOS", "UNKNOWN"];
  const search = searchRow({ type: "HOTEL", userId: "account_00001",
    visitor: { consentStatus: "GRANTED", trackingDisabledAt: null, currentUserId: "account_00001" } });
  const instance = reader({ search, events: stages.map((type, index) => eventRow({
    type, id: "event_alert_" + index, product: "HOTEL", metadata: {
      environment: env, applicationSource: sources[index], platform: "Desktop web (reported)", alertId: "private-alert-reference",
    },
  })) });
  const result = await instance.read(searchId, urlParams());
  assert.equal(result.status, "ok");
  if (result.status !== "ok") return;
  assert.deepEqual(result.data.events.map(event => event.label), [
    "Price alert created", "Price alert paused", "Price alert resumed", "Price alert deleted",
  ]);
  assert.deepEqual(result.data.events.map(event => event.alertActionPlatform), ["Desktop web (reported)", "Android app", "iOS app", undefined]);
  assert.doesNotMatch(JSON.stringify(result), /private-alert-reference/);
  const query = JSON.stringify(instance.inspected().eventQueries[0].where);
  for (const stage of stages) assert.match(query, new RegExp(stage));
});

test("a different action, product or external URL cannot become a selected fare reference", async () => {
  const instance = reader({
    events: [
      eventRow({ id: "event_committed", type: "FLIGHT_DETAILS_VIEWED",
        metadata: { resultId: "flight:112", sourcePage: "/flight-results", flightDetailsRouteOpened: true } }),
      eventRow({ id: "event_details", type: "FLIGHT_DETAILS_VIEWED", metadata: { resultId: "flight:112" } }),
      eventRow({ id: "event_fare", type: "OFFER_SELECTED", metadata: { resultId: "fare-2", sourcePage: "/flight-details" } }),
      eventRow({ id: "event_deal", type: "PROVIDER_DEAL_SELECTED", metadata: { resultId: "deal_003" } }),
      eventRow({ id: "event_bad", type: "OFFER_SELECTED", metadata: { resultId: "https://secret.test?token=private" } }),
    ],
  });
  const result = await instance.read(searchId, urlParams());
  assert.equal(result.status, "ok");
  if (result.status !== "ok") return;
  assert.deepEqual(result.data.events.map(event => event.label),
    ["Flight details opened", "Flight details viewed", "Fare selected", "Provider deal selected", "Offer selected"]);
  assert.deepEqual(result.data.events.map(event => event.offerReference), ["flight:112", "flight:112", "fare-2", "deal_003", null]);
  assert.deepEqual(result.data.events.map(event => event.flightDetailsRouteOpened), [true, undefined, undefined, undefined, undefined]);
  assert.doesNotMatch(JSON.stringify(result), /secret\.test|private/);
});

test("an exact optional duplicate handoff produces one operational record", async () => {
  const instance = reader({
    events: [eventRow({ type: "PROVIDER_HANDOFF_STARTED", redirectLogId: "handoff_000001" }), eventRow({ id: "event_000002" })],
    handoffs: [handoffRow()],
  });
  const result = await instance.read(searchId, urlParams());
  assert.equal(result.status, "ok");
  if (result.status !== "ok") return;
  assert.deepEqual(result.data.events.map(event => event.id), ["j-event_000002", "h-handoff_000001"]);
  assert.doesNotMatch(JSON.stringify(instance.inspected().eventQueries[0]), /PROVIDER_HANDOFF_STARTED/);
});

test("visits require the exact linked journey, selected search, recorded owner and eligible page", async () => {
  const wrong = (metadata: Record<string, unknown>) => visitRow({ metadata: { ...visitRow().metadata, ...metadata } });
  const instance = reader({
    links: [{ journeyId: "journey_1" }],
    visits: [
      visitRow(), wrong({ linkedSearchHistoryId: "search_000002" }), wrong({ linkedJourneyId: "journey_2" }),
      wrong({ pageKey: "hotel_details" }), wrong({ environment: "production" }), visitRow({ userId: "another_acct" }),
    ],
  });
  const result = await instance.read(searchId, urlParams());
  assert.equal(result.status, "ok");
  if (result.status !== "ok") return;
  assert.deepEqual(result.data.events.map(event => [event.stage, event.id]), [["PAGE_VIEW", "p-visit_000001"]]);
  assert.match(JSON.stringify(instance.inspected().pageQuery), /guest_00001.*linkedSearchHistoryId.*search_123456.*linkedJourneyId.*journey_1/);
  const ambiguous = reader({ links: [{ journeyId: "journey_1" }, { journeyId: "journey_2" }], visits: [visitRow()] });
  assert.equal((await ambiguous.read(searchId, urlParams())).status, "ok");
  assert.equal(ambiguous.inspected().pageQuery, null);
});

test("an exclusively linked account can record a visit after its guest search", async () => {
  const accountId = "account_00001";
  const visitor = { consentStatus: "GRANTED", trackingDisabledAt: null, currentUserId: accountId };
  const visits = [visitRow(), visitRow({ id: "visit_000002", userId: accountId }), visitRow({ id: "visit_000003", userId: "other_user" })];
  const links = [{ journeyId: "journey_1" }];
  for (const original of [null, accountId]) {
    const instance = reader({ search: searchRow({ userId: original, visitor }), links, visits });
    const result = await instance.read(searchId, urlParams());
    assert.equal(result.status, "ok");
    if (result.status !== "ok") continue;
    assert.deepEqual(result.data.events.map(event => event.id),
      original === null ? ["p-visit_000001", "p-visit_000002"] : ["p-visit_000002"]);
  }
});

test("chronological pagination remains scoped across same-time event sources", async () => {
  const events = Array.from({ length: 25 }, (_, index) => eventRow({ id: "event_" + String(index).padStart(6, "0") }));
  const instance = reader({ events, links: [{ journeyId: "journey_1" }], visits: [visitRow()], handoffs: [handoffRow()] });
  const first = await instance.read(searchId, urlParams());
  assert.equal(first.status, "ok");
  if (first.status !== "ok") return;
  assert.equal(first.data.events.length, 25);
  assert.ok(first.data.nextCursor);
  const second = await instance.read(searchId, urlParams(first.data.nextCursor));
  assert.equal(second.status, "ok");
  assert.equal((await instance.read("search_other_0001", urlParams(first.data.nextCursor))).status, "invalid");
  assert.equal((await instance.read(searchId, new URLSearchParams({ environment: "production", cursor: first.data.nextCursor }))).status, "invalid");
  assert.match(JSON.stringify(instance.inspected().eventQueries[2]), /"gt":"event_000024"/);
  assert.match(JSON.stringify(instance.inspected().pageQuery), /"gte":"2026-11-16T12:34:00\.000Z"/);
  assert.match(instance.inspected().handoffQuery?.sql ?? "", /"createdAt" >=/);
});

test("unavailable and absent sources preserve distinct response semantics", async () => {
  assert.equal((await reader({ fail: true }).read(searchId, urlParams())).status, "unavailable");
  assert.equal((await reader({ search: null }).read(searchId, urlParams())).status, "not_found");
});

test("package handoffs follow recorded child relationships and retain the component label", async () => {
  const instance = reader({
    search: searchRow({ type: "PACKAGE", visitorId: null, visitor: null, userId: null }),
    handoffs: [handoffRow({ packageStage: "hotel" })],
  });
  const result = await instance.read(searchId, urlParams());
  assert.equal(result.status, "ok");
  if (result.status !== "ok") return;
  assert.equal(result.data.events[0]?.stage, "PROVIDER_HANDOFF_STARTED");
  assert.equal(result.data.events[0]?.detail, "Hotel");
  const query = instance.inspected().handoffQuery;
  assert.match(query?.sql ?? "", /child\."id" = correlation\."searchHistoryId"/);
  assert.match(query?.sql ?? "", /parentSearchHistoryId/);
  assert.match(query?.sql ?? "", /parentRequestId/);
  assert.ok(query?.values.includes(searchId));
  assert.ok(query?.values.includes(requestId));
});
