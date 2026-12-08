import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { createSearchJourneyService, type SearchJourneyDatabase, type SearchHistoryInput } from "./searchJourneyService";
import { getPublicEnvironment } from "../lib/stagingSafety";
import { createStoredNetworkLocationObservation, networkLocationForStorage, readNetworkLocationObservation, type NetworkLocationIngress } from "../lib/networkLocationObservation";
import type { resolveNetworkLocation } from "../lib/networkLocationResolution";
import { recordedPackageStageIp, recordedPackageStageLocation, recordedSearchLocation, recordedSearchNetwork } from "../lib/searchNetworkObservation";
import type { ActivityDiagnostic } from "../shared/activityDiagnostics";

import {
  getJourneyActivityCutoff,
  journeyEventKey,
} from "../lib/search-journey";

test("journey event keys are namespaced for idempotency", () => {
  assert.equal(journeyEventKey("search", "request-1"), "search:request-1");
  assert.equal(journeyEventKey("client", "request-1"), "client:request-1");
  assert.notEqual(journeyEventKey("search", "request-1"), journeyEventKey("client", "request-1"));
});

test("journey activity expires after thirty minutes of inactivity", () => {
  const now = new Date("2026-10-22T10:00:00.000Z");
  assert.equal(getJourneyActivityCutoff(now).toISOString(), "2026-10-22T09:30:00.000Z");
});

type Visitor = { id: string; consentStatus: string; trackingDisabledAt: Date | null; currentUserId: string | null; identityLinks: Array<{ userId: string }> };
type History = { id: string; visitorId: string | null; userId: string | null; requestId: string; type: "FLIGHT" | "HOTEL" | "CAR" | "PACKAGE"; resultCount: number; latencyMs: number; status: "SUCCESS" | "PARTIAL" | "FAILED"; query: unknown; countAsSearch?: boolean };
type Journey = { id: string; visitorId: string; startedAt: Date; lastActivityAt: Date };
type Event = { journeyId: string; eventKey: string; type: string; searchHistoryId: string | null; redirectLogId: string | null; provider: string | null; metadata?: unknown };

function fixture(locationLookup?: typeof resolveNetworkLocation, diagnose?: ActivityDiagnostic) {
  const visitors: Visitor[] = [];
  const histories: History[] = [];
  const journeys: Journey[] = [];
  const events: Event[] = [];
  const pendingChecks: Array<{ visitorLocked: boolean; searchCompleted: boolean }> = [];
  const priceAlertPendingChecks: Array<{ visitorLocked: boolean; searchCompleted: boolean }> = [];
  const tails = new Map<string, Promise<void>>();
  let currentTime = new Date("2026-10-22T10:00:00Z");
  let onLock = () => {};
  async function acquire(key: string) {
    const previous = tails.get(key) ?? Promise.resolve();
    let release!: () => void;
    const tail = new Promise<void>(resolve => { release = resolve; });
    tails.set(key, previous.then(() => tail));
    await previous;
    return release;
  }
  function transaction(releases: Array<() => void>) {
    const lockedVisitors = new Set<string>();
    return {
      async $queryRaw(query: TemplateStringsArray, visitorId: string) {
        if (query.join("?").includes('FROM "User"')) {
          assert.match(query.join("?"), /FOR NO KEY UPDATE/);
          return [{ id: visitorId, email: "test@example.test", role: "USER", status: "ACTIVE", emailVerified: new Date() }];
        }
        assert.match(query.join("?"), /FOR UPDATE/);
        releases.push(await acquire(`visitor:${visitorId}`));
        lockedVisitors.add(visitorId);
        onLock();
        return [{ id: visitorId }];
      },
      async $executeRaw(query: TemplateStringsArray, requestId: string) {
        assert.match(query.join("?"), /search-history-request/);
        releases.push(await acquire(`request:${requestId}`));
        return 1;
      },
      visitor: {
        async findUnique({ where }: { where: { id: string } }) {
          assert.ok(lockedVisitors.has(where.id), "consent must be rechecked after obtaining the write lock");
          return structuredClone(visitors.find(row => row.id === where.id) ?? null);
        },
      },
      searchHistory: {
        async findUnique({ where }: { where: { id?: string; requestId?: string } }) {
          return structuredClone(histories.find(row => where.id ? row.id === where.id : row.requestId === where.requestId) ?? null);
        },
        async create({ data }: { data: Omit<History, "id"> }) {
          assert.ok(!histories.some(row => row.requestId && row.requestId === data.requestId), "request IDs stay unique");
          const row = { ...data, id: `history-${histories.length + 1}`, countAsSearch: data.countAsSearch ?? true };
          histories.push(row);
          return structuredClone(row);
        },
        async update({ where, data }: { where: { id: string }; data: Partial<History> }) {
          const row = histories.find(item => item.id === where.id)!;
          Object.assign(row, data);
          return structuredClone(row);
        },
      },
      redirectLog: { async findUnique() { return null; } },
      savedActivityPending: {
        async findFirst({ where }: { where: { visitorId: string; requestId: string } }) {
          const history = histories.find(row => row.requestId === where.requestId);
          pendingChecks.push({ visitorLocked: lockedVisitors.has(where.visitorId),
            searchCompleted: events.some(row => row.eventKey === `search:${history?.id}`) });
          return null;
        },
      },
      priceAlertActivityPending: {
        async findFirst({ where }: { where: { visitorId: string; requestId: string } }) {
          const history = histories.find(row => row.requestId === where.requestId);
          priceAlertPendingChecks.push({ visitorLocked: lockedVisitors.has(where.visitorId),
            searchCompleted: events.some(row => row.eventKey === `search:${history?.id}`) });
          return null;
        },
      },
      searchJourney: {
        async findFirst({ where }: { where: { visitorId: string; lastActivityAt: { gte: Date } } }) {
          return journeys.filter(row => row.visitorId === where.visitorId && row.lastActivityAt >= where.lastActivityAt.gte)
            .sort((a, b) => b.lastActivityAt.getTime() - a.lastActivityAt.getTime())[0] ?? null;
        },
        async create({ data }: { data: Omit<Journey, "id"> }) {
          assert.ok(lockedVisitors.has(data.visitorId));
          const row = { ...data, id: `journey-${journeys.length + 1}` };
          journeys.push(row);
          return { id: row.id };
        },
        async update({ where, data }: { where: { id: string }; data: { lastActivityAt: Date } }) {
          const row = journeys.find(item => item.id === where.id)!;
          assert.ok(lockedVisitors.has(row.visitorId));
          row.lastActivityAt = data.lastActivityAt;
          return { id: row.id };
        },
      },
      journeyEvent: {
        async findUnique({ where }: { where: { eventKey: string } }) {
          const event = events.find(row => row.eventKey === where.eventKey);
          return event ? { ...event, journey: { visitorId: journeys.find(row => row.id === event.journeyId)!.visitorId } } : null;
        },
        async create({ data }: { data: Event }) {
          assert.ok(!events.some(row => row.eventKey === data.eventKey), "an event key is persisted once");
          const row = { ...data, searchHistoryId: data.searchHistoryId ?? null, redirectLogId: data.redirectLogId ?? null, provider: data.provider ?? null };
          events.push(row);
          return row;
        },
      },
    };
  }
  const db = {
    async $transaction<T>(callback: (tx: ReturnType<typeof transaction>) => Promise<T>) {
      const releases: Array<() => void> = [];
      try { return await callback(transaction(releases)); }
      finally { releases.reverse().forEach(release => release()); }
    },
  };
  function visitor(id = `visitor-${visitors.length + 1}`, userId: string | null = null) {
    const row: Visitor = { id, consentStatus: "GRANTED", trackingDisabledAt: null, currentUserId: userId, identityLinks: userId ? [{ userId }] : [] };
    visitors.push(row);
    return row;
  }
  function search(visitorId: string | null, requestId: string = randomUUID(), userId: string | null = null) {
    const row: History = { id: `history-${histories.length + 1}`, visitorId, userId, requestId, type: "FLIGHT", resultCount: 5, latencyMs: 1, status: "SUCCESS", query: { environment: getPublicEnvironment() } };
    histories.push(row);
    return row;
  }
  return { service: createSearchJourneyService(() => db as unknown as SearchJourneyDatabase, () => currentTime, locationLookup, diagnose),
    visitor, search, visitors, histories, journeys, events, pendingChecks, priceAlertPendingChecks,
    setTime: (value: Date) => { currentTime = value; }, onLock: (value: () => void) => { onLock = value; } };
}
function client(visitorId: string, requestId: string) {
  return { visitorId, userId: null, eventId: randomUUID(), requestId, type: "RESULTS_VIEWED" as const };
}

test("registered search completion checks for pending saves without locking an empty queue", async () => {
  const f = fixture();
  const visitor = f.visitor("visitor-a", "account-a");
  const history = await f.service.recordSearchHistory({ visitorId: visitor.id, userId: "account-a", requestId: randomUUID(),
    type: "HOTEL", query: {}, resultCount: 1, latencyMs: 1, status: "SUCCESS" });
  assert.ok(history);
  assert.deepEqual(f.pendingChecks, [{ visitorLocked: false, searchCompleted: true }]);
  assert.deepEqual(f.priceAlertPendingChecks, [{ visitorLocked: false, searchCompleted: true }]);
});

test("journey persistence distinguishes pending history, rejected ownership, commit and replay", async () => {
  const outcomes: string[][] = [];
  const f = fixture(undefined, (outcome, reason) => outcomes.push([outcome, reason]));
  const visitor = f.visitor();
  const event = client(visitor.id, randomUUID());
  assert.deepEqual(await f.service.recordClientJourneyEvent(event), { accepted: false, retryable: true });
  f.search(visitor.id, event.requestId);
  assert.deepEqual(await f.service.recordClientJourneyEvent({ ...event, visitorId: f.visitor().id }), { accepted: false });
  assert.deepEqual(await f.service.recordClientJourneyEvent(event), { accepted: true });
  assert.deepEqual(await f.service.recordClientJourneyEvent(event), { accepted: true });
  assert.equal(f.events.length, 1);
  assert.deepEqual(outcomes, [
    ["unavailable", "history_pending"], ["rejected", "ownership_mismatch"],
    ["persisted", "accepted"], ["persisted", "replay"],
  ]);
});

test("a valid visitor may retry deferred history, but no event is persisted before ownership exists", async () => {
  const f = fixture();
  const visitor = f.visitor();
  const event = client(visitor.id, randomUUID());
  assert.deepEqual(await f.service.recordClientJourneyEvent(event), { accepted: false, retryable: true });
  assert.equal(f.events.length, 0);
  f.search(visitor.id, event.requestId);
  assert.deepEqual(await f.service.recordClientJourneyEvent(event), { accepted: true });
  assert.equal(f.events.length, 1);
});

test("stale resolved identities are rejected if withdrawal commits before the event write", async () => {
  const f = fixture();
  const visitor = f.visitor();
  const search = f.search(visitor.id);
  f.onLock(() => { visitor.consentStatus = "WITHDRAWN"; visitor.trackingDisabledAt = new Date(); });
  assert.deepEqual(await f.service.recordClientJourneyEvent(client(visitor.id, search.requestId)), { accepted: false });
  assert.equal(await f.service.recordJourneyEvent({ visitorId: visitor.id, type: "SEARCH_COMPLETED", eventKey: `search:${search.id}`, searchHistoryId: search.id }), null);
  assert.equal(f.events.length, 0);
  assert.equal(f.journeys.length, 0);
});

test("linked visitors require their validated account and reject mixed historical ownership", async () => {
  const f = fixture();
  const visitor = f.visitor("linked", "account-a");
  const search = f.search(visitor.id, randomUUID(), "account-a");
  const event = client(visitor.id, search.requestId);
  for (const userId of [null, "account-b"]) assert.deepEqual(await f.service.recordClientJourneyEvent({ ...event, userId }), { accepted: false });
  assert.deepEqual(await f.service.recordClientJourneyEvent({ ...event, userId: "account-a" }), { accepted: true });
  visitor.identityLinks.push({ userId: "account-b" });
  assert.deepEqual(await f.service.recordClientJourneyEvent({ ...event, eventId: randomUUID(), userId: "account-a" }), { accepted: false });
  assert.equal(f.events.length, 1);
});

test("all client journey stages require exact environment and an exclusive registered claim", async () => {
  const f = fixture();
  const visitor = f.visitor();
  const search = f.search(visitor.id);
  const event = client(visitor.id, search.requestId);
  const environment = getPublicEnvironment();
  for (const query of [{}, { environment: environment === "staging" ? "production" : "staging" }]) {
    search.query = query;
    assert.deepEqual(await f.service.recordClientJourneyEvent(event), { accepted: false });
  }
  search.query = { environment };
  assert.deepEqual(await f.service.recordClientJourneyEvent({ ...event, userId: "account-a" }), { accepted: false });
  assert.deepEqual(await f.service.recordClientJourneyEvent(event), { accepted: true });
  assert.equal((f.events[0].metadata as { originalIdentity?: string }).originalIdentity, "guest");
  visitor.currentUserId = "account-a";
  visitor.identityLinks = [{ userId: "account-a" }];
  assert.deepEqual(await f.service.recordClientJourneyEvent({ ...event, userId: "account-a" }), { accepted: false });
  assert.deepEqual(await f.service.recordClientJourneyEvent({ ...event, eventId: randomUUID(), userId: "account-a" }), { accepted: true });
  assert.equal((f.events[1].metadata as { originalIdentity?: string }).originalIdentity, "registered");
  assert.equal(search.userId, null);
});

test("wrong-visitor, unowned, and other-account searches are permanent rejections", async () => {
  const f = fixture();
  const visitor = f.visitor();
  const other = f.visitor();
  for (const search of [f.search(other.id), f.search(null), f.search(visitor.id, randomUUID(), "different-account")]) {
    assert.deepEqual(await f.service.recordClientJourneyEvent(client(visitor.id, search.requestId)), { accepted: false });
  }
  assert.equal(f.events.length, 0);
});

test("filter actions keep approved selections and omit unverified facet text", async () => {
  const f = fixture();
  const visitor = f.visitor();
  const flight = f.search(visitor.id);
  const hotel = f.search(visitor.id);
  hotel.type = "HOTEL";
  for (const [search, sourcePage, approved, unverified] of [
    [flight, "/flight-results", [{ group: "stops", option: "twoPlus" }, { group: "toAirports", option: "JFK" }], { group: "airlines", option: "Unverified personal text" }],
    [hotel, "/hotel-results", [{ group: "facilities", option: "wifi" }, { group: "stars", option: "5" }], { group: "roomTypes", option: "provider-room:unverified label" }],
  ] as const) {
    for (const filterSelections of [[...approved], [...approved, unverified]]) {
      const response = await f.service.recordClientJourneyEvent({
        ...client(visitor.id, search.requestId), type: "SEARCH_FILTER_APPLIED", sourcePage,
        filterGroup: "all", filterSelections,
      });
      assert.deepEqual(response, { accepted: true });
    }
  }
  const metadata = f.events.map(row => row.metadata as Record<string, unknown>);
  assert.deepEqual(metadata.map(row => row.filterSelections), [
    [{ group: "stops", option: "twoPlus" }, { group: "toAirports", option: "JFK" }], undefined,
    [{ group: "facilities", option: "wifi" }, { group: "stars", option: "5" }], undefined,
  ]);
  assert.ok(metadata.every(row => row.filterGroup === "all"));
  assert.doesNotMatch(JSON.stringify(metadata), /unverified/i);
});

test("flight details, fare and provider selections remain distinct exact-search canonical stages", async () => {
  const f = fixture();
  const visitor = f.visitor();
  const search = f.search(visitor.id);
  for (const [type, offerId, provider] of [
    ["FLIGHT_DETAILS_VIEWED", "flight.01", "KAYAK sandbox"],
    ["OFFER_SELECTED", "fare.01", "Duffel"],
    ["PROVIDER_DEAL_SELECTED", "deal.01", "Trip.com"],
  ] as const) {
    const accepted = await f.service.recordClientJourneyEvent({
      ...client(visitor.id, search.requestId), eventId: randomUUID(),
      type, offerId, provider,
      sourcePage: type === "FLIGHT_DETAILS_VIEWED" ? "/flight-results" : "/flight-details",
    });
    assert.deepEqual(accepted, { accepted: true });
  }
  assert.deepEqual(f.events.map(row => row.type),
    ["FLIGHT_DETAILS_VIEWED", "OFFER_SELECTED", "PROVIDER_DEAL_SELECTED"]);
  assert.deepEqual(f.events.map(row => (row.metadata as {resultId?:string})?.resultId),
    ["flight.01", "fare.01", "deal.01"]);
  assert.equal(new Set(f.events.map(row => row.eventKey)).size, 3);
  assert.ok(f.events.every(row => row.searchHistoryId === search.id));
});

test("flight-only stages never attach to hotel searches even with matching consent", async () => {
  const f = fixture();
  const visitor = f.visitor();
  const search = f.search(visitor.id);
  search.type = "HOTEL";
  for (const type of ["FLIGHT_DETAILS_VIEWED", "PROVIDER_DEAL_SELECTED"] as const) {
    const response = await f.service.recordClientJourneyEvent({
      ...client(visitor.id, search.requestId), eventId: randomUUID(), type,
      offerId: "offer_01", sourcePage: "/flight-details",
    });
    assert.deepEqual(response, { accepted: false });
  }
  assert.equal(f.events.length, 0);
});

test("committed Flight openings retain results card evidence and distinct occurrences across retries", async () => {
  const f = fixture();
  const visitor = f.visitor();
  const search = f.search(visitor.id);
  const observedResult = { label: "Flight quote", provider: "Duffel", amount: 216, currency: "USD", priceBasis: "total" } as const;
  const opening = { ...client(visitor.id, search.requestId), type: "FLIGHT_DETAILS_VIEWED", offerId: "flight.01",
    flightDetailsRouteOpened: true, sourcePage: "/flight-results" } as const;
  const withQuote = { ...opening, observedResult };
  const reopened = { ...opening, eventId: randomUUID() };
  for (const occurrence of [withQuote, withQuote, reopened]) {
    assert.deepEqual(await f.service.recordClientJourneyEvent(occurrence), { accepted: true });
  }
  assert.equal(f.events.length, 2);
  assert.ok(f.events.every(row => row.searchHistoryId === search.id && row.type === opening.type));
  assert.deepEqual(f.events.map(row => {
    const metadata = row.metadata as Record<string, unknown>;
    return [metadata.flightDetailsRouteOpened, metadata.observedResult, metadata.observedSource];
  }), [[true, observedResult, "customer_display"], [true, undefined, undefined]]);

  const parent = f.search(visitor.id);
  parent.type = "PACKAGE";
  assert.deepEqual(await f.service.recordClientJourneyEvent({ ...opening, eventId: randomUUID(), requestId: parent.requestId }), { accepted: false });
  assert.equal(f.events.length, 2);
});

test("simultaneous first events and retry duplicates create one journey and preserve distinct events", async () => {
  const f = fixture();
  const visitor = f.visitor();
  const search = f.search(visitor.id);
  const events = Array.from({ length: 8 }, () => client(visitor.id, search.requestId));
  const receipts = await Promise.all([...events, ...events].map(event => f.service.recordClientJourneyEvent(event)));
  assert.ok(receipts.every(receipt => receipt.accepted));
  assert.equal(f.journeys.length, 1);
  assert.equal(f.events.length, 8);
});

test("client UUIDs are scoped to visitors and cannot touch another visitor's journey", async () => {
  const f = fixture();
  const first = f.visitor();
  const second = f.visitor();
  const firstSearch = f.search(first.id);
  const secondSearch = f.search(second.id);
  const event = client(first.id, firstSearch.requestId);
  assert.deepEqual(await f.service.recordClientJourneyEvent(event), { accepted: true });
  const firstActivity = f.journeys[0].lastActivityAt;
  f.setTime(new Date(firstActivity.getTime() + 1000));
  assert.deepEqual(await f.service.recordClientJourneyEvent({ ...event, visitorId: second.id, requestId: secondSearch.requestId }), { accepted: true });
  assert.equal(f.journeys.length, 2);
  assert.equal(f.events.length, 2);
  assert.notEqual(f.events[0].journeyId, f.events[1].journeyId);
  assert.equal(f.journeys[0].lastActivityAt, firstActivity);
});

test("retries do not extend sessions and a reused UUID cannot claim a different search", async () => {
  const f = fixture();
  const visitor = f.visitor();
  const search = f.search(visitor.id);
  const event = client(visitor.id, search.requestId);
  assert.deepEqual(await f.service.recordClientJourneyEvent(event), { accepted: true });
  const activity = f.journeys[0].lastActivityAt;
  f.setTime(new Date(activity.getTime() + 31 * 60_000));
  assert.deepEqual(await f.service.recordClientJourneyEvent(event), { accepted: true });
  assert.equal(f.journeys[0].lastActivityAt, activity);
  assert.deepEqual(await f.service.recordClientJourneyEvent({ ...event, requestId: f.search(visitor.id).requestId }), { accepted: false });
  assert.deepEqual(await f.service.recordClientJourneyEvent({ ...event, eventId: randomUUID(), type: "OFFER_SELECTED" }), { accepted: true });
  assert.equal(f.journeys.length, 2);
});

const firstObservedAt = "2026-10-22T10:00:00.000Z";
function networkEvidence(publicIp: string, observedAt: string, ingress: NetworkLocationIngress) {
  const observation = createStoredNetworkLocationObservation({ publicIp, observedAt, ingress, countryCode: null, resolvedAt: null, source: null })!;
  return { publicIp, observedAt, ingress, observation };
}

function countryResolution(evidence: ReturnType<typeof networkEvidence>, countryCode: string) {
  return createStoredNetworkLocationObservation({ ...evidence.observation, countryCode,
    resolvedAt: new Date(Date.parse(evidence.observedAt) + 100).toISOString(), source: "ipinfo-lite",
  })!;
}

const firstNetworkEvidence = networkEvidence("8.8.4.4", firstObservedAt, "authenticated-edge");
const firstCountry = countryResolution(firstNetworkEvidence, "NG");
const firstLocation = networkLocationForStorage(firstCountry, false);
const renderEvidence = networkEvidence("8.8.4.4", firstObservedAt, "verified-render");

test("Render-only Flight, Hotel and Car observations retain addresses only for authorized owners and use the original event time", async t => {
  const original = process.env.ADMIN_NETWORK_IP_RECORDING_ENABLED;
  process.env.ADMIN_NETWORK_IP_RECORDING_ENABLED = "true";
  t.after(() => { if (original === undefined) delete process.env.ADMIN_NETWORK_IP_RECORDING_ENABLED; else process.env.ADMIN_NETWORK_IP_RECORDING_ENABLED = original; });
  for (const example of [
    { type: "FLIGHT", status: "SUCCESS", resultCount: 5, applicationSource: "WEB", userId: "account-desktop", retain: true },
    { type: "HOTEL", status: "SUCCESS", resultCount: 0, applicationSource: "IOS", userId: null, retain: true },
    { type: "CAR", status: "FAILED", resultCount: 0, applicationSource: "ANDROID", userId: null, retain: false },
  ] as const) {
    const { retain, ...search } = example;
    const resolved = countryResolution(renderEvidence, "NG");
    let calls = 0;
    let complete!: () => Promise<void>;
    const f = fixture(async evidence => { calls++; assert.equal(evidence, renderEvidence); return resolved; });
    const visitorId = example.type === "HOTEL" ? f.visitor("consented-ios", search.userId).id : null;
    const input: SearchHistoryInput = {
      ...search, visitorId, requestId: randomUUID(), query: { destination: "Travel destination" },
      latencyMs: 31, searchNetworkEvidence: renderEvidence,
    };
    assert.ok(await f.service.recordSearchHistory(input, work => { complete = work; }));
    assert.equal(calls, 0);
    const expectedIp = retain ? renderEvidence.publicIp : null;
    assert.deepEqual(recordedSearchNetwork(f.histories[0].query), { ipAddress: expectedIp, countryCode: null });
    assert.equal(recordedSearchLocation(f.histories[0].query)?.observedAt ?? null, retain ? firstObservedAt : null);
    await complete();
    const [history] = f.histories;
    assert.equal(calls, 1);
    assert.equal(history.status, search.status);
    assert.equal(history.resultCount, search.resultCount);
    assert.deepEqual(recordedSearchLocation(history.query), readNetworkLocationObservation(networkLocationForStorage(resolved, retain)));
    assert.deepEqual(recordedSearchNetwork(history.query), { ipAddress: expectedIp, countryCode: "NG" });
    assert.equal(f.events.length, visitorId ? 1 : 0);
    assert.doesNotMatch(JSON.stringify(history.query), /pendingNetworkObservationAt/);
    if (!retain) assert.doesNotMatch(JSON.stringify(history.query), /8\.8\.4\.4/);
    await f.service.recordSearchHistory(input);
    assert.equal(calls, 1, "duplicates cannot perform a second or retrospective lookup");
  }
});

test("Render enrichment cannot replace event identity, and Render-only bot searches do not trigger a lookup", async () => {
  let calls = 0;
  const resolved = countryResolution(renderEvidence, "NG");
  const f = fixture(async () => { calls++; return resolved; });
  const base = { requestId: randomUUID(), type: "FLIGHT" as const, query: {}, latencyMs: 1,
    status: "SUCCESS" as const, resultCount: 1, searchNetworkEvidence: renderEvidence };
  let finish!: () => Promise<void>;
  assert.ok(await f.service.recordSearchHistory({ ...base, userId: "original-user", applicationSource: "WEB" }, work => { finish = work; }));
  f.histories[0].userId = "different-user";
  await finish();
  assert.equal(calls, 1);
  assert.equal(recordedSearchLocation(f.histories[0].query), null);

  assert.ok(await f.service.recordSearchHistory({ ...base, requestId: randomUUID(), applicationSource: "WEB",
    searchNetworkEvidence: { ...renderEvidence },
  }, work => { finish = work; }));
  (f.histories[1].query as Record<string, unknown>).pendingNetworkObservationAt = "2026-10-22T10:00:01.000Z";
  await finish();
  assert.equal(calls, 2);
  assert.equal(recordedSearchLocation(f.histories[1].query), null);

  assert.ok(await f.service.recordSearchHistory({ ...base, requestId: randomUUID(), applicationSource: "BOT",
    searchNetworkEvidence: { ...renderEvidence },
  }));
  assert.equal(calls, 2);
  assert.equal(recordedSearchLocation(f.histories[2].query), null);
  assert.doesNotMatch(JSON.stringify(f.histories[2].query), /pendingNetworkObservationAt|8\.8\.4\.4/);

  assert.ok(await f.service.recordSearchHistory({ ...base, requestId: randomUUID(), applicationSource: "BOT",
    searchNetworkEvidence: { ...firstNetworkEvidence, signedEdgeCountry: "NG" },
  }));
  assert.equal(calls, 2);
  assert.deepEqual(recordedSearchNetwork(f.histories[3].query), { ipAddress: firstNetworkEvidence.publicIp, countryCode: "NG" });
  assert.equal(recordedSearchLocation(f.histories[3].query)?.source, "edge");
});

test("the exact search and journey commit before country resolution without changing established edge IP retention", async () => {
  let calls = 0;
  let whoCanResolve!: () => Promise<void>;
  const f: ReturnType<typeof fixture> = fixture(async evidence => {
    calls++;
    assert.equal(evidence, firstNetworkEvidence);
    assert.equal(f.histories.length, 1);
    assert.equal(f.events.length, 1);
    assert.equal(recordedSearchLocation(f.histories[0].query), null);
    return firstCountry;
  });
  const visitor = f.visitor();
  const history: SearchHistoryInput = {
    visitorId: visitor.id, requestId: randomUUID(), type: "FLIGHT", query: { destination: "ACC" },
    resultCount: 125, latencyMs: 2200, status: "SUCCESS", searchNetworkEvidence: firstNetworkEvidence,
  };
  assert.ok(await f.service.recordSearchHistory(history, complete => { whoCanResolve = complete; }));
  assert.equal(calls, 0, "no provider lookup during a foreground search write");
  assert.deepEqual(recordedSearchNetwork(f.histories[0].query), { ipAddress: "8.8.4.4", countryCode: null });
  await whoCanResolve();
  assert.equal(calls, 1);
  assert.deepEqual(recordedSearchLocation(f.histories[0].query), firstLocation);
  assert.equal((f.histories[0].query as {destination:string}).destination, "ACC");
  assert.equal(f.events.filter(event => event.type === "SEARCH_COMPLETED").length, 1);
  await f.service.recordSearchHistory(history);
  assert.equal(calls, 1, "a duplicate write cannot look up or replace a recorded location");
});

test("a legacy record is never enriched based on its saved IP or a retry's current observation", async () => {
  let calls = 0;
  const f = fixture(async () => { calls++; return firstCountry; });
  const query = { searchNetwork: { ipAddress: "8.8.4.4", countryCode: "NG" }, destination: "ACC" };
  const history: SearchHistoryInput = { requestId: randomUUID(), type: "FLIGHT", query, resultCount: 1, latencyMs: 1, status: "SUCCESS" };
  assert.ok(await f.service.recordSearchHistory(history));
  assert.ok(await f.service.recordSearchHistory({ ...history, searchNetworkEvidence: firstNetworkEvidence }));
  assert.equal(calls, 0);
  assert.deepEqual(recordedSearchNetwork(f.histories[0].query), query.searchNetwork);
  assert.equal(recordedSearchLocation(f.histories[0].query), null);
});

test("a provider failure preserves the exact owned IPv6 search observation without country", async t => {
  const original = process.env.ADMIN_NETWORK_IP_RECORDING_ENABLED;
  process.env.ADMIN_NETWORK_IP_RECORDING_ENABLED = "true";
  t.after(() => { if (original === undefined) delete process.env.ADMIN_NETWORK_IP_RECORDING_ENABLED; else process.env.ADMIN_NETWORK_IP_RECORDING_ENABLED = original; });
  const ipOnly = networkEvidence("2001:4860:4860::8844", firstObservedAt, "verified-render");
  const f = fixture(async () => { throw new Error("provider down"); });
  assert.ok(await f.service.recordSearchHistory({
    requestId: randomUUID(), type: "CAR", userId: "an-account", query: {}, searchNetworkEvidence: ipOnly,
    resultCount: 0, latencyMs: 1, status: "FAILED",
  }));
  assert.deepEqual(recordedSearchLocation(f.histories[0].query), readNetworkLocationObservation(ipOnly.observation));
  assert.deepEqual(recordedSearchNetwork(f.histories[0].query), { ipAddress: ipOnly.publicIp, countryCode: null });
  assert.equal(f.histories[0].status, "FAILED");
});

test("a late Android initial batch supplies its own geography without replacing terminal inventory", async () => {
  const f = fixture(async () => firstCountry);
  const visitor = f.visitor();
  const requestId = randomUUID();
  const startedAt = Date.parse(firstObservedAt);
  const laterAt = new Date(startedAt + 1_000).toISOString();
  const laterEvidence = networkEvidence("2001:4860:4860::8844", laterAt, "verified-render");
  const history: SearchHistoryInput = { visitorId: visitor.id, requestId, type: "HOTEL", query: {}, progressive: true,
    status: "SUCCESS", resultCount: 9, latencyMs: 20,
  };
  assert.ok(await f.service.recordSearchHistory({
    ...history, completed: true, progressiveContinuationStartedAt: startedAt,
    searchNetworkEvidence: laterEvidence,
  }));
  assert.equal(recordedSearchLocation(f.histories[0].query), null);
  assert.equal(recordedSearchNetwork(f.histories[0].query).ipAddress, null);
  assert.ok(await f.service.recordSearchHistory({
    ...history, completed: false, resultCount: 2, latencyMs: 10, searchNetworkEvidence: firstNetworkEvidence,
  }));
  assert.deepEqual(recordedSearchLocation(f.histories[0].query), firstLocation);
  assert.equal(f.histories[0].resultCount, 9);
  assert.equal(f.histories[0].status, "SUCCESS");
  assert.equal(f.events.filter(event => event.type === "SEARCH_COMPLETED").length, 1);
});

test("owned guided Package stages retain their exact IP and retries cannot replace the parent capture", async t => {
  const original = process.env.ADMIN_NETWORK_IP_RECORDING_ENABLED;
  process.env.ADMIN_NETWORK_IP_RECORDING_ENABLED = "true";
  t.after(() => { if (original === undefined) delete process.env.ADMIN_NETWORK_IP_RECORDING_ENABLED; else process.env.ADMIN_NETWORK_IP_RECORDING_ENABLED = original; });
  const requestId = randomUUID();
  const startedAt = Date.parse(firstObservedAt);
  const laterAt = new Date(startedAt + 1_000).toISOString();
  const laterEvidence = networkEvidence("2001:4860:4860::8844", laterAt, "verified-render");
  const laterCountry = countryResolution(laterEvidence, "US");
  const f = fixture(async evidence => evidence.observedAt === firstObservedAt ? firstCountry : laterCountry);
  const emptyHotel = { outcome: "empty", resultCount: 0, requestId: "hotel-stage", observedAtMs: startedAt + 50 };
  const failedFlight = { outcome: "unavailable", resultCount: 0, requestId: "flight-stage", observedAtMs: startedAt + 1_050 };
  const parts = { hotel: emptyHotel, flight: { outcome: "not_run" } };
  const history: SearchHistoryInput = { requestId, userId: "a-package-owner", applicationSource: "WEB", type: "PACKAGE",
    query: { mode: "hotel-flight", packageScope: "staged", packageComponents: parts },
    status: "PARTIAL", resultCount: 0, latencyMs: 10,
    searchNetworkEvidence: firstNetworkEvidence, packageStageLocation: { product: "hotel", captureId: "hotel-stage" },
  };
  assert.ok(await f.service.recordSearchHistory(history));
  assert.ok(await f.service.recordSearchHistory({ ...history,
    query: { ...history.query, packageComponents: { hotel: { outcome: "not_run" }, flight: failedFlight } },
    searchNetworkEvidence: laterEvidence,
    packageStageLocation: { product: "flight", captureId: "flight-stage" },
  }));
  assert.equal(f.histories.length, 1);
  assert.deepEqual(recordedSearchLocation(f.histories[0].query), readNetworkLocationObservation(firstCountry));
  assert.equal(recordedSearchNetwork(f.histories[0].query).ipAddress, firstNetworkEvidence.publicIp);
  assert.deepEqual(recordedPackageStageLocation(f.histories[0].query, "hotel"), readNetworkLocationObservation(firstCountry));
  assert.equal(recordedPackageStageIp(f.histories[0].query, "hotel"), firstNetworkEvidence.publicIp);
  assert.deepEqual(recordedPackageStageLocation(f.histories[0].query, "flight"), readNetworkLocationObservation(laterCountry));
  assert.equal(recordedPackageStageIp(f.histories[0].query, "flight"), laterEvidence.publicIp);
  assert.ok(await f.service.recordSearchHistory({ ...history,
    query: { ...history.query, packageComponents: { hotel: { ...emptyHotel, observedAtMs: startedAt + 2_000 }, flight: { outcome: "not_run" } } },
    searchNetworkEvidence: undefined, packageStageLocation: { product: "hotel", captureId: "hotel-retry" },
  }));
  assert.equal(recordedPackageStageLocation(f.histories[0].query, "hotel"), null);
  assert.equal(recordedPackageStageIp(f.histories[0].query, "hotel"), null);
  assert.deepEqual(recordedSearchLocation(f.histories[0].query), readNetworkLocationObservation(firstCountry));
});

test("guided Package continuity requires the original owner to retain a new stage IP", async t => {
  const original = process.env.ADMIN_NETWORK_IP_RECORDING_ENABLED;
  process.env.ADMIN_NETWORK_IP_RECORDING_ENABLED = "true";
  t.after(() => { if (original === undefined) delete process.env.ADMIN_NETWORK_IP_RECORDING_ENABLED; else process.env.ADMIN_NETWORK_IP_RECORDING_ENABLED = original; });
  const laterAt = "2026-10-22T10:00:01.000Z";
  const laterEvidence = networkEvidence("2001:4860:4860::8844", laterAt, "verified-render");
  const laterCountry = countryResolution(laterEvidence, "US");

  const cases = [
    { name: "new consent on an unowned Package", userId: null, originalVisitorId: null, nextVisitorId: "new-visitor", retain: false },
    { name: "another consented visitor", userId: null, originalVisitorId: "original-visitor", nextVisitorId: "new-visitor", retain: false },
    { name: "same consented visitor", userId: null, originalVisitorId: "original-visitor", nextVisitorId: "original-visitor", retain: true },
    { name: "same account with a new visitor", userId: "same-account", originalVisitorId: "original-visitor", nextVisitorId: "new-visitor", retain: true },
  ];
  for (const { name, userId, originalVisitorId, nextVisitorId, retain } of cases) await t.test(name, async () => {
    const f = fixture(async evidence => evidence === laterEvidence ? laterCountry : firstCountry);
    for (const id of new Set([originalVisitorId, nextVisitorId])) if (id) f.visitor(id, userId);
    const hotel = { outcome: "empty", requestId: randomUUID(), observedAtMs: Date.parse(firstObservedAt) + 50 };
    const flight = { outcome: "empty", requestId: randomUUID(), observedAtMs: Date.parse(laterAt) + 50 };
    const notRun = { outcome: "not_run" };
    const input: SearchHistoryInput = {
      userId, visitorId: originalVisitorId, requestId: randomUUID(), type: "PACKAGE", applicationSource: "WEB",
      query: { mode: "hotel-flight", packageScope: "staged", operationalSessionId: randomUUID(),
        packageComponents: { hotel, flight: notRun } },
      status: "PARTIAL", resultCount: 0, latencyMs: 10,
      searchNetworkEvidence: firstNetworkEvidence, packageStageLocation: { product: "hotel", captureId: hotel.requestId },
    };
    const parent = await f.service.recordSearchHistory(input);
    assert.ok(parent);
    const originalLocation = recordedSearchLocation(f.histories[0].query);
    const originalStageLocation = recordedPackageStageLocation(f.histories[0].query, "hotel");
    const deferred: Array<() => Promise<void>> = [];
    const continued = await f.service.recordSearchHistory({ ...input, visitorId: nextVisitorId,
      query: { ...input.query, packageComponents: { hotel: notRun, flight } },
      searchNetworkEvidence: laterEvidence, packageStageLocation: { product: "flight", captureId: flight.requestId },
    }, work => { deferred.push(work); });
    assert.equal(continued?.id, parent.id);
    const [complete] = deferred;
    assert.ok(complete);
    const expectedIp = retain ? laterEvidence.publicIp : null;
    assert.equal(recordedPackageStageIp(f.histories[0].query, "flight"), expectedIp);
    await complete();
    assert.equal(f.histories.length, 1);
    assert.equal(f.histories[0].visitorId, originalVisitorId);
    assert.deepEqual(recordedSearchLocation(f.histories[0].query), originalLocation);
    assert.deepEqual(recordedPackageStageLocation(f.histories[0].query, "hotel"), originalStageLocation);
    assert.deepEqual(recordedPackageStageLocation(f.histories[0].query, "flight"),
      readNetworkLocationObservation(networkLocationForStorage(laterCountry, retain)));
    assert.equal(recordedPackageStageIp(f.histories[0].query, "flight"), expectedIp);
  });
});

test("slow Package enrichment cannot overwrite a newer execution of the same stage", async () => {
  const observedAt = "2026-10-22T10:00:02.000Z";
  const laterEvidence = networkEvidence("2001:4860:4860::8844", observedAt, "verified-render");
  const laterCountry = countryResolution(laterEvidence, "US");
  let begin!: () => void;
  const requested = new Promise<void>(resolve => { begin = resolve; });
  let finish!: () => void;
  const completed = new Promise<void>(resolve => { finish = resolve; });
  const f = fixture(async evidence => {
    if (evidence !== firstNetworkEvidence) return laterCountry;
    begin();
    await completed;
    return firstCountry;
  });
  const input: SearchHistoryInput = {
    type: "PACKAGE", applicationSource: "WEB", requestId: randomUUID(), resultCount: 0, latencyMs: 10, status: "PARTIAL",
    query: { mode: "hotel-flight", packageScope: "staged", packageComponents: {
      hotel: { outcome: "empty", requestId: "old-stage", observedAtMs: Date.parse(firstObservedAt) + 50 },
      flight: { outcome: "not_run" },
    } },
    packageStageLocation: { product: "hotel", captureId: "old-stage" }, searchNetworkEvidence: firstNetworkEvidence,
  };
  const first = f.service.recordSearchHistory(input);
  try {
    await requested;
    await f.service.recordSearchHistory({ ...input,
      query: { ...input.query, packageComponents: {
        hotel: { outcome: "empty", requestId: "new-stage", observedAtMs: Date.parse(observedAt) + 50 },
        flight: { outcome: "not_run" },
      } },
      packageStageLocation: { product: "hotel", captureId: "new-stage" },
      searchNetworkEvidence: laterEvidence,
    });
    finish();
    await first;
    assert.deepEqual(recordedPackageStageLocation(f.histories[0].query, "hotel"), networkLocationForStorage(laterCountry, false));
    assert.deepEqual(recordedSearchLocation(f.histories[0].query), firstLocation);
  } finally {
    finish();
  }
});

test("progressive first-batch history accepts early clicks and completes once without regressing later", async () => {
  const f = fixture();
  const visitor = f.visitor();
  const history: SearchHistoryInput = { visitorId: visitor.id, requestId: randomUUID(), type: "HOTEL", query: {},
    resultCount: 3, latencyMs: 10, status: "PARTIAL", progressive: true, completed: false };
  assert.ok(await f.service.recordSearchHistory(history));
  assert.equal(f.events.length, 0, "a first batch is not a completed search");
  assert.deepEqual(await f.service.recordClientJourneyEvent(client(visitor.id, history.requestId!)), { accepted: true });
  const final = { ...history, resultCount: 9, latencyMs: 20, status: "SUCCESS" as const, completed: true };
  await Promise.all([f.service.recordSearchHistory(final), f.service.recordSearchHistory(final)]);
  await f.service.recordSearchHistory(history);
  await f.service.recordSearchHistory({ ...final, resultCount: 0, status: "FAILED" });
  assert.equal(f.histories.length, 1);
  assert.equal(f.histories[0].resultCount, 9);
  assert.equal(f.histories[0].status, "SUCCESS");
  assert.equal(f.events.filter(event => event.type === "SEARCH_COMPLETED").length, 1);
  assert.equal(f.journeys.length, 1);
});

test("a late progressive partial page cannot reopen a completed failed search", async () => {
  const f = fixture();
  const visitor = f.visitor();
  const history: SearchHistoryInput = { visitorId: visitor.id, requestId: randomUUID(), type: "HOTEL", query: {},
    resultCount: 3, latencyMs: 10, status: "PARTIAL", progressive: true, completed: false };
  await f.service.recordSearchHistory(history);
  await f.service.recordSearchHistory({ ...history, completed: true, status: "FAILED", resultCount: 0 });
  await f.service.recordSearchHistory(history);
  assert.equal(f.histories.length, 1);
  assert.equal(f.histories[0].resultCount, 3);
  assert.equal(f.histories[0].status, "FAILED");
  assert.equal(f.events.filter(event => event.type === "SEARCH_COMPLETED").length, 1);
});

test("a duplicate request ID cannot overwrite another owner or associate their search completion", async () => {
  const f = fixture();
  const owner = f.visitor();
  const other = f.visitor();
  const requestId = randomUUID();
  const history: SearchHistoryInput = { requestId, type: "HOTEL", query: {}, resultCount: 3, latencyMs: 10, status: "SUCCESS", progressive: true };
  assert.ok(await f.service.recordSearchHistory({ ...history, visitorId: owner.id }));
  assert.equal(await f.service.recordSearchHistory({ ...history, visitorId: other.id, resultCount: 100 }), null);
  assert.equal(f.histories.length, 1);
  assert.equal(f.histories[0].visitorId, owner.id);
  assert.equal(f.histories[0].resultCount, 3);
  assert.equal(f.events.length, 1);
});

test("withdrawal before history persistence removes visitor attribution but retains a verified account", async () => {
  const f = fixture();
  const visitor = f.visitor("linked", "account-a");
  visitor.consentStatus = "WITHDRAWN";
  visitor.trackingDisabledAt = new Date();
  await f.service.recordSearchHistory({ visitorId: visitor.id, userId: "account-a", requestId: randomUUID(),
    type: "FLIGHT", query: {}, resultCount: 1, latencyMs: 10, status: "SUCCESS" });
  assert.equal(f.histories[0].visitorId, null);
  assert.equal(f.histories[0].userId, "account-a");
  assert.equal(f.journeys.length, 0);
});

test("optional storage failure is retryable only after an eligible visitor was established", async () => {
  const service = createSearchJourneyService(() => null);
  assert.deepEqual(await service.recordClientJourneyEvent(client("visitor", randomUUID())), { accepted: false, retryable: true });
  assert.deepEqual(await service.recordClientJourneyEvent({ ...client("visitor", randomUUID()), visitorId: null }), { accepted: false });
  assert.equal(await service.recordJourneyEvent({ visitorId: "visitor", type: "SEARCH_COMPLETED", eventKey: "search:unavailable" }), null);
});

test("progressive hotel inventory counts advance together without replacing original ownership or network metadata", async () => {
  const f = fixture();
  const requestId = randomUUID();
  const first: SearchHistoryInput = {
    requestId, type: "HOTEL", progressive: true, completed: false, status: "PARTIAL", latencyMs: 10,
    resultCount: 500, query: { destination: "Paris", hotelResultAccounting: { version: 1, offerCount: 500, propertyCount: 120 } },
  };
  assert.ok(await f.service.recordSearchHistory(first));
  const next = { ...first, resultCount: 1100, query: { destination: "Do not replace", hotelResultAccounting: { version: 1, offerCount: 1100, propertyCount: 290 } } };
  assert.ok(await f.service.recordSearchHistory(next));
  assert.ok(await f.service.recordSearchHistory(first));
  const data = f.histories[0];
  assert.equal(data.resultCount, 1100);
  assert.deepEqual((data.query as Record<string, unknown>).hotelResultAccounting, next.query.hotelResultAccounting);
  assert.equal((data.query as Record<string, unknown>).destination, "Paris");
  assert.ok(await f.service.recordSearchHistory({ ...next, resultCount: 1653, query: { hotelResultAccounting: { version: 1, offerCount: 1653, propertyCount: 422 } }, completed: true, status: "SUCCESS" }));
  assert.ok(await f.service.recordSearchHistory(first));
  assert.equal(f.histories.length, 1);
  assert.equal(data.resultCount, 1653);
  assert.deepEqual((data.query as Record<string, unknown>).hotelResultAccounting, { version: 1, offerCount: 1653, propertyCount: 422 });
  assert.equal(f.events.length, 0, "non-consented operational counts never create an optional journey");
});

test("a progressive terminal failure preserves the latest known cumulative inventory pair", async () => {
  const f = fixture();
  const first: SearchHistoryInput = { requestId: randomUUID(), type: "HOTEL", progressive: true,
    completed: false, resultCount: 500, latencyMs: 10, status: "PARTIAL",
    query: { hotelResultAccounting: { version: 1, offerCount: 500, propertyCount: 120 } } };
  await f.service.recordSearchHistory(first);
  await f.service.recordSearchHistory({ ...first, completed: true, resultCount: 0, status: "FAILED", query: { hotelResultAccounting: { version: 1, offerCount: 0, propertyCount: 0 } } });
  assert.equal(f.histories[0].resultCount, 500);
  assert.equal(f.histories[0].status, "FAILED");
  assert.deepEqual((f.histories[0].query as Record<string, unknown>).hotelResultAccounting, first.query.hotelResultAccounting);
});

test("delayed network enrichment retains the latest progressive count pair", async () => {
  let entered!: () => void;
  let release!: () => void;
  const lookupStarted = new Promise<void>(resolve => { entered = resolve; });
  const mayComplete = new Promise<void>(resolve => { release = resolve; });
  let lookups = 0;
  const f = fixture(async evidence => {
    assert.equal(evidence, firstNetworkEvidence);
    lookups++;
    if (lookups === 1) { entered(); await mayComplete; }
    return firstCountry;
  });
  const first: SearchHistoryInput = {
    requestId: randomUUID(), type: "HOTEL", progressive: true, completed: false,
    status: "PARTIAL", resultCount: 500, latencyMs: 10,
    searchNetworkEvidence: firstNetworkEvidence,
    query: { hotelResultAccounting: { version: 1, offerCount: 500, propertyCount: 120 } },
  };
  const pending = f.service.recordSearchHistory(first);
  try {
    await lookupStarted;
    assert.ok(await f.service.recordSearchHistory({ ...first, completed: true, status: "SUCCESS", resultCount: 1653,
      progressiveContinuationStartedAt: Date.parse(firstObservedAt),
      query: { ...first.query, hotelResultAccounting: { version: 1, offerCount: 1653, propertyCount: 422 } } }));
  } finally { release(); }
  assert.ok(await pending);
  assert.equal(f.histories[0].resultCount, 1653);
  assert.deepEqual((f.histories[0].query as Record<string, unknown>).hotelResultAccounting, { version: 1, offerCount: 1653, propertyCount: 422 });
  assert.deepEqual(recordedSearchNetwork(f.histories[0].query), { ipAddress: "8.8.4.4", countryCode: "NG" });
  assert.deepEqual(recordedSearchLocation(f.histories[0].query), firstLocation);
  assert.equal(lookups, 1);
});

test("package stages, retries and delayed writes update one counted parent per submission", async () => {
  const f = fixture();
  const requestId = randomUUID();
  const pending = { outcome: "not_run", resultCount: null };
  const hotel = { outcome: "success", resultCount: 3, latencyMs: 90, observedAtMs: 100 };
  const flight = { outcome: "empty", resultCount: 0, latencyMs: 70, observedAtMs: 200 };
  const car = { outcome: "unavailable", resultCount: 0, latencyMs: 150, observedAtMs: 300 };
  const stage = (product: "hotel" | "flight" | "car", evidence: typeof hotel | typeof flight | typeof car): SearchHistoryInput => ({
    requestId, type: "PACKAGE", applicationSource: "WEB", resultCount: evidence.resultCount, latencyMs: evidence.latencyMs,
    status: "PARTIAL", query: {
      mode: "hotel-flight-car", operationalSessionId: "guest-session", packageScope: "staged",
      packageComponents: { hotel: pending, flight: pending, car: pending, [product]: evidence },
    },
  });
  await Promise.all([
    f.service.recordSearchHistory(stage("car", car)),
    f.service.recordSearchHistory(stage("hotel", hotel)),
    f.service.recordSearchHistory(stage("flight", flight)),
  ]);
  await f.service.recordSearchHistory(stage("car", { ...car, observedAtMs: 50, resultCount: 44 }));
  assert.equal(f.histories.length, 1);
  assert.equal(f.histories[0].resultCount, 3);
  assert.equal(f.histories[0].latencyMs, 310);
  assert.equal(f.histories[0].status, "PARTIAL");

  const recovered = stage("car", { ...car, resultCount: 2, outcome: "success", observedAtMs: 400 });
  assert.equal(await f.service.recordSearchHistory({
    ...recovered, query: { ...recovered.query, operationalSessionId: "other-session" },
  }), null);
  await f.service.recordSearchHistory(recovered);
  assert.equal(f.histories.length, 1);
  assert.equal(f.histories[0].resultCount, 5);
  assert.equal(f.histories[0].status, "SUCCESS");

  await f.service.recordSearchHistory({ ...stage("hotel", hotel), requestId: randomUUID() });
  assert.equal(f.histories.length, 2);
});

test("guided Package retries retain each uncounted child's verified parent and reject conflicting lineage", async () => {
  const f = fixture();
  const operationalSessionId = randomUUID();
  const parentRequestId = randomUUID();
  const firstFlightId = randomUUID();
  const secondFlightId = randomUUID();
  const parent = (flightRequestId: string, observedAtMs: number): SearchHistoryInput => ({
    requestId: parentRequestId, userId: "account", type: "PACKAGE", applicationSource: "WEB", resultCount: 1, latencyMs: 50,
    status: "PARTIAL", query: { mode: "hotel-flight", packageScope: "staged", operationalSessionId, packageComponents: {
      hotel: { outcome: "not_run", resultCount: null },
      flight: { outcome: "success", resultCount: 1, requestId: flightRequestId, observedAtMs },
    } },
  });
  const receipt = await f.service.recordSearchHistory(parent(firstFlightId, 100));
  assert.ok(receipt);
  const relation = { parentRequestId, parentSearchHistoryId: receipt.id, stage: "flight" as const };
  const first: SearchHistoryInput = {
    requestId: firstFlightId, userId: "account", type: "FLIGHT", applicationSource: "WEB", resultCount: 1, latencyMs: 50, status: "SUCCESS",
    countAsSearch: false, packageComponent: relation, query: { operationalSessionId, handoffBindingId: randomUUID() },
  };
  assert.ok(await f.service.recordSearchHistory(first));
  await f.service.recordSearchHistory(parent(secondFlightId, 200));
  assert.ok(await f.service.recordSearchHistory({ ...first, requestId: secondFlightId, query: { ...first.query, handoffBindingId: randomUUID() } }));
  const secondParent = await f.service.recordSearchHistory({ ...parent(firstFlightId, 100), requestId: randomUUID() });
  assert.ok(secondParent);
  await f.service.recordSearchHistory({ ...first, packageComponent: { ...relation, parentSearchHistoryId: secondParent.id } });
  for (const child of f.histories.filter(row => row.type === "FLIGHT")) {
    assert.equal(child.countAsSearch, false);
    assert.deepEqual((child.query as Record<string, unknown>).packageComponent, relation);
  }
  assert.equal(f.histories.filter(row => row.countAsSearch).length, 2, "flight generations do not increase the Package search count");

  const wrongStage = { ...relation, stage: "car" as const };
  const mismatches: Array<Partial<SearchHistoryInput>> = [
    { packageComponent: { ...relation, parentSearchHistoryId: secondParent.id } },
    { packageComponent: { ...relation, parentRequestId: randomUUID() } },
    { userId: "another-account" },
    { type: "CAR", packageComponent: wrongStage },
    { applicationSource: "IOS" },
    { countAsSearch: undefined },
    { query: { ...first.query, operationalSessionId: randomUUID() } },
    { packageComponent: undefined, query: { ...first.query, packageComponent: relation } },
  ];
  for (const change of mismatches) {
    const requestId = randomUUID();
    assert.ok(await f.service.recordSearchHistory({ ...first, ...change, requestId }));
    const child = f.histories.find(row => row.requestId === requestId);
    assert.equal((child?.query as Record<string, unknown>).packageComponent, undefined);
  }

  const originalParent = f.histories.find(row => row.id === receipt.id)!;
  originalParent.userId = null; // Account retirement detaches the account's history.
  const guestRequestId = randomUUID();
  assert.equal(await f.service.recordSearchHistory({ ...parent(guestRequestId, 300), userId: null }), null);
  assert.ok(await f.service.recordSearchHistory({ ...first, requestId: guestRequestId, userId: null }));
  const guestChild = f.histories.find(row => row.requestId === guestRequestId)!;
  assert.equal((originalParent.query as Record<string, unknown>).packageOwnerKind, "registered");
  assert.equal((guestChild.query as Record<string, unknown>).packageComponent, undefined);

  delete (originalParent.query as Record<string, unknown>).packageOwnerKind;
  const legacyRequestId = randomUUID();
  assert.ok(await f.service.recordSearchHistory({ ...first, requestId: legacyRequestId, userId: null }));
  const legacyChild = f.histories.find(row => row.requestId === legacyRequestId)!;
  assert.equal((legacyChild.query as Record<string, unknown>).packageComponent, undefined);
});
