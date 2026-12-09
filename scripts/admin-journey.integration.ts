import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import test, { after, before } from "node:test";
import { runInNewContext } from "node:vm";
import { createJiti } from "jiti";
import ts from "typescript";
import { Client } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, type Prisma } from "../src/generated/prisma/client";
import { countTrackedSearchJourneys, createAdminJourneyService } from "../src/services/adminJourneyCore";
import { createAdminBehavioralPolicy } from "../src/services/adminBehavioralPolicy";
import { historyDirectorySql } from "../src/lib/adminHistoryDirectorySql";
import { createNetworkLocationObservation } from "../src/lib/networkLocationObservation";
import { adminIdentityPageSql } from "../src/lib/adminIdentityDirectory";
import { createAdminJourneyHttpHandlers } from "../src/services/adminJourneyHttp";
import type { AdminJourneyEvent } from "../src/services/adminJourneyContract";
import { createAdminOperationalReadService } from "../src/services/adminOperationalReadCore";
import { handoffAttributionGroupsSql, handoffEvidenceForActivitySql, handoffEvidenceForSearchSql } from "../src/services/adminHandoffEvidence";
import { createReferralAttributionService } from "../src/services/referralAttributionService";
import { declaredSearchCrawler, searchCrawlerMetadata } from "../src/lib/searchCrawlerGate";
import type { ActivityFilters } from "../src/lib/adminIdentityActivity";
import { activityJourneyStages } from "../src/lib/adminIdentityActivity";
import { deleteExpiredHandoffSearchClaims } from "../src/lib/cacheMaintenance";
import { createOperationalHandoffProofClient } from "../src/lib/operationalHandoffProofClient";
import { operationalSessionCookieName, operationalSessionMetadata, prepareOperationalSearchSession, readOperationalSearchSession } from "../src/lib/operationalSearchSession";
import { getPrisma } from "../src/lib/prisma";
import { mutateFeatureControl } from "../src/lib/feature-controls/service";
import { resultHandoffProtocol, resultHandoffProtocolHeader } from "../src/lib/resultHandoffAuthorizationWire";
import { getFlightHandoffFromCache, rememberFlights } from "../src/lib/searchCache";
import { getPublicEnvironment } from "../src/lib/stagingSafety";
import type { NormalizedFlightResult, NormalizedHotelResult } from "../src/lib/types";
import { visitorDenialCookieName } from "../src/lib/visitor-consent-constants";
import { createHandoffSearchBinding, handoffSearchHistoryMetadata, handoffSearchMaxLifetimeMs, handoffSearchProof } from "../src/services/handoffSearchBinding";
import { createProviderHandoffStore, type AttributedHandoff } from "../src/services/providerHandoffStore";
import { issueResultHandoffAuthorization } from "../src/services/resultHandoffAuthorization";
import { createSearchJourneyService } from "../src/services/searchJourneyService";
import { getHotelHandoffResult, rememberHotelSearchCohort, rememberProviderResults } from "../src/services/travel/providerResultCache";
import type { AcceptedTravelHandoff } from "../src/services/travelResultProvenance";

// Require a new, explicitly named localhost database. Never reuse or clear an existing database.
const target = new URL(process.env.DATABASE_URL || "http://invalid");
assert.equal(target.protocol, "postgresql:");
assert.ok(["localhost", "127.0.0.1"].includes(target.hostname));
assert.equal(target.pathname, "/kurioticket_admin_journey_test");
assert.equal(target.search, "");
assert.equal(target.hash, "");
const setupTarget = new URL(target);
setupTarget.pathname = "/postgres";
let createdDatabase = false;
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: target.href }), log: [] });
const now = new Date("2026-10-22T12:00:00Z");
const service = createAdminJourneyService({ authorize: async () => true, database: () => db, environment: () => "staging", now: () => now });

before(async () => {
  const setup = new Client({ connectionString: setupTarget.href });
  await setup.connect();
  try {
    await setup.query('CREATE DATABASE "kurioticket_admin_journey_test"');
    createdDatabase = true;
  } finally { await setup.end(); }
  execFileSync(process.execPath, [path.resolve("node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: target.href }, stdio: "pipe",
  });
});

after(async () => {
  if (!createdDatabase) return;
  await Promise.all([db.$disconnect(), getPrisma().$disconnect()]);
  const setup = new Client({ connectionString: setupTarget.href });
  await setup.connect();
  try { await setup.query('DROP DATABASE "kurioticket_admin_journey_test"'); }
  finally { await setup.end(); }
});

function window(day: number) {
  const from = new Date(Date.UTC(2026, 9, day));
  return { from: from.toISOString(), to: new Date(from.getTime() + 86_400_000).toISOString() };
}
function time(day: number, minute = 60) { return new Date(Date.UTC(2026, 9, day, 0, minute)); }
function ok<T>(result: { status: "ok"; data: T } | { status: string }): T {
  assert.equal(result.status, "ok", JSON.stringify(result));
  if (!("data" in result)) throw new Error("Expected an available admin journey response.");
  return result.data;
}
async function account(data: Partial<Prisma.UserCreateInput> = {}) {
  return db.user.create({ data: { email: `${randomUUID()}@admin-journey.test`, emailVerified: time(1), status: "ACTIVE", ...data } });
}
function setResultHandoffActivation(enabled: boolean) {
  return mutateFeatureControl({ key: "TRAVEL_RESULT_HANDOFF_V2_ENABLED", environment: "STAGING", enabled,
    reason: "Isolated PostgreSQL acceptance fixture", actor: { id: "fixture-admin", email: "admin@admin-journey.test" } });
}
async function visitor(userId: string | null = null) {
  return db.visitor.create({ data: {
    tokenHash: randomUUID(), currentUserId: userId, consentStatus: "GRANTED", firstSeenAt: time(1), lastSeenAt: time(1),
    ...(userId ? { identityLinks: { create: { userId, source: "SIGN_IN" } } } : {}),
  } });
}
async function journey(visitorId: string, at: Date, id: string = randomUUID()) {
  return db.searchJourney.create({ data: { id, visitorId, startedAt: at, lastActivityAt: at } });
}
async function search(visitorId: string | null, at: Date, data: Partial<Prisma.SearchHistoryUncheckedCreateInput> = {}) {
  return db.searchHistory.create({ data: {
    visitorId, requestId: randomUUID(), type: "HOTEL", query: { environment: "staging", privateInput: "never-return-this" },
    resultCount: 3, status: "SUCCESS", createdAt: at, ...data,
  } });
}
async function redirect(visitorId: string | null, at: Date, data: Partial<Prisma.RedirectLogUncheckedCreateInput> = {}) {
  return db.redirectLog.create({ data: {
    visitorId, type: "HOTEL", provider: "Example provider", sourcePage: "/hotels/details/example?private=value",
    destinationUrl: "https://private:password@provider.example/book?secret=value", userType: "guest", createdAt: at, ...data,
  } });
}
async function event(journeyId: string, at: Date, type: Prisma.JourneyEventUncheckedCreateInput["type"], data: Partial<Prisma.JourneyEventUncheckedCreateInput> = {}) {
  return db.journeyEvent.create({ data: {
    journeyId, type, eventKey: randomUUID(), product: "HOTEL", createdAt: at,
    metadata: { environment: "staging", sourcePage: "/hotels/results?private=value", sensitive: "never-return-this" }, ...data,
  } });
}
async function searchEvent(visitorId: string, at: Date, data: Partial<Prisma.SearchHistoryUncheckedCreateInput> = {}) {
  const j = await journey(visitorId, at);
  const s = await search(visitorId, at, data);
  const e = await event(j.id, at, "SEARCH_COMPLETED", { searchHistoryId: s.id, product: s.type });
  return { j, s, e };
}

function identityActivityReader() {
  // Keep the production API untouched. Only adapt Next's server-only marker,
  // this disposable database and the reporting environment for the Node test.
  // All query construction, projections and imported helpers remain real code.
  const filename = path.resolve("src/services/adminIdentityActivityService.ts");
  const output = ts.transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const requireProduction = createJiti(filename);
  const loaded = { exports: {} };
  const requireSource = (id: string): unknown => {
    if (id === "server-only") return {};
    if (id === "@/lib/prisma") return { getOptionalPrisma: () => db };
    if (id === "@/lib/stagingSafety") return { getPublicEnvironment: () => "staging" };
    return requireProduction(id.startsWith("@/") ? path.resolve("src", id.slice(2) + ".ts") : id);
  };
  new Function("require", "module", "exports", output)(requireSource, loaded, loaded.exports);
  return loaded.exports as typeof import("../src/services/adminIdentityActivityService");
}

function loadHandoffSource<T>(relativePath: string, overrides: Readonly<Record<string, unknown>> = {}) {
  const filename = path.resolve(relativePath);
  const output = ts.transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const requireProduction = createJiti(filename, { tsconfigPaths: true });
  const loaded = { exports: {} };
  const requireSource = (id: string): unknown => Object.hasOwn(overrides, id) ? overrides[id] : requireProduction(id);
  new Function("require", "module", "exports", output)(requireSource, loaded, loaded.exports);
  return loaded.exports as T;
}

test("real admin readers deny access before storage and distinguish empty from inaccessible detail", async () => {
  let databaseReads = 0;
  const denied = createAdminJourneyService({ authorize: async () => false, database: () => { databaseReads += 1; return db; }, environment: () => "staging", now: () => now });
  assert.deepEqual(await denied.list(), { status: "forbidden" });
  assert.deepEqual(await denied.detail("invalid"), { status: "forbidden" });
  assert.deepEqual(await denied.summary(), { status: "forbidden" });
  assert.deepEqual(await denied.listSearchJourneys({}), { status: "forbidden" });
  assert.deepEqual(await denied.searchJourneyDetail("invalid", {}), { status: "forbidden" });
  assert.equal(databaseReads, 0);
  assert.deepEqual(ok(await service.list(window(1))).items, []);
  assert.deepEqual(await service.detail("missing-journey", window(1)), { status: "not_found" });
  const http = createAdminJourneyHttpHandlers(service);
  const request = new Request(`https://admin.test/api/admin/journeys/missing-journey?${new URLSearchParams(window(1))}`);
  assert.equal((await http.detail(request, { params: Promise.resolve({ id: "missing-journey" }) })).status, 404);
  assert.equal((await service.list({ ...window(1), provider: "bad\nprovider" })).status, "invalid");
});

test("PostgreSQL readers include consenting guests and exclusive active verified accounts only", async () => {
  const owner = await account();
  const other = await account();
  const guest = await visitor();
  const linked = await visitor(owner.id);
  const previousConsentedBrowser = await visitor(owner.id);
  const eligible = [guest, linked, previousConsentedBrowser];
  for (const v of eligible) await searchEvent(v.id, time(2), { userId: v.currentUserId });

  const withdrawn = await visitor();
  await db.visitor.update({ where: { id: withdrawn.id }, data: { consentStatus: "WITHDRAWN", trackingDisabledAt: time(2) } });
  const disabled = await visitor();
  await db.visitor.update({ where: { id: disabled.id }, data: { trackingDisabledAt: time(2) } });
  const mixed = await visitor(owner.id);
  await db.visitorIdentityLink.create({ data: { visitorId: mixed.id, userId: other.id, source: "SIGN_IN" } });
  const orphan = await visitor(owner.id);
  await db.visitorIdentityLink.deleteMany({ where: { visitorId: orphan.id } });
  const linkedGuest = await visitor();
  await db.visitorIdentityLink.create({ data: { visitorId: linkedGuest.id, userId: owner.id, source: "SIGN_IN" } });
  const ineligible = [withdrawn, disabled, mixed, orphan, linkedGuest];
  for (const status of ["SUSPENDED", "DELETED", "PENDING_DELETION"] as const) ineligible.push(await visitor((await account({ status })).id));
  ineligible.push(await visitor((await account({ emailVerified: null })).id));
  for (const v of ineligible) await searchEvent(v.id, time(2), { userId: v.currentUserId });

  const result = ok(await service.list({ ...window(2), limit: "100" }));
  assert.deepEqual(result.items.map(item => item.identity.visitorId).sort(), eligible.map(v => v.id).sort());
  const summary = ok(await service.summary(window(2)));
  assert.deepEqual(summary.identities, { total: 3, guests: 1, registered: 2, registeredAccounts: 1 });
  assert.equal(summary.operationalSearches.total, eligible.length + ineligible.length);
  assert.equal(ok(await service.list({ ...window(2), identity: "guest" })).items.length, 1);
  assert.equal(ok(await service.list({ ...window(2), userId: owner.id })).items.length, 2);
});

test("withdrawal and current account eligibility are rechecked between list and detail reads", async () => {
  const owner = await account();
  const v = await visitor(owner.id);
  const { j } = await searchEvent(v.id, time(3), { userId: owner.id });
  assert.equal(ok(await service.list({ ...window(3), visitorId: v.id })).items.length, 1);
  await db.user.update({ where: { id: owner.id }, data: { status: "PENDING_DELETION" } });
  assert.deepEqual(await service.detail(j.id, window(3)), { status: "not_found" });
  await db.user.update({ where: { id: owner.id }, data: { status: "ACTIVE" } });
  await db.visitor.update({ where: { id: v.id }, data: { consentStatus: "WITHDRAWN", trackingDisabledAt: time(3), currentUserId: null } });
  await db.visitorIdentityLink.deleteMany({ where: { visitorId: v.id } });
  assert.deepEqual(await service.detail(j.id, window(3)), { status: "not_found" });
  assert.equal(ok(await service.summary({ ...window(3), visitorId: v.id })).rawEvents, 0);
});

test("foreign visitor/account histories, mismatched products and missing references are excluded by real SQL", async () => {
  const owner = await account();
  const other = await account();
  const v = await visitor(owner.id);
  const foreign = await visitor(other.id);
  const j = await journey(v.id, time(4));
  const own = await search(v.id, time(4), { userId: owner.id });
  const foreignVisitor = await search(foreign.id, time(4), { userId: other.id });
  const foreignAccount = await search(v.id, time(4), { userId: other.id });
  const good = await event(j.id, time(4), "RESULTS_VIEWED", { searchHistoryId: own.id });
  for (const searchHistoryId of [foreignVisitor.id, foreignAccount.id]) await event(j.id, time(4), "OFFER_SELECTED", { searchHistoryId });
  await event(j.id, time(4), "OFFER_SELECTED", { searchHistoryId: own.id, product: "FLIGHT" });
  await event(j.id, time(4), "RESULTS_VIEWED");
  for (const r of [await redirect(foreign.id, time(4), { userId: other.id }), await redirect(v.id, time(4), { userId: other.id })]) {
    await event(j.id, time(4), "PROVIDER_HANDOFF_STARTED", { redirectLogId: r.id });
  }
  const ownRedirect = await redirect(v.id, time(4), { userId: owner.id });
  await event(j.id, time(4), "PROVIDER_HANDOFF_STARTED", { redirectLogId: ownRedirect.id, searchHistoryId: foreignVisitor.id });
  const result = ok(await service.detail(j.id, window(4)));
  assert.deepEqual(result.events.map(e => e.id), [good.id]);
  assert.equal(result.journey.eventCount, 1);
  const guest = await visitor();
  const badGuest = await searchEvent(guest.id, time(4), { userId: owner.id });
  assert.deepEqual(await service.detail(badGuest.j.id, window(4)), { status: "not_found" });
});

test("equal-time journey pages use descending IDs without skips and retain their original filters", async () => {
  const v = await visitor();
  const expected = ["paging-0005", "paging-0004", "paging-0003", "paging-0002", "paging-0001"];
  for (const id of expected) {
    const j = await journey(v.id, time(5), id);
    const s = await search(v.id, time(5));
    await event(j.id, time(5), "SEARCH_COMPLETED", { searchHistoryId: s.id });
  }
  const visited: string[] = [];
  let page = ok(await service.list({ ...window(5), visitorId: v.id, limit: "2" }));
  assert.deepEqual(page.items.map(item => item.id), expected.slice(0, 2));
  const firstCursor = page.nextCursor!;
  for (;;) {
    visited.push(...page.items.map(item => item.id));
    if (!page.nextCursor) break;
    page = ok(await service.list({ cursor: page.nextCursor, limit: "2" }));
  }
  assert.deepEqual(visited, expected);
  assert.equal(new Set(visited).size, 5);
  assert.equal((await service.list({ cursor: firstCursor, environment: "production" })).status, "invalid");
  assert.equal((await service.list({ cursor: firstCursor, visitorId: randomUUID() })).status, "invalid");
});

test("equal-time event pages use ascending IDs and bind continuation to one journey", async () => {
  const v = await visitor();
  const j = await journey(v.id, time(6));
  const s = await search(v.id, time(6));
  const expected = ["detail-0001", "detail-0002", "detail-0003", "detail-0004", "detail-0005"];
  for (const id of [...expected].reverse()) await event(j.id, time(6), "OFFER_SELECTED", { id, searchHistoryId: s.id });
  const visited: string[] = [];
  let page = ok(await service.detail(j.id, { ...window(6), limit: "2" }));
  const firstCursor = page.nextCursor!;
  for (;;) {
    visited.push(...page.events.map(item => item.id));
    if (!page.nextCursor) break;
    page = ok(await service.detail(j.id, { cursor: page.nextCursor, limit: "2" }));
  }
  assert.deepEqual(visited, expected);
  assert.equal((await service.detail(randomUUID(), { cursor: firstCursor })).status, "invalid");
  assert.equal((await service.detail(j.id, { cursor: firstCursor, provider: "Other provider" })).status, "invalid");
});

test("PostgreSQL journey detail projects approved edit fields and exact native Package results page links", async () => {
  const owner = await account();
  const other = await account();
  const v = await visitor(owner.id);
  const at = time(20);
  const { j, s: hotel } = await searchEvent(v.id, at, { userId: owner.id });
  const edit = await event(j.id, time(20, 61), "SEARCH_EDIT_APPLIED", {
    searchHistoryId: hotel.id,
    metadata: { environment: "staging", editFields: ["destination", "dates", "destination", "rental_times", "private-typed-input"] },
  });
  const packageSearch = await search(v.id, time(20, 62), { userId: owner.id, type: "PACKAGE" });
  await event(j.id, time(20, 62), "SEARCH_COMPLETED", { product: "PACKAGE", searchHistoryId: packageSearch.id });
  const metadata = { environment: "staging", transport: "native", platform: "iOS app", pageKey: "package_results",
    previousPageKey: "packages", originalIdentity: "registered", linkedJourneyId: j.id, linkedSearchHistoryId: packageSearch.id };
  const pageData = { type: "PAGE_VIEW" as const, name: "page_viewed", visitorId: v.id, userId: owner.id, createdAt: time(20, 63), metadata };
  const page = await db.analyticsEvent.create({ data: pageData });
  await db.analyticsEvent.create({ data: { ...pageData, userId: other.id } });
  await db.analyticsEvent.create({ data: { ...pageData, metadata: { ...metadata, linkedSearchHistoryId: hotel.id } } });
  await db.analyticsEvent.create({ data: { ...pageData, metadata: { ...metadata, environment: "production" } } });

  const detail = ok(await service.detail(j.id, { ...window(20), identity: "registered", userId: owner.id }));
  const projectedEdit = detail.events.find(row => row.id === edit.id);
  assert.deepEqual(projectedEdit?.editFields, ["destination", "dates"]);
  assert.equal(projectedEdit?.search?.id, hotel.id);
  assert.doesNotMatch(JSON.stringify(detail), /private-typed-input|rental_times/);
  const pageRows = detail.events.filter(row => row.type === "PAGE_VIEW");
  assert.deepEqual(pageRows.map(row => row.id), ["pv-" + page.id]);
  assert.equal(pageRows[0].search?.id, packageSearch.id);
  assert.equal(pageRows[0].product, "PACKAGE");
  assert.equal(pageRows[0].pageView?.path, "/package-results");
  assert.equal(pageRows[0].pageView?.previousPath, "/packages");
  assert.equal(pageRows[0].pageView?.platform, "iOS app");
  assert.equal(pageRows[0].pageView?.href, null);
  assert.equal(pageRows[0].editFields, undefined);
});

test("tracked search history counts repeated and mixed searches independently from their session", async () => {
  const owner = await account();
  const other = await account();
  const v = await visitor(owner.id);
  const day = 11;
  const at = (minute: number) => time(day, minute);
  const carLocation = createNetworkLocationObservation({ countryCode: "NG", city: "Lagos", subdivisionCode: "LA",
    subdivisionName: "Lagos State", observedAt: at(71).toISOString(), source: "edge" });
  const handoffLocation = createNetworkLocationObservation({ countryCode: "GB", city: "London", observedAt: at(98).toISOString(), source: "edge" });
  assert.ok(carLocation);
  assert.ok(handoffLocation);
  const { j, s: guestHotel } = await searchEvent(v.id, at(60), { origin: null, destination: "Dubai" });
  const registeredHotel = await search(v.id, at(66), { userId: owner.id, destination: "Dubai" });
  const car = await search(v.id, at(72), { userId: owner.id, type: "CAR", origin: "PAE",
    query: { environment: "staging", networkLocation: carLocation, searchNetwork: { ipAddress: "8.8.4.4", countryCode: "NG" } } });
  await event(j.id, at(66), "SEARCH_COMPLETED", { searchHistoryId: registeredHotel.id });
  await event(j.id, at(72), "SEARCH_COMPLETED", { searchHistoryId: car.id, product: "CAR" });
  await event(j.id, at(70), "SEARCH_COMPLETED", { searchHistoryId: registeredHotel.id });
  for (const [s, minute] of [[guestHotel, 61], [registeredHotel, 67], [car, 73]] as const) {
    await event(j.id, at(minute), "RESULTS_VIEWED", { searchHistoryId: s.id, product: s.type });
    await db.analyticsEvent.create({ data: {
      type: "PAGE_VIEW", name: "page_viewed", visitorId: v.id, userId: s.userId, createdAt: at(minute),
      metadata: { environment: "staging", transport: "web", platform: "Desktop web",
        pageKey: s.type === "CAR" ? "car_results" : "hotel_results", linkedJourneyId: j.id, linkedSearchHistoryId: s.id },
    } });
  }
  const guestSearchPage = await db.analyticsEvent.create({ data: {
    type: "PAGE_VIEW", name: "page_viewed", visitorId: v.id, userId: owner.id, createdAt: at(62),
    metadata: { environment: "staging", transport: "native", platform: "iOS app", pageKey: "hotel_rates",
      linkedJourneyId: j.id, linkedSearchHistoryId: guestHotel.id },
  } });
  const wrongActorPage = await db.analyticsEvent.create({ data: {
    type: "PAGE_VIEW", name: "page_viewed", visitorId: v.id, userId: null, createdAt: at(69),
    metadata: { environment: "staging", transport: "web", pageKey: "hotel_details",
      linkedJourneyId: j.id, linkedSearchHistoryId: registeredHotel.id },
  } });
  await event(j.id, at(62), "RESULT_DETAILS_OPENED", { searchHistoryId: guestHotel.id });
  const later = await journey(v.id, at(98));
  await event(later.id, at(98), "SEARCH_FILTER_APPLIED", { searchHistoryId: car.id, product: "CAR" });
  for (const [s, minute, visitorId] of [[registeredHotel, 69, v.id], [car, 99, v.id],
    [await search(null, at(82), { userId: owner.id }), 84, null],
    [await search(null, at(86), { userId: owner.id, type: "CAR" }), 88, null]] as const) {
    const handoff = await redirect(visitorId, at(minute), {
      userId: owner.id, type: s.type as "HOTEL" | "CAR", metadata: { environment: "staging", requestId: s.requestId,
        ...(s.id === car.id ? { networkLocation: handoffLocation } : {}) },
    });
    if (visitorId) await event(j.id, at(minute), "PROVIDER_HANDOFF_STARTED", {
      searchHistoryId: s.id === car.id ? null : s.id,
      redirectLogId: handoff.id, product: s.type, provider: handoff.provider,
    });
  }
  const unrelated = await redirect(v.id, at(63), { userId: owner.id, metadata: { environment: "staging" } });
  await event(j.id, at(63), "PROVIDER_HANDOFF_STARTED", { redirectLogId: unrelated.id });
  await event(j.id, at(64), "OFFER_SELECTED", { searchHistoryId: guestHotel.id, metadata: { environment: "production" } });
  const foreign = await search(v.id, at(65), { userId: other.id, destination: "Dubai" });
  await event(j.id, at(65), "OFFER_SELECTED", { searchHistoryId: foreign.id });

  const scope = { ...window(day), identity: "registered", userId: owner.id, limit: "1" };
  const first = ok(await service.listSearchJourneys(scope));
  assert.equal(first.summary.searches, 3);
  assert.equal(first.summary.offersSelected, 0);
  assert.equal(first.summary.resultsViewed, 3);
  assert.equal(first.summary.providerHandoffs, 2);
  assert.equal(first.summary.unassociatedEvents, 1);
  assert.deepEqual(first.items.map(item => item.id), [car.id]);
  assert.deepEqual(first.items[0].sessionJourneyIds, [j.id, later.id].sort());
  assert.ok(first.nextCursor);
  const next = ok(await service.listSearchJourneys({ ...scope, cursor: first.nextCursor }));
  assert.equal(next.items[0].id, registeredHotel.id);
  assert.ok(next.nextCursor);
  const tail = ok(await service.listSearchJourneys({ ...scope, cursor: next.nextCursor }));
  assert.equal(tail.items[0].id, guestHotel.id);
  assert.equal(tail.items[0].route, "Dubai");
  assert.equal(tail.items[0].originalIdentity, "guest");
  assert.equal(tail.items[0].identity.userId, owner.id);
  assert.deepEqual(tail.summary, first.summary);
  assert.equal(tail.nextCursor, null);
  assert.equal(first.summary.events, first.items[0].eventCount + next.items[0].eventCount + tail.items[0].eventCount);
  const guestHotelDetail = ok(await service.searchJourneyDetail(guestHotel.id, { ...scope, limit: "10" }));
  assert.ok(guestHotelDetail.events.some(row => row.id === "pv-" + guestSearchPage.id));
  const registeredDetail = ok(await service.searchJourneyDetail(registeredHotel.id, { ...scope, limit: "10" }));
  assert.ok(!registeredDetail.events.some(row => row.id === "pv-" + wrongActorPage.id));
  assert.equal((await service.listSearchJourneys({ ...scope, userId: other.id, cursor: first.nextCursor })).status, "invalid");
  assert.equal((await service.listSearchJourneys({ ...scope, environment: "production" })).status, "invalid");
  assert.equal((await service.detail(car.id, scope)).status, "not_found");
  assert.equal((await service.searchJourneyDetail(car.id, { ...scope, userId: other.id })).status, "not_found");
  const selected = { ...scope, product: "CAR", stage: "SEARCH_FILTER_APPLIED", limit: "10" };
  const filter = ok(await service.listSearchJourneys(selected));
  assert.deepEqual(filter.items.map(row => row.id), [car.id]);
  const detail = ok(await service.searchJourneyDetail(car.id, selected));
  assert.equal(detail.searchJourney.eventCount, filter.summary.events);
  assert.deepEqual(detail.events.map(row => row.type), [
    "SEARCH_COMPLETED", "RESULTS_VIEWED", "PAGE_VIEW", "SEARCH_FILTER_APPLIED", "PROVIDER_HANDOFF_STARTED",
  ]);
  assert.deepEqual(detail.location, {
    observation: { ...carLocation, city: null, subdivisionCode: null, subdivisionName: null, precision: "country" },
    countryCode: "NG",
    ipReference: { kind: "search", id: car.id, environment: "staging", observedAt: at(71).toISOString() },
  });
  const handoffEvent = detail.events.find(row => row.handoff);
  assert.ok(handoffEvent?.handoff);
  assert.deepEqual(handoffEvent.handoff.location, {
    ...handoffLocation, city: null, subdivisionCode: null, subdivisionName: null, precision: "country",
  });
  assert.equal(handoffEvent.handoff.ipReference, undefined);
  assert.deepEqual(handoffEvent.search?.location, detail.location);
  assert.doesNotMatch(JSON.stringify(detail), /8\.8\.4\.4|Lagos|London/);
  const persistedCar = await db.searchHistory.findUniqueOrThrow({ where: { id: car.id }, select: { query: true } });
  const persistedHandoff = await db.redirectLog.findUniqueOrThrow({ where: { id: handoffEvent.handoff.id }, select: { metadata: true } });
  assert.deepEqual(persistedCar.query, car.query);
  assert.deepEqual(persistedHandoff.metadata, { environment: "staging", requestId: car.requestId, networkLocation: handoffLocation });
  assert.ok(detail.events.every(row => row.search?.id === car.id && row.createdAt >= scope.from && row.createdAt < scope.to));
  const detailFirst = ok(await service.searchJourneyDetail(car.id, scope));
  assert.ok(detailFirst.nextCursor);
  const detailNext = ok(await service.searchJourneyDetail(car.id, { ...scope, cursor: detailFirst.nextCursor }));
  assert.equal(detailNext.events[0].type, "RESULTS_VIEWED");
  assert.deepEqual(detailNext.location, detail.location);
  assert.equal((await service.searchJourneyDetail(guestHotel.id, { ...scope, cursor: detailFirst.nextCursor })).status, "invalid");
  // The Activity summary uses this same aggregate inside its snapshot.
  assert.equal(await countTrackedSearchJourneys(db, first.scope, activityJourneyStages, ""), first.summary.searches);
  assert.equal(await countTrackedSearchJourneys(db, first.scope, activityJourneyStages, "Dubai"), 2);
  assert.equal(await countTrackedSearchJourneys(db, first.scope, ["SEARCH_FILTER_APPLIED"], ""), 1);
  await db.visitor.update({ where: { id: v.id }, data: { trackingDisabledAt: at(100) } });
  assert.equal(ok(await service.listSearchJourneys(scope)).summary.searches, 0);
  assert.equal((await service.searchJourneyDetail(car.id, scope)).status, "not_found");
});

test("product/provider/stage filters select a journey cohort without deleting its other observed stages", async () => {
  const v = await visitor();
  const j = await journey(v.id, time(7));
  const s = await search(v.id, time(7));
  await event(j.id, time(7), "RESULTS_VIEWED", { searchHistoryId: s.id });
  const r = await redirect(v.id, time(7), { metadata: { environment: "staging", requestId: s.requestId } });
  await event(j.id, time(7, 70), "PROVIDER_HANDOFF_STARTED", { searchHistoryId: s.id, redirectLogId: r.id, provider: "Example provider" });
  await searchEvent(v.id, time(7));
  const query = { ...window(7), product: "HOTEL", provider: "Example provider", stage: "RESULTS_VIEWED" };
  assert.deepEqual(ok(await service.list(query)).items.map(item => item.id), [j.id]);
  assert.deepEqual(ok(await service.detail(j.id, query)).events.map(e => e.type), ["RESULTS_VIEWED", "PROVIDER_HANDOFF_STARTED"]);
  assert.equal(ok(await service.summary(query)).rawEvents, 2);
  assert.equal(ok(await service.summary(query)).operationalSearches.total, 2);
});

test("observed stage metrics handle progressive ordering, repeated selections, missing stages and legacy handoffs", async () => {
  const owner = await account();
  const first = await visitor(owner.id);
  const second = await visitor(owner.id);
  const guest = await visitor();
  const j = await journey(first.id, time(8));
  const success = await search(first.id, time(8), { userId: owner.id, status: "SUCCESS" });
  await event(j.id, time(8), "RESULTS_VIEWED", { searchHistoryId: success.id });
  await event(j.id, time(8, 61), "OFFER_SELECTED", { searchHistoryId: success.id });
  await event(j.id, time(8, 62), "OFFER_SELECTED", { searchHistoryId: success.id });
  await event(j.id, time(8, 63), "SEARCH_COMPLETED", { searchHistoryId: success.id });
  const exact = await redirect(first.id, time(8, 64), { userId: owner.id, metadata: { environment: "staging", requestId: success.requestId } });
  const legacy = await redirect(first.id, time(8, 65), { userId: owner.id });
  // A tagged redirect without a visitor must still count operationally, but
  // must never be invented into a consented journey.
  await redirect(null, time(8, 70), { type: "FLIGHT", metadata: { environment: "staging" } });
  await redirect(guest.id, time(8, 71), { metadata: { environment: "staging", requestId: randomUUID() } });
  // Previously recorded events disappear from the eligible cohort after consent
  // withdrawal, but their environment-tagged redirects remain operational rows.
  const withdrawn = await visitor();
  const withdrawnJourney = await journey(withdrawn.id, time(8, 74));
  const withdrawnRedirect = await redirect(withdrawn.id, time(8, 75), { metadata: { environment: "staging" } });
  await event(withdrawnJourney.id, time(8, 75), "PROVIDER_HANDOFF_STARTED",
    { redirectLogId: withdrawnRedirect.id, provider: "Example provider" });
  await db.visitor.update({ where: { id: withdrawn.id }, data: { consentStatus: "WITHDRAWN", trackingDisabledAt: time(8, 76) } });
  await event(j.id, time(8, 64), "PROVIDER_HANDOFF_STARTED", { searchHistoryId: success.id, redirectLogId: exact.id });
  await event(j.id, time(8, 65), "PROVIDER_HANDOFF_STARTED", { redirectLogId: legacy.id });
  const failed = await search(first.id, time(8, 66), { userId: owner.id, status: "FAILED", resultCount: 0 });
  await event(j.id, time(8, 66), "SEARCH_COMPLETED", { searchHistoryId: failed.id });
  const partial = await search(first.id, time(8, 67), { userId: owner.id, status: "PARTIAL" });
  await event(j.id, time(8, 67), "RESULTS_VIEWED", { searchHistoryId: partial.id });
  await searchEvent(second.id, time(8), { userId: owner.id });
  await searchEvent(first.id, time(8, 120), { userId: owner.id });
  const guestJourney = await journey(guest.id, time(8));
  const guestSearch = await search(guest.id, time(8), { status: "PARTIAL" });
  await event(guestJourney.id, time(8), "RESULTS_VIEWED", { searchHistoryId: guestSearch.id });
  await search(null, time(8), { status: "FAILED", resultCount: 0 });
  await search(null, time(8), { status: "SUCCESS", resultCount: 0 });

  const result = ok(await service.summary(window(8)));
  assert.deepEqual(result.identities, { total: 3, guests: 1, registered: 2, registeredAccounts: 1 });
  assert.equal(result.journeys, 4);
  assert.equal(result.rawEvents, 11);
  assert.deepEqual(result.stages.SEARCH_COMPLETED, { identities: 2, journeys: 3, events: 4 });
  assert.deepEqual(result.stages.RESULTS_VIEWED, { identities: 2, journeys: 2, events: 3 });
  assert.deepEqual(result.stages.OFFER_SELECTED, { identities: 1, journeys: 1, events: 2 });
  assert.deepEqual(result.stages.PROVIDER_HANDOFF_STARTED, { identities: 1, journeys: 1, events: 2 });
  assert.deepEqual(result.recordedSearches, { total: 6, success: 3, partial: 2, failed: 1 });
  assert.deepEqual(result.handoffCorrelation, { exactEvents: 1, uncorrelatedEvents: 1 });
  assert.deepEqual(result.operationalHandoffs, {
    scope: "environment_and_date_only", total: 4,
    withVisitorIdentity: 3, withoutVisitorIdentity: 1,
    inConsentedJourneys: 1, outsideConsentedJourneys: 3,
    exactSearchLinks: 1, eligibleWithoutExactSearch: 0, withRequestId: 2,
    flights: 1, hotels: 3, cars: 0,
  });
  assert.deepEqual(result.operationalSearches, { scope: "environment_and_date_only", total: 8, success: 4, partial: 2, failed: 2, partialWithResults: 2, partialWithoutResults: 0 });
  const detail = ok(await service.detail(j.id, window(8)));
  assert.equal(detail.events[0].type, "RESULTS_VIEWED");
  assert.deepEqual(detail.events.filter(e => e.handoff).map(e => e.handoff!.searchCorrelation), ["exact", "unavailable"]);
  assert.doesNotMatch(JSON.stringify(detail), /never-return-this|password|secret|private=value|destinationUrl|tokenHash|metadata/);
  const guestScope = ok(await service.summary({ ...window(8), identity: "guest" }));
  assert.equal(guestScope.operationalSearches.total, 8);
  assert.deepEqual(guestScope.operationalHandoffs, result.operationalHandoffs);
  assert.doesNotMatch(JSON.stringify(result.operationalHandoffs), /password|secret|token|destinationUrl|visitorId/);
});

test("environment tags isolate staging, production and unlabelled records including linked search mismatches", async () => {
  const v = await visitor();
  const j = await journey(v.id, time(9));
  for (const environment of ["staging", "production", null]) {
    const s = await search(v.id, time(9), { query: environment ? { environment } : {} });
    await event(j.id, time(9), "SEARCH_COMPLETED", { searchHistoryId: s.id, metadata: environment ? { environment } : {} });
  }
  const foreign = await search(v.id, time(9), { query: { environment: "production" } });
  await event(j.id, time(9), "RESULTS_VIEWED", { searchHistoryId: foreign.id });
  const unknown = await search(v.id, time(9), { query: {} });
  await event(j.id, time(9), "RESULTS_VIEWED", { searchHistoryId: unknown.id });
  assert.equal(ok(await service.summary(window(9))).rawEvents, 1);
  assert.equal(ok(await service.summary({ ...window(9), environment: "production" })).rawEvents, 1);
  assert.equal(ok(await service.summary(window(9))).operationalSearches.total, 1);
  assert.equal(ok(await service.summary({ ...window(9), environment: "production" })).operationalSearches.total, 2);
  assert.equal((await service.summary({ ...window(9), environment: "all" })).status, "invalid");
});

test("date windows are inclusive/exclusive event cohorts and allow an older journey start", async () => {
  const v = await visitor();
  const j = await journey(v.id, time(10, -60));
  const s = await search(v.id, time(10, -60));
  const from = time(10, 0);
  const atStart = await event(j.id, from, "RESULTS_VIEWED", { searchHistoryId: s.id });
  await event(j.id, time(10, -1), "OFFER_SELECTED", { searchHistoryId: s.id });
  await event(j.id, time(11, 0), "OFFER_SELECTED", { searchHistoryId: s.id });
  const detail = ok(await service.detail(j.id, window(10)));
  assert.deepEqual(detail.events.map(e => e.id), [atStart.id]);
  assert.equal(detail.journey.startedAt, time(10, -60).toISOString());
  assert.equal(detail.journey.firstEventAt, from.toISOString());
  assert.equal(ok(await service.summary(window(10))).operationalSearches.total, 0);
});

test("handoff reads reject explicit environment conflicts and inconsistent exact search links but preserve tagged legacy events", async () => {
  const v = await visitor();
  const j = await journey(v.id, time(12));
  const s = await search(v.id, time(12));
  const other = await search(v.id, time(12));
  const exact = await redirect(v.id, time(12), { metadata: { environment: "staging", requestId: s.requestId } });
  const legacy = await redirect(v.id, time(12), { metadata: { resultId: "legacy-result" } });
  const conflicting = await redirect(v.id, time(12), { metadata: { environment: "production" } });
  const mismatched = await redirect(v.id, time(12), { metadata: { environment: "staging", requestId: other.requestId } });
  const missing = await redirect(v.id, time(12), { metadata: { environment: "staging" } });
  const good = await event(j.id, time(12), "PROVIDER_HANDOFF_STARTED", { searchHistoryId: s.id, redirectLogId: exact.id });
  const old = await event(j.id, time(12, 61), "PROVIDER_HANDOFF_STARTED", { redirectLogId: legacy.id });
  await event(j.id, time(12), "PROVIDER_HANDOFF_STARTED", { redirectLogId: conflicting.id });
  await event(j.id, time(12), "PROVIDER_HANDOFF_STARTED", { searchHistoryId: s.id, redirectLogId: mismatched.id });
  await event(j.id, time(12), "PROVIDER_HANDOFF_STARTED", { searchHistoryId: s.id, redirectLogId: missing.id });
  const detail = ok(await service.detail(j.id, window(12)));
  assert.deepEqual(detail.events.map(e => e.id), [good.id, old.id]);
  assert.deepEqual(detail.events.map(e => e.handoff!.searchCorrelation), ["exact", "unavailable"]);
  assert.deepEqual(ok(await service.summary(window(12))).handoffCorrelation, { exactEvents: 1, uncorrelatedEvents: 1 });
});


test("referral totals and paginated details agree for Essential, consented and conflicting handoff evidence", async () => {
  const start = new Date("2026-11-03T08:00:00.000Z");
  const end = new Date("2026-11-03T18:00:00.000Z");
  const at = new Date(+start + 60_000);
  const accountOwner = await account();
  const otherOwner = await account();
  const consented = await visitor(accountOwner.id);
  const consentedJourney = await journey(consented.id, start);
  const guestSession = randomUUID();
  const registeredSession = randomUUID();
  const consentedSession = randomUUID();
  const guestSearch = await search(null, start, { type: "CAR", query: { environment: "staging", operationalSessionId: guestSession } });
  const registeredSearch = await search(null, start, { userId: accountOwner.id, query: { environment: "staging", operationalSessionId: registeredSession } });
  const consentedSearch = await search(consented.id, start, {
    query: { environment: "staging", operationalSessionId: consentedSession, applicationSource: "IOS" },
  });
  const secondConsentedSearch = await search(consented.id, start, { query: { environment: "staging", applicationSource: "ANDROID" } });
  const exactGuest = await redirect(null, start, {
    type: "CAR", provider: "Example cars", metadata: { environment: "staging", operationalSessionId: guestSession, operationalRequestId: guestSearch.requestId },
  });
  const exactRegistered = await redirect(null, at, {
    userId: accountOwner.id, userType: "user",
    metadata: { environment: "staging", operationalSessionId: registeredSession, operationalRequestId: registeredSearch.requestId },
  });
  const exactConsented = await redirect(consented.id, at, { metadata: { environment: "staging", requestId: consentedSearch.requestId } });
  await event(consentedJourney.id, at, "PROVIDER_HANDOFF_STARTED", { searchHistoryId: consentedSearch.id, redirectLogId: exactConsented.id });
  await event(consentedJourney.id, at, "RESULTS_VIEWED", { searchHistoryId: consentedSearch.id });
  const exactAfterSignIn = await redirect(consented.id, at, {
    userId: accountOwner.id, userType: "user", metadata: { environment: "staging", requestId: consentedSearch.requestId },
  });
  await event(consentedJourney.id, at, "PROVIDER_HANDOFF_STARTED", { searchHistoryId: consentedSearch.id, redirectLogId: exactAfterSignIn.id });
  const exactOperationalOnly = await redirect(consented.id, at, {
    metadata: { environment: "staging", operationalSessionId: consentedSession, operationalRequestId: consentedSearch.requestId },
  });
  await event(consentedJourney.id, at, "PROVIDER_HANDOFF_STARTED", { redirectLogId: exactOperationalOnly.id });

  const wrongAccount = await redirect(null, at, {
    userId: otherOwner.id, userType: "user",
    metadata: { environment: "staging", operationalSessionId: registeredSession, operationalRequestId: registeredSearch.requestId },
  });
  const wrongSession = await redirect(null, at, {
    type: "CAR", provider: "Example cars", metadata: { environment: "staging", operationalSessionId: randomUUID(), operationalRequestId: guestSearch.requestId },
  });
  const wrongLegacySession = await redirect(null, at, {
    userId: accountOwner.id, userType: "user",
    metadata: { environment: "staging", operationalSessionId: randomUUID(), requestId: registeredSearch.requestId },
  });
  const conflictingRequests = await redirect(null, at, {
    userId: accountOwner.id, userType: "user",
    metadata: { environment: "staging", operationalSessionId: registeredSession, operationalRequestId: registeredSearch.requestId, requestId: guestSearch.requestId },
  });
  const conflictingEvent = await redirect(consented.id, at, { metadata: { environment: "staging", requestId: consentedSearch.requestId } });
  const rejectedEvent = await event(consentedJourney.id, at, "PROVIDER_HANDOFF_STARTED", {
    searchHistoryId: secondConsentedSearch.id, redirectLogId: conflictingEvent.id,
  });
  const foreignEvent = await redirect(consented.id, at, { metadata: { environment: "staging" } });
  await event(consentedJourney.id, at, "PROVIDER_HANDOFF_STARTED", { searchHistoryId: guestSearch.id, redirectLogId: foreignEvent.id });

  await redirect(null, end, { metadata: { environment: "staging" } });
  await redirect(null, new Date(+start - 1), { metadata: { environment: "staging" } });
  await redirect(null, at, {
    type: "CAR", provider: "Example cars", metadata: { environment: "production", operationalSessionId: guestSession, operationalRequestId: guestSearch.requestId },
  });

  const referral = createReferralAttributionService(() => db, () => end);
  const summary = await referral.getSummary(1, "staging", "today", "America/Los_Angeles");
  assert.equal(summary.dataAvailable, true);
  assert.deepEqual(summary.window, { start: start.toISOString(), end: end.toISOString(), days: 1 });
  assert.deepEqual(summary.handoffs, { total: 11, linkedToSearch: 5, notLinkedToSearch: 6 });
  assert.deepEqual(summary.providers.map(provider => [provider.product, provider.handoffs]), [["hotel", 9], ["car", 2]]);

  const handoffs = createAdminOperationalReadService({ authorize: async () => true, database: () => db, environment: () => "staging" });
  const filters = { environment: "staging", from: start.toISOString(), to: end.toISOString(), limit: "1" };
  const links = new Map([
    [exactGuest.id, guestSearch.id], [exactRegistered.id, registeredSearch.id],
    [exactConsented.id, consentedSearch.id], [exactAfterSignIn.id, consentedSearch.id],
    [exactOperationalOnly.id, consentedSearch.id],
  ]);
  const reasons: Record<string, string> = {
    [conflictingRequests.id]: "conflicting_evidence",
    [conflictingEvent.id]: "conflicting_evidence",
    [foreignEvent.id]: "missing_search_reference",
  };
  async function ids(correlation: "exact" | "unavailable", additionalFilters: Record<string, string> = {}) {
    const params = new URLSearchParams({ ...filters, ...additionalFilters, correlation });
    const records: string[] = [];
    do {
      const page = await handoffs.handoffs.list(params);
      assert.equal(page.status, "ok");
      if (page.status !== "ok") return records;
      for (const item of page.data.items) {
        const expectedCorrelation = correlation === "exact" ? { kind: correlation, searchHistoryId: links.get(item.id) }
          : { kind: correlation, searchHistoryId: null, reason: reasons[item.id] ?? "unknown" };
        assert.deepEqual(item.searchCorrelation, expectedCorrelation);
        const detail = await handoffs.handoffs.detail(item.id, new URLSearchParams({ environment: filters.environment }));
        assert.equal(detail.status, "ok");
        if (detail.status === "ok") assert.deepEqual(detail.data.searchCorrelation, expectedCorrelation);
        records.push(item.id);
      }
      if (!page.data.nextCursor) return records;
      params.set("cursor", page.data.nextCursor);
    } while (records.length < summary.handoffs.total);
    throw new Error("The pagination cursor failed to advance");
  }

  assert.deepEqual(new Set(await ids("exact")), new Set(links.keys()));
  assert.deepEqual(new Set(await ids("unavailable")), new Set([wrongAccount.id, wrongSession.id, wrongLegacySession.id, conflictingRequests.id, conflictingEvent.id, foreignEvent.id]));
  assert.deepEqual(await ids("unavailable", { product: "CAR", provider: "example cars" }), [wrongSession.id]);
  assert.deepEqual((await db.$queryRaw<{ total: bigint; linkedToSearch: bigint }[]>(handoffAttributionGroupsSql({
    ...filters, environment: "staging", product: "CAR", provider: "example cars",
  }))).map(({ total, linkedToSearch }) => ({ total, linkedToSearch })), [{ total: BigInt(2), linkedToSearch: BigInt(1) }]);
  assert.deepEqual((await referral.getSummary(1, "production", "today", "America/Los_Angeles")).handoffs,
    { total: 1, linkedToSearch: 0, notLinkedToSearch: 1 });
  const searchHandoffs = [exactConsented.id, exactAfterSignIn.id, exactOperationalOnly.id].sort();
  const searchPage = await db.$queryRaw<{ id: string }[]>(handoffEvidenceForSearchSql(consentedSearch, "staging", { at: at.toISOString(), id: null, includeAt: true }, 1));
  assert.deepEqual(searchPage.map(row => row.id), searchHandoffs.slice(0, 2));
  const nextSearchPage = await db.$queryRaw<{ id: string }[]>(handoffEvidenceForSearchSql(consentedSearch, "staging", { at: at.toISOString(), id: searchHandoffs[0] }, 1));
  assert.deepEqual(nextSearchPage.map(row => row.id), searchHandoffs.slice(1));
  assert.equal(consentedSearch.userId, null);

  const { loadAdminIdentityActivity } = identityActivityReader();
  const activity = await loadAdminIdentityActivity("user", accountOwner.id, {
    tab: "handoffs", stage: "PROVIDER_HANDOFF_STARTED", product: "all", from: filters.from, to: filters.to,
    q: "", interface: "customer",
  });
  assert.equal(activity.status, "ok");
  if (activity.status !== "ok") return;
  const retained = activity.data.events.filter(row => row.redirectLogId === conflictingEvent.id);
  assert.equal(retained.length, 1);
  assert.equal(retained[0].id, "j-" + rejectedEvent.id);
  assert.equal(retained[0].label, "Provider handoff started");
  assert.equal(retained[0].provider, conflictingEvent.provider);
  assert.deepEqual(retained[0].at, at);
  assert.equal(retained[0].searchHistoryId, null);
  assert.equal(retained[0].platform, null);
  assert.equal(retained[0].searchOutcome, undefined);
  assert.equal(retained[0].originalSearchIdentity, undefined);
  assert.equal(retained[0].resultCount, null);
  assert.equal(activity.data.events.find(row => row.redirectLogId === exactAfterSignIn.id)?.searchHistoryId, consentedSearch.id);
  const fromOperationalEvidence = activity.data.events.find(row => row.redirectLogId === exactOperationalOnly.id);
  assert.equal(fromOperationalEvidence?.searchHistoryId, consentedSearch.id);
  assert.equal(fromOperationalEvidence?.platform, null);
  assert.equal(fromOperationalEvidence?.resultCount, null);
  assert.equal(fromOperationalEvidence?.originalSearchIdentity, undefined);
  assert.equal(activity.data.summary.providerHandoffs, 8);
  assert.equal(activity.data.summary.providerHandoffs, activity.data.events.length);
});

test("Provider Handoffs PostgreSQL reads classify operational guests and link only the original verified search", async () => {
  const handoffs = createAdminOperationalReadService({
    authorize: async () => true, database: () => db, environment: () => "staging",
  });
  const sessionId = randomUUID();
  const requestId = randomUUID();
  const at = time(14);
  const original = await search(null, at, {
    requestId, query: { environment: "staging", operationalSessionId: sessionId },
  });
  const linked = await redirect(null, new Date(+at + 60_000), {
    metadata: { environment: "staging", operationalSessionId: sessionId, requestId },
  });
  const noEvidence = await redirect(null, new Date(+at + 120_000), {
    metadata: { environment: "staging" },
  });
  const wrongSession = await redirect(null, new Date(+at + 180_000), {
    metadata: { environment: "staging", operationalSessionId: randomUUID(), requestId },
  });
  const wrongProduct = await redirect(null, new Date(+at + 240_000), {
    type: "FLIGHT", metadata: { environment: "staging", operationalSessionId: sessionId, requestId },
  });
  const malformed = await redirect(null, new Date(+at + 300_000), {
    metadata: { environment: "staging", operationalSessionId: "invalid-session", requestId },
  });
  const otherEnv = await redirect(null, new Date(+at + 360_000), {
    metadata: { environment: "production", operationalSessionId: sessionId, requestId },
  });

  const scoped = new URLSearchParams({ environment: "staging", ...window(14) });
  scoped.set("identity", "guest");
  scoped.set("correlation", "exact");
  const exact = await handoffs.handoffs.list(scoped);
  assert.equal(exact.status, "ok");
  if (exact.status !== "ok") return;
  assert.deepEqual(exact.data.items.map(item => item.id), [linked.id]);
  assert.deepEqual(exact.data.items[0].identity, {
    kind: "guest", userId: null, visitorId: null, guestId: sessionId,
    activity: { kind: "guest", id: sessionId },
  });
  assert.deepEqual(exact.data.items[0].searchCorrelation, { kind: "exact", searchHistoryId: original.id });
  assert.equal(await db.journeyEvent.count({ where: { redirectLogId: linked.id } }), 0,
    "exact operational correlation never needs an optional visitor journey");

  scoped.set("correlation", "unavailable");
  const unmatched = await handoffs.handoffs.list(scoped);
  assert.equal(unmatched.status, "ok");
  if (unmatched.status !== "ok") return;
  assert.deepEqual(new Set(unmatched.data.items.map(item => item.id)), new Set([wrongSession.id, wrongProduct.id]));
  assert.ok(unmatched.data.items.every(item => item.identity.kind === "guest" && item.searchCorrelation.searchHistoryId === null));

  scoped.set("identity", "unattributed");
  const unknown = await handoffs.handoffs.list(scoped);
  assert.equal(unknown.status, "ok");
  if (unknown.status !== "ok") return;
  assert.deepEqual(new Set(unknown.data.items.map(item => item.id)), new Set([noEvidence.id, malformed.id]));
  assert.ok(unknown.data.items.every(item => item.identity.kind === "unattributed"));
  assert.ok(!unknown.data.items.some(item => item.id === linked.id || item.id === otherEnv.id));

  const detail = await handoffs.handoffs.detail(linked.id, new URLSearchParams("environment=staging"));
  assert.equal(detail.status, "ok");
  if (detail.status !== "ok") return;
  assert.deepEqual(detail.data.searchCorrelation, exact.data.items[0].searchCorrelation);
  assert.equal(detail.data.identity.kind, "guest");
  assert.doesNotMatch(JSON.stringify(detail.data), /operationalSessionId|requestId|destinationUrl/);
  assert.equal((await handoffs.handoffs.detail(otherEnv.id, new URLSearchParams("environment=staging"))).status, "not_found");
});

test("verified result bindings reconcile delayed history, identity transitions and conflicting evidence across Admin reads", async () => {
  const at = time(23);
  const bounds = window(23);
  const handoffs = createAdminOperationalReadService({ authorize: async () => true, database: () => db, environment: () => "staging" });
  const originalAccount = await account();
  const otherAccount = await account();
  const originalVisitor = await visitor(originalAccount.id);
  const newVisitor = await visitor(originalAccount.id);
  const originalSession = randomUUID();
  const renewedSession = randomUUID();
  const registeredRequest = randomUUID();
  const registeredBinding = randomUUID();
  const source = (operationalRequestId: string, bindingId: string, owner: string) => ({
    environment: "staging", operationalRequestId, operationalSessionId: renewedSession,
    verifiedSearchResult: { version: 1, bindingId, owner },
  });
  const registered = source(registeredRequest, registeredBinding, "registered");
  const delayed = await redirect(null, at, { userId: originalAccount.id, userType: "user", metadata: {
    ...registered, correlationReason: "search_persistence_pending",
  } });
  const environment = new URLSearchParams({ environment: "staging" });
  const before = await handoffs.handoffs.detail(delayed.id, environment);
  assert.equal(before.status, "ok");
  if (before.status === "ok") assert.deepEqual(before.data.searchCorrelation, {
    kind: "unavailable", searchHistoryId: null, reason: "search_record_unavailable",
  });

  const original = await search(originalVisitor.id, time(23, 61), {
    userId: originalAccount.id, requestId: registeredRequest, origin: "LOS", destination: "LHR",
    query: { environment: "staging", handoffBindingId: registeredBinding, operationalSessionId: originalSession },
  });
  const newerIdenticalRoute = await search(originalVisitor.id, time(23, 62), {
    userId: originalAccount.id, origin: "LOS", destination: "LHR",
    query: { environment: "staging", handoffBindingId: randomUUID(), operationalSessionId: renewedSession },
  });
  const earlierVisitorConflict = await redirect(newVisitor.id, at, { userId: originalAccount.id, userType: "user", metadata: registered });
  assert.deepEqual(await db.$queryRaw(handoffEvidenceForActivitySql([earlierVisitorConflict.id], "staging")), [{
    id: earlierVisitorConflict.id, searchHistoryId: null,
  }], "two differing currently consented visitors do not grant access");
  const withdrawnAt = time(23, 63);
  await db.visitor.update({ where: { id: originalVisitor.id }, data: { consentStatus: "WITHDRAWN", trackingDisabledAt: withdrawnAt } });
  const afterRegrant = await redirect(newVisitor.id, time(23, 64), { userId: originalAccount.id, userType: "user", metadata: registered });
  const delayedRecording = await redirect(newVisitor.id, time(23, 64), { userId: originalAccount.id, userType: "user", metadata: {
    ...registered, verifiedSearchResult: { ...registered.verifiedSearchResult, acceptedAtMs: at.getTime() },
  } });
  assert.deepEqual(await db.$queryRaw(handoffEvidenceForActivitySql([earlierVisitorConflict.id], "staging")), [{
    id: earlierVisitorConflict.id, searchHistoryId: null,
  }], "later Analytics withdrawal does not change an earlier visitor mismatch");
  assert.deepEqual(await db.$queryRaw(handoffEvidenceForActivitySql([delayedRecording.id], "staging")), [{
    id: delayedRecording.id, searchHistoryId: null,
  }], "withdrawal after acceptance does not allow a different visitor when the handoff row is written later");

  const guestBinding = randomUUID();
  const guest = await search(null, at, { type: "CAR", query: { environment: "staging", handoffBindingId: guestBinding } });
  const guestSource = source(guest.requestId!, guestBinding, "guest-to-registered");
  const signedIn = await redirect(null, at, { type: "CAR", userId: originalAccount.id, userType: "user", metadata: guestSource });
  const afterGuestExpiry = await redirect(null, at, { type: "CAR", metadata: {
    environment: "staging", operationalRequestId: guest.requestId,
    verifiedSearchResult: { version: 1, bindingId: guestBinding, owner: "guest" },
  } });
  const denied: Array<Partial<Prisma.RedirectLogUncheckedCreateInput>> = [
    { userId: otherAccount.id, metadata: registered },
    { userId: originalAccount.id, type: "FLIGHT", metadata: registered },
    { userId: originalAccount.id, metadata: { ...registered, requestId: newerIdenticalRoute.requestId } },
    { userId: originalAccount.id, metadata: { ...registered, verifiedSearchResult: { version: 2, bindingId: registeredBinding, owner: "registered" },
      operationalSessionId: originalSession } },
    { userId: originalAccount.id, metadata: { ...registered, verifiedSearchResult: { version: 1, bindingId: randomUUID(), owner: "registered" } } },
    { userId: originalAccount.id, metadata: source(newerIdenticalRoute.requestId!, registeredBinding, "registered") },
    { userId: originalAccount.id, metadata: { ...registered, correlationReason: "identity_mismatch" } },
    { userId: originalAccount.id, metadata: { ...registered, correlationReason: "conflicting_evidence" } },
    { userId: originalAccount.id, type: "CAR", metadata: source(guest.requestId!, guestBinding, "guest") },
    { type: "CAR", metadata: guestSource },
    { userId: originalAccount.id, metadata: { ...registered, environment: "production" } },
  ];
  const invalid = await Promise.all(denied.map(data => redirect(null, at, data)));
  const conflict = await redirect(newVisitor.id, time(23, 65), { userId: originalAccount.id, userType: "user", metadata: registered });
  const currentJourney = await journey(newVisitor.id, at);
  await event(currentJourney.id, at, "PROVIDER_HANDOFF_STARTED", {
    redirectLogId: conflict.id, searchHistoryId: newerIdenticalRoute.id, provider: conflict.provider,
  });

  const exact = new Map([[delayed.id, original.id], [afterRegrant.id, original.id], [signedIn.id, guest.id], [afterGuestExpiry.id, guest.id]]);
  const list = await handoffs.handoffs.list(new URLSearchParams({ ...bounds, environment: "staging", limit: "100" }));
  assert.equal(list.status, "ok");
  if (list.status !== "ok") return;
  const unavailable = denied.length + 2;
  assert.equal(list.data.items.length, unavailable + exact.size, "the other environment is outside the list");
  for (const item of list.data.items) {
    assert.equal(item.searchCorrelation.searchHistoryId, exact.get(item.id) ?? null);
    const detail = await handoffs.handoffs.detail(item.id, environment);
    assert.equal(detail.status, "ok");
    if (detail.status === "ok") assert.deepEqual(detail.data.searchCorrelation, item.searchCorrelation);
    assert.ok(!JSON.stringify(item).includes(registeredRequest) && !JSON.stringify(item).includes(registeredBinding), "only the verified Search History ID is shown");
  }
  assert.deepEqual(list.data.items.find(item => item.id === conflict.id)?.searchCorrelation,
    { kind: "unavailable", searchHistoryId: null, reason: "conflicting_evidence" });
  assert.deepEqual(list.data.items.find(item => item.id === delayed.id)?.searchCorrelation,
    { kind: "exact", searchHistoryId: original.id });
  assert.equal(guest.userId, null, "linking a registered handoff preserves the original guest search identity");
  const guestList = await handoffs.handoffs.list(new URLSearchParams({ ...bounds, environment: "staging", identity: "guest", correlation: "exact" }));
  assert.equal(guestList.status, "ok");
  if (guestList.status === "ok") assert.deepEqual(guestList.data.items.map(item => [item.id, item.identity]), [[
    afterGuestExpiry.id, { kind: "guest", userId: null, visitorId: null },
  ]], "the result-specific proof confirms a guest without inventing an activity identity");

  const summary = await createReferralAttributionService(() => db, () => new Date(bounds.to)).getSummary(1, "staging");
  assert.deepEqual(summary.handoffs, { total: unavailable + exact.size, linkedToSearch: exact.size, notLinkedToSearch: unavailable });
  const scoped = await db.$queryRaw<Array<{ id: string }>>(handoffEvidenceForSearchSql(original, "staging", null, 100));
  assert.deepEqual(new Set(scoped.map(row => row.id)), new Set([delayed.id, afterRegrant.id]));
  for (const includeCanonical of [true, false]) {
    const activity = await db.$queryRaw<Array<{ id: string; searchHistoryId: string | null }>>(
      handoffEvidenceForActivitySql([...exact.keys(), ...invalid.map(row => row.id), conflict.id, earlierVisitorConflict.id, delayedRecording.id], "staging", includeCanonical),
    );
    assert.deepEqual(new Map(activity.filter(row => row.searchHistoryId).map(row => [row.id, row.searchHistoryId])), exact);
  }
});

test("a real missing-table outage is unavailable and does not masquerade as an empty cohort", async () => {
  await db.$executeRaw`ALTER TABLE "JourneyEvent" RENAME TO "AdminJourneyOutageFixture"`;
  try {
    assert.deepEqual(await service.list(window(13)), { status: "unavailable" });
    assert.deepEqual(await service.detail("missing-journey", window(13)), { status: "unavailable" });
    assert.deepEqual(await service.summary(window(13)), { status: "unavailable" });
  } finally {
    await db.$executeRaw`ALTER TABLE "AdminJourneyOutageFixture" RENAME TO "JourneyEvent"`;
  }
  assert.deepEqual(ok(await service.list(window(13))).items, []);
});

test("Search Activity PostgreSQL pages, totals and details use the same platform and identity classification", async () => {
  const { searchActivity, searches } = createAdminOperationalReadService({
    authorize: async () => true, database: () => db, environment: () => "staging",
  });
  const owner = await account();
  const at = time(15);
  const environment = "staging";
  const name = declaredSearchCrawler("Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X) Chrome/131.0 Mobile Safari/537.36 (compatible; Googlebot/2.1)");
  assert.equal(name, "GOOGLEBOT");
  const botQuery = { environment, applicationSource: "BOT", ...searchCrawlerMetadata({ name, evidence: "DECLARED_USER_AGENT" }) };
  const bot = await search(null, at, { id: "activity-0004", query: botQuery });
  const website = await search(null, at, {
    id: "activity-0003", query: { environment, applicationSource: "WEB" }, userId: owner.id,
  });
  const android = await search(null, at, {
    id: "activity-0002", query: { environment, applicationSource: "ANDROID" }, status: "PARTIAL",
  });
  const history = await search(null, at, {
    id: "activity-0001", query: { environment }, status: "FAILED", resultCount: 0,
  });
  await search(null, at, { id: "activity-0005", query: botQuery, countAsSearch: false });
  await db.apiProviderLog.create({ data: {
    provider: "Example provider", service: "hotel-search", status: "SUCCESS",
    metadata: { environment, requestId: website.requestId }, createdAt: at,
  } });

  const params = new URLSearchParams({ environment, ...window(15), limit: "2" });
  const first = ok(await searchActivity.list(params));
  assert.ok(first.nextCursor);
  assert.deepEqual(first.items.map(item => item.id), [bot.id, website.id]);
  const continuation = new URLSearchParams(params);
  continuation.set("cursor", first.nextCursor);
  const next = ok(await searchActivity.list(continuation));
  assert.deepEqual(next.items.map(item => item.id), [android.id, history.id]);
  assert.equal(next.nextCursor, null);
  assert.equal((await searches.list(continuation)).status, "invalid");
  continuation.set("identity", "bot");
  assert.equal((await searchActivity.list(continuation)).status, "invalid");

  const totals = ok(await searchActivity.summary(params));
  assert.deepEqual([totals.total, totals.success, totals.partial, totals.failed], [4, 2, 1, 1]);
  const all = [...first.items, ...next.items];
  assert.deepEqual(all.map(item => [item.identity.kind, item.applicationSource]), [
    ["bot", "BOT"], ["registered", "WEB"], ["guest", "ANDROID"], ["guest", "UNKNOWN"],
  ]);
  for (const [index, item] of all.entries()) {
    const detail = ok(await searchActivity.detail(item.id, new URLSearchParams({ environment })));
    assert.deepEqual(detail.identity, item.identity);
    assert.equal(detail.applicationSource, item.applicationSource);
    assert.equal(detail.status, item.status);
    assert.equal(detail.resultCount, item.resultCount);
    assert.deepEqual(detail.searcher.activity, index === 1 ? { kind: "user", id: owner.id } : null);
    assert.deepEqual(detail.crawler, index === 0 ? { name: "GOOGLEBOT", evidence: "DECLARED_USER_AGENT" } : null);
  }

  const cohorts: [string, string[]][] = [
    ["identity=bot", [bot.id]],
    ["applicationSource=WEB", [website.id]],
    ["applicationSource=ANDROID", [android.id]],
    ["applicationSource=IOS", []],
    ["applicationSource=UNKNOWN", [history.id]],
    ["identity=bot&applicationSource=WEB", []],
    ["identity=bot&applicationSource=ANDROID", []],
    ["identity=registered&provider=Example+provider&product=HOTEL&status=SUCCESS", [website.id]],
    ["identity=guest", [android.id, history.id]],
  ];
  for (const [filters, expected] of cohorts) {
    const query = new URLSearchParams(`${params}&${filters}`);
    assert.deepEqual(ok(await searchActivity.list(query)).items.map(item => item.id), expected, filters);
    assert.equal(ok(await searchActivity.summary(query)).total, expected.length, filters);
  }
  const legacy = ok(await searches.list(new URLSearchParams({ environment, ...window(15) })));
  assert.deepEqual(legacy.items.map(item => item.identity.kind), ["unattributed", "registered", "unattributed", "unattributed"]);
});

test("Search Activity gives legacy verified crawlers identity precedence and recognizes anonymous iOS searches", async () => {
  const { searchActivity } = createAdminOperationalReadService({
    authorize: async () => true, database: () => db, environment: () => "staging",
  });
  const owner = await account();
  const at = time(16);
  const environment = "staging";
  const bot = await search(null, at, {
    userId: owner.id, query: { environment, applicationSource: "BOT", verifiedCrawler: "GOOGLEBOT" },
  });
  const ios = await search(null, at, { query: { environment, applicationSource: "IOS" } });
  const query = new URLSearchParams({ environment, ...window(16), identity: "registered" });
  assert.equal(ok(await searchActivity.summary(query)).total, 0);
  assert.deepEqual(ok(await searchActivity.list(query)).items, []);
  query.set("identity", "guest");
  query.set("applicationSource", "IOS");
  assert.deepEqual(ok(await searchActivity.list(query)).items.map(item => item.id), [ios.id]);
  assert.equal(ok(await searchActivity.summary(query)).total, 1);
  const detail = ok(await searchActivity.detail(bot.id, new URLSearchParams({ environment })));
  assert.equal(detail.identity.kind, "bot");
  assert.deepEqual(detail.crawler, { name: "GOOGLEBOT", evidence: "VERIFIED_DNS" });
  assert.deepEqual(detail.searcher, { name: null, email: null, activity: null });
});

test("Admin operational activity evidence links exact guest/account searches and rejects mismatched evidence", async () => {
  const at = time(15);
  const accountA = await account();
  const accountB = await account();
  const sessionId = randomUUID();
  const requestId = randomUUID();
  const original = await search(null, at, { userId: accountA.id, requestId, query: { environment: "staging", operationalSessionId: sessionId } });
  const guestRequestId = randomUUID();
  const guest = await search(null, at, { requestId: guestRequestId, query: { environment: "staging", operationalSessionId: sessionId } });
  const foreignRequestId = randomUUID();
  await search(null, at, { userId: accountA.id, requestId: foreignRequestId, query: { environment: "production", operationalSessionId: sessionId } });
  const reference = { environment: "staging", operationalRequestId: requestId, operationalSessionId: sessionId };
  const cases = [
    { data: { userId: accountA.id, metadata: reference }, expected: original.id },
    { data: { metadata: { ...reference, operationalRequestId: guestRequestId } }, expected: guest.id },
    { data: { userId: accountB.id, metadata: reference }, expected: null },
    { data: { metadata: reference }, expected: null },
    { data: { userId: accountA.id, metadata: { ...reference, operationalSessionId: randomUUID() } }, expected: null },
    { data: { userId: accountA.id, metadata: { ...reference, operationalSessionId: "invalid-session" } }, expected: null },
    { data: { userId: accountA.id, type: "FLIGHT" as const, metadata: reference }, expected: null },
    { data: { userId: accountA.id, metadata: { ...reference, operationalRequestId: foreignRequestId } }, expected: null },
    { data: { userId: accountA.id, metadata: { environment: "staging", operationalRequestId: requestId } }, expected: null },
    { data: { userId: accountA.id, metadata: { ...reference, operationalRequestId: randomUUID(), requestId } }, expected: null },
  ];
  for (const { data, expected } of cases) {
    const receipt = await redirect(null, new Date(+at + 60_000), data);
    const links = await db.$queryRaw<Array<{ id: string; searchHistoryId: string | null }>>(handoffEvidenceForActivitySql([receipt.id], "staging"));
    assert.deepEqual(links, [{ id: receipt.id, searchHistoryId: expected }]);
    assert.equal(await db.journeyEvent.count({ where: { redirectLogId: receipt.id } }), 0);
  }
});

test("PostgreSQL Essential account audits remain exactly once after canonical journey withdrawal", async () => {
  const { loadAdminIdentityActivity } = identityActivityReader();
  const owner = await account();
  const other = await account();
  const linked = await visitor(owner.id);
  const foreignVisitor = await visitor(other.id);
  const at = time(17);
  const j = await journey(linked.id, at);
  const ownSearch = await search(linked.id, at, { userId: owner.id });
  const anchor = await event(j.id, at, "SEARCH_COMPLETED", { searchHistoryId: ownSearch.id });
  const foreignSearch = await search(foreignVisitor.id, at, { userId: other.id });
  const actions = [
    { type: "SAVE", name: "saved_item_confirmed", stage: "RESULT_SAVED", prefix: "saved-audit:" },
    { type: "SAVE", name: "saved_item_removed", stage: "RESULT_UNSAVED", prefix: "saved-audit:" },
    { type: "ALERT_CREATED", name: "price_alert_created", stage: "PRICE_ALERT_CREATED", prefix: "price-alert:" },
  ] as const;
  const audits: string[] = [];
  const canonical: string[] = [];
  for (const cohort of [
    { userId: owner.id, searchId: ownSearch.id, environment: "staging", eligible: true },
    // Even a canonical row attached to the owner's journey cannot expose a
    // foreign account's source or let its audit purpose act as authorization.
    { userId: other.id, searchId: foreignSearch.id, environment: "staging", eligible: false },
    { userId: owner.id, searchId: ownSearch.id, environment: "production", eligible: false },
  ]) {
    for (const action of actions) {
      const metadata = { environment: cohort.environment, product: "HOTEL", applicationSource: "WEB",
        recordPurpose: "essential_account_audit", outcome: "confirmed",
        linkedJourneyId: j.id, linkedSearchHistoryId: cohort.searchId };
      const audit = await db.analyticsEvent.create({ data: {
        userId: cohort.userId, visitorId: null, type: action.type, name: action.name, metadata, createdAt: at,
      } });
      const linkedEvent = await db.journeyEvent.create({ data: {
        journeyId: j.id, searchHistoryId: cohort.searchId, type: action.stage,
        eventKey: action.prefix + audit.id, product: "HOTEL", createdAt: at,
        metadata: { environment: cohort.environment, action: action.name },
      } });
      if (cohort.eligible) { audits.push(audit.id); canonical.push(linkedEvent.id); }
    }
  }
  const verifiedAlerts: { id: string; stage: AdminJourneyEvent["type"]; platform: AdminJourneyEvent["alertActionPlatform"] }[] = [];
  for (const [name, stage, applicationSource, platform] of [
    ["price_alert_created", "PRICE_ALERT_CREATED", "ANDROID", "Android app"],
    ["price_alert_paused", "PRICE_ALERT_PAUSED", "IOS", "iOS app"],
    ["price_alert_reactivated", "PRICE_ALERT_REACTIVATED", "WEB", "Desktop web (reported)"],
    ["price_alert_deleted", "PRICE_ALERT_DELETED", "WEB", "Mobile web (reported)"],
  ] as const) {
    const alertId = "exact-alert";
    const audit = await db.analyticsEvent.create({ data: {
      id: randomUUID(), userId: owner.id, type: "ALERT_CREATED", name, createdAt: at,
      metadata: { environment: "staging", alertId, product: "HOTEL", mode: "TARGET", applicationSource, platform,
        recordPurpose: "essential_account_audit", outcome: "confirmed" },
    } });
    const linkedEvent = await event(j.id, at, stage, {
      searchHistoryId: ownSearch.id, eventKey: "price-alert:" + audit.id,
      metadata: { environment: "staging", alertId, auditEventId: audit.id, action: name, requestId: ownSearch.requestId,
        recordPurpose: "optional_analytics", interface: "customer", originalIdentity: "registered", applicationSource, platform },
    });
    audits.push(audit.id);
    canonical.push(linkedEvent.id);
    verifiedAlerts.push({ id: linkedEvent.id, stage, platform });
  }
  const independent = await db.analyticsEvent.create({ data: {
    id: randomUUID(), userId: owner.id, type: "ALERT_CREATED", name: "price_alert_paused", createdAt: at,
    metadata: { environment: "staging", alertId: "independent-alert", product: "HOTEL", mode: "TARGET",
      applicationSource: "ANDROID", platform: "Android app", recordPurpose: "essential_account_audit", outcome: "confirmed" },
  } });
  const journeyScope = { ...window(17), environment: "staging", identity: "registered", userId: owner.id } as const;
  for (const { events } of [
    ok(await service.detail(j.id, journeyScope)), ok(await service.searchJourneyDetail(ownSearch.id, journeyScope)),
  ]) {
    for (const { id, stage, platform } of verifiedAlerts) {
      const matches: AdminJourneyEvent[] = events.filter(row => row.id === id);
      assert.equal(matches.length, 1);
      assert.equal(matches[0].type, stage);
      assert.equal(matches[0].alertActionPlatform, platform);
      assert.equal(matches[0].search?.id, ownSearch.id);
    }
    assert.ok(events.every(row => row.id !== independent.id));
  }
  const filters: ActivityFilters = { tab: "all", stage: "all", product: "HOTEL", ...window(17), q: "", order: "newest" };
  for (const withdrawn of [false, true]) {
    if (withdrawn) await db.$transaction([
      db.visitor.update({ where: { id: linked.id }, data: { consentStatus: "WITHDRAWN", trackingDisabledAt: at, currentUserId: null } }),
      db.visitorIdentityLink.deleteMany({ where: { visitorId: linked.id } }),
    ]);
    const expected = [withdrawn ? "s-" + ownSearch.id : "j-" + anchor.id, "e-" + independent.id,
      ...(withdrawn ? audits.map(id => "e-" + id) : canonical.map(id => "j-" + id))].sort();
    for (const mode of ["all", "page", "summary"] as const) {
      const result = await loadAdminIdentityActivity("user", owner.id, filters, undefined, mode);
      assert.equal(result.status, "ok", mode + " withdrawn=" + withdrawn);
      if (result.status !== "ok") throw new Error("Essential activity integration read was unavailable");
      assert.deepEqual(result.data.events.map(row => row.id), mode === "summary" ? expected.slice(0, 5) : expected,
        "Stable equal-time ordering and exact ownership");
      assert.equal(result.data.summary.recordedActions, expected.length);
      assert.equal(result.data.summary.searches, 1);
      assert.equal(result.data.nextCursor, null);
      if (mode !== "summary") {
        assert.equal(result.data.events.filter(row => row.stage === "ACCOUNT_ACTIVITY").length, withdrawn ? audits.length + 1 : 1);
        const standalone = result.data.events.filter(row => row.id === "e-" + independent.id);
        assert.equal(standalone.length, 1);
        assert.equal(standalone[0].searchHistoryId, undefined);
        assert.equal(standalone[0].platform, "ANDROID");
      }
    }
  }
  assert.equal((await service.detail(j.id, journeyScope)).status, "not_found");
  assert.equal((await service.searchJourneyDetail(ownSearch.id, journeyScope)).status, "not_found");
  assert.equal(await db.analyticsEvent.count({ where: { id: { in: [...audits, independent.id] }, userId: owner.id, visitorId: null } }), audits.length + 1,
    "Withdrawal retains each original source-owned Essential account audit");
});

test("unified registered activity scopes security audits by viewer, actor, environment and interface", async () => {
  const { loadAdminIdentityActivity } = identityActivityReader();
  const actor = await account({ role: "ADMIN" });
  assert.ok(actor.email);
  const subject = await account();
  const linked = await visitor(actor.id);
  const at = time(19);
  const filters: ActivityFilters = { tab: "all", stage: "all", product: "all", ...window(19), q: "", order: "newest" };
  const draft = { adminUserId: actor.id, adminEmail: actor.email, targetId: subject.id, targetEmail: subject.email,
    targetType: "User", action: "USER_ROLE_UPDATED", createdAt: at };
  const auditIds = [];
  for (let index = 0; index < 22; index++) {
    const row = await db.adminAuditLog.create({ data: { ...draft, metadata: { environment: "staging", payload: "private-audit" } } });
    auditIds.push("a-" + row.id);
  }
  for (const data of [
    { ...draft, metadata: { environment: "production" } },
    { ...draft, metadata: {} },
    { ...draft, metadata: { environment: "staging" }, action: "UNAPPROVED_OPERATION" },
    { ...draft, metadata: { environment: "staging" }, targetType: "UnapprovedTarget" },
    { ...draft, metadata: { environment: "staging" }, adminUserId: null },
  ]) await db.adminAuditLog.create({ data });
  const page = await db.analyticsEvent.create({ data: { userId: actor.id, visitorId: linked.id, type: "PAGE_VIEW", name: "page_viewed", createdAt: at,
    metadata: { environment: "staging", transport: "web", platform: "Desktop web (reported)", pageKey: "home", interface: "customer", originalIdentity: "registered" } } });
  const packageSearch = await search(linked.id, at, { userId: actor.id, type: "PACKAGE", resultCount: 2,
    query: { environment: "staging", applicationSource: "WEB", resultUnit: "component_results" } });
  const packageSubmission = await db.analyticsEvent.create({ data: { userId: actor.id, visitorId: linked.id, type: "SEARCH", name: "package_search_submitted", createdAt: at,
    metadata: { environment: "staging", applicationSource: "WEB", interface: "customer", product: "PACKAGE", recordPurpose: "optional_analytics" } } });
  const unknownDiagnostics = await db.analyticsEvent.create({ data: { userId: actor.id, type: "PROVIDER_FAILURE", name: "provider_diagnostic", createdAt: at,
    metadata: { environment: "staging" } } });
  const customerIds = ["e-" + page.id, "s-" + packageSearch.id, "e-" + packageSubmission.id].sort();
  const authorize = async () => true;
  const denied = await loadAdminIdentityActivity("user", actor.id, filters, undefined, "all", undefined, async () => false);
  const unrestricted = await loadAdminIdentityActivity("user", actor.id, filters, undefined, "all", undefined, authorize);
  const getRows = (result: Awaited<ReturnType<typeof loadAdminIdentityActivity>>) => {
    if (result.status !== "ok") throw new Error("Expected available activity, received " + result.status);
    return result.data;
  };
  assert.deepEqual(getRows(denied).events.map(row => row.id), [...customerIds, "e-" + unknownDiagnostics.id].sort());
  const all = getRows(unrestricted);
  assert.deepEqual(all.events.map(row => row.id), [...auditIds, ...customerIds, "e-" + unknownDiagnostics.id].sort());
  assert.equal(all.summary.recordedActions, 26);
  assert.equal(all.summary.searches, 1);
  assert.equal(all.summary.searchProducts?.packages, 1);
  assert.equal(all.events.find(row => row.id === "s-" + packageSearch.id)?.resultUnit, "component_results");
  const customer = getRows(await loadAdminIdentityActivity("user", actor.id, { ...filters, interface: "customer" }, undefined, "all", undefined, authorize));
  assert.deepEqual(customer.events.map(row => row.id), customerIds);
  assert.equal(customer.summary.recordedActions, 3);
  assert.equal(customer.summary.pagesVisited, 1);
  const submissions = getRows(await loadAdminIdentityActivity("user", actor.id, { ...filters, tab: "searches", stage: "PACKAGE_SEARCH_SUBMITTED", product: "PACKAGE" }));
  assert.deepEqual(submissions.events.map(row => [row.stage, row.label]), [["PACKAGE_SEARCH_SUBMITTED", "Package search submitted"]]);
  assert.equal(submissions.summary.searches, 0);
  const subjectHistory = getRows(await loadAdminIdentityActivity("user", subject.id, filters, undefined, "all", undefined, authorize));
  assert.deepEqual(subjectHistory.events, [], "Admin audit targets never inherit the actor's history");
  const adminFilters = { ...filters, interface: "admin", q: "role" } as const;
  const first = getRows(await loadAdminIdentityActivity("user", actor.id, adminFilters, undefined, "page", undefined, authorize));
  const second = getRows(await loadAdminIdentityActivity("user", actor.id, adminFilters, first.nextCursor!, "page", undefined, authorize));
  assert.ok(first.nextCursor);
  assert.equal(second.nextCursor, null);
  assert.deepEqual([...first.events, ...second.events].map(row => row.id), auditIds.sort());
  assert.equal(first.summary.recordedActions, 22);
  assert.equal(second.summary.recordedActions, 22);
  assert.deepEqual(first.events[0], { id: auditIds[0], at, stage: "ADMIN_SECURITY_AUDIT", interface: "admin", originalIdentity: "administrator",
    outcome: "succeeded", label: "Updated account role", detail: "Administrative security audit" });
  assert.deepEqual(await loadAdminIdentityActivity("user", actor.id, { ...adminFilters, interface: "customer" }, first.nextCursor!, "page", undefined, authorize),
    { status: "invalid_cursor" });
});

test("PostgreSQL unified behavioral history requires the separate current employee viewer policy", async () => {
  const { loadAdminIdentityActivity } = identityActivityReader();
  const actor = await account({ role: "ADMIN" });
  const otherActor = await account({ role: "ADMIN" });
  const viewer = await account({ role: "ADMIN" });
  const linked = await visitor(actor.id);
  const at = time(21, 60);
  let authenticatedViewerId = viewer.id;
  let policyEnabled = true;
  const pageKey = "/admin";
  const sectionKey = "/admin#notifications";
  const policy = createAdminBehavioralPolicy({
    loadPolicy: async () => policyEnabled ? { policyId: "synthetic-employee-approval", environment: "staging", purpose: "admin_workspace_navigation",
      authorizationReference: "synthetic authorization", noticeReference: "synthetic notice", viewerPermission: "synthetic viewer grant",
      retentionPolicyReference: "synthetic retention", deletionPolicyReference: "synthetic deletion", retentionMilliseconds: 120_000,
      startsAt: time(21, 30), expiresAt: time(21, 120), actorUserIds: new Set([actor.id]), viewerUserIds: new Set([viewer.id]),
      destinationKeys: new Set([pageKey, sectionKey]) } : null,
    authenticate: async () => ({ userId: authenticatedViewerId, accountSessionId: "synthetic-viewer-session" }),
    now: () => time(21, 61), environment: () => "staging", secret: () => "synthetic-unused-reader-secret",
  });
  const data = { name: "admin_navigation_observed", type: "PAGE_VIEW" as const, userId: actor.id, createdAt: at,
    metadata: { recordPurpose: "admin_employee_behavior", interface: "admin", originalIdentity: "administrator", transport: "web",
      category: "page_visit", destinationKey: pageKey, platform: "desktop_web", environment: "staging", policyId: "synthetic-employee-approval" } };
  const ids: string[] = [];
  for (let index = 0; index < 21; index++) {
    ids.push("e-" + (await db.analyticsEvent.create({ data })).id);
  }
  const section = await db.analyticsEvent.create({ data: { ...data, metadata: { ...data.metadata, destinationKey: sectionKey,
    category: "section_visit", platform: "mobile_web" } } });
  const audit = await db.adminAuditLog.create({ data: { adminEmail: actor.email ?? "synthetic-admin", adminUserId: actor.id,
    targetType: "User", action: "USER_ROLE_UPDATED", createdAt: at, metadata: { environment: "staging" } } });
  const customer = await db.analyticsEvent.create({ data: { userId: actor.id, visitorId: linked.id, type: "PAGE_VIEW", name: "page_viewed", createdAt: at,
    metadata: { environment: "staging", pageKey: "home", transport: "web", platform: "Desktop web (reported)" } } });
  await db.analyticsEvent.createMany({ data: [
    { ...data, userId: otherActor.id }, { ...data, visitorId: linked.id }, { ...data, createdAt: time(21, 58) },
    { ...data, metadata: { ...data.metadata, environment: "production" } },
    { ...data, metadata: { ...data.metadata, policyId: "other-policy" } },
    { ...data, metadata: { ...data.metadata, destinationKey: "/admin/users" } },
    { ...data, metadata: { ...data.metadata, category: "section_visit" } },
    { ...data, metadata: { ...data.metadata, platform: "unknown" } },
  ] });
  const filters: ActivityFilters = { tab: "all", stage: "all", product: "all", ...window(21), q: "", order: "newest", interface: "admin" };
  const read = async (activityFilters: ActivityFilters, cursor?: string, auditAllowed = false) => {
    const result = await loadAdminIdentityActivity("user", actor.id, activityFilters, cursor, "page", undefined, async () => auditAllowed, policy.viewerScope);
    assert.equal(result.status, "ok");
    if (result.status !== "ok") throw new Error("Unified admin activity unavailable");
    return result.data;
  };
  const first = await read(filters);
  assert.ok(first.nextCursor);
  const second = await read(filters, first.nextCursor!);
  assert.equal(first.summary.recordedActions, 22);
  assert.equal(second.summary.recordedActions, 22);
  assert.deepEqual([...first.events, ...second.events].map(row => row.id), [...ids, "e-" + section.id].sort());
  assert.equal(second.nextCursor, null);
  const pages = await read({ ...filters, tab: "pages", q: "notifications" });
  assert.deepEqual(pages.events, [{ id: "e-" + section.id, at, stage: "ADMIN_NAVIGATION", interface: "admin", originalIdentity: "administrator",
    label: "Admin section opened", detail: sectionKey,
    pageView: { path: sectionKey, previousPath: null, href: null, transport: "web", interface: "admin", platform: "Mobile web" } }]);
  assert.equal(pages.summary.pagesVisited, 0, "The existing customer metric retains its scope");
  const customerOnly = await read({ ...filters, tab: "pages", interface: "customer" }, undefined, true);
  assert.deepEqual(customerOnly.events.map(row => row.id), ["e-" + customer.id]);
  authenticatedViewerId = actor.id;
  assert.deepEqual((await read(filters, undefined, true)).events.map(row => row.id), ["a-" + audit.id]);
  authenticatedViewerId = viewer.id;
  policyEnabled = false;
  assert.deepEqual((await read(filters, undefined, true)).events.map(row => row.id), ["a-" + audit.id]);
});

test("customer page count, offset, keyset, and directory share current consent and exact ownership", async () => {
  const { loadAdminIdentityActivity } = identityActivityReader();
  const actor = await account();
  const other = await account();
  const owned = await visitor(actor.id);
  const otherBrowser = await visitor(other.id);
  const conflicted = await visitor(actor.id);
  await db.visitorIdentityLink.create({ data: { visitorId: conflicted.id, userId: other.id, source: "SIGN_IN" } });
  const at = time(22, 1);
  const data = { userId: actor.id, visitorId: owned.id, type: "PAGE_VIEW" as const, name: "page_viewed", createdAt: at,
    metadata: { environment: "staging", pageKey: "home", transport: "web", platform: "Desktop web (reported)" } };
  const ids = [];
  for (let index = 0; index < 21; index++) ids.push((await db.analyticsEvent.create({ data })).id);
  const guestPage = await db.analyticsEvent.create({ data: { ...data, userId: null } });
  ids.push(guestPage.id);
  await db.analyticsEvent.createMany({ data: [
    { ...data, userId: other.id }, { ...data, visitorId: otherBrowser.id }, { ...data, visitorId: conflicted.id },
    { ...data, metadata: { ...data.metadata, pageKey: "notifications" } },
    { ...data, metadata: { ...data.metadata, environment: "production" } },
  ] });
  const filters: ActivityFilters = { tab: "pages", stage: "all", product: "all", ...window(22), q: "", order: "newest" };
  const read = async (cursor?: string, page?: number) => {
    const result = await loadAdminIdentityActivity("user", actor.id, filters, cursor, "page", page ? { page, platform: "desktop" } : undefined);
    assert.equal(result.status, "ok");
    if (result.status !== "ok") throw new Error("Customer pages unavailable");
    return result.data;
  };
  const offset1 = await read(undefined, 1);
  const offset2 = await read(undefined, 2);
  const empty = await read(undefined, 99);
  for (const result of [offset1, offset2, empty]) assert.equal(result.summary.pagesVisited, 22);
  assert.deepEqual(empty.events, []);
  const exactIds = ids.sort().map(id => "e-" + id);
  assert.deepEqual([...offset1.events, ...offset2.events].map(row => row.id), exactIds);
  assert.equal([...offset1.events, ...offset2.events].find(row => row.id === "e-" + guestPage.id)?.pageView?.originalIdentity, "guest");
  const first = await read();
  assert.ok(first.nextCursor);
  assert.deepEqual([...first.events, ...(await read(first.nextCursor!)).events].map(row => row.id), exactIds);
  const directory = () => db.$queryRaw<Array<{ id: string | null; count: bigint | null; total: bigint }>>(
    historyDirectorySql("pages", { range: "all", page: 1, tab: "registered", platform: "desktop", q: actor.email ?? actor.id }, "staging", now),
  );
  assert.deepEqual((await directory()).map(row => [row.id, row.count, row.total]), [[actor.id, BigInt(22), BigInt(1)]]);
  await db.visitor.update({ where: { id: owned.id }, data: { consentStatus: "WITHDRAWN", trackingDisabledAt: time(22, 2) } });
  assert.equal((await read(undefined, 1)).summary.pagesVisited, 0);
  assert.deepEqual((await directory()).map(row => row.total), [BigInt(0)]);
});

test("unified history shows successful consented account actions without preference values", async () => {
  const { loadAdminIdentityActivity } = identityActivityReader();
  const actor = await account();
  const other = await account();
  const linked = await visitor(actor.id);
  const at = time(18);
  const data = { userId: actor.id, visitorId: linked.id, type: "ACCOUNT_ACTION" as const, name: "profile_details_saved", createdAt: at,
    metadata: { environment: "staging", interface: "customer", originalIdentity: "registered", outcome: "confirmed",
      recordPurpose: "optional_analytics", platform: "Desktop web (reported)", applicationSource: "WEB", privateValue: "private-preference-value" } };
  const event = await db.analyticsEvent.create({ data });
  await db.analyticsEvent.createMany({ data: [
    { ...data, userId: other.id }, { ...data, userId: null }, { ...data, visitorId: null },
    { ...data, name: "unknown_private_action" }, { ...data, metadata: { ...data.metadata, outcome: "pending" } },
    { ...data, metadata: { ...data.metadata, recordPurpose: "essential_account_audit" } },
    { ...data, metadata: { ...data.metadata, environment: "production" } },
  ] });
  const filters: ActivityFilters = { tab: "all", stage: "ACCOUNT_ACTIVITY", product: "all", ...window(18), q: "personal details", interface: "customer" };
  const read = async () => {
    const result = await loadAdminIdentityActivity("user", actor.id, filters);
    assert.equal(result.status, "ok");
    if (result.status !== "ok") throw new Error("Customer account-action activity unavailable");
    return result.data;
  };
  const shown = await read();
  assert.deepEqual(shown.events.map(row => row.id), ["e-" + event.id]);
  assert.equal(shown.events[0].label, "Personal details saved");
  assert.equal(shown.events[0].outcome, "succeeded");
  assert.equal(shown.events[0].reportedActionPlatform, "Desktop web (reported)");
  assert.doesNotMatch(JSON.stringify(shown.events), /private-preference-value|unknown_private_action/);
  await db.visitor.update({ where: { id: linked.id }, data: { consentStatus: "WITHDRAWN", trackingDisabledAt: at } });
  assert.deepEqual((await read()).events, []);
});

async function guestClaimFixture(type: AttributedHandoff["type"] = "flight", countAsSearch = true) {
  const requestId = randomUUID();
  const bindingId = randomUUID();
  const environment = getPublicEnvironment();
  const history = await db.searchHistory.create({ data: {
    requestId, countAsSearch, type: type.toUpperCase() as "FLIGHT" | "HOTEL" | "CAR", resultCount: 2,
    query: { environment, handoffBindingId: bindingId },
  } });
  const requestedAt = Date.now();
  const attempt = (userId: string | null, resultId = randomUUID()): AttributedHandoff => ({
    type, userId, visitorId: null, resultId, provider: "Fixture provider", destinationUrl: "https://provider.example/deal",
    handoffId: randomUUID(), requestedAt, operationalSessionId: randomUUID(), operationalSessionExpiresAtMs: requestedAt + 60_000,
    verifiedSearch: { requestId, bindingId, owner: userId ? "guest-to-registered" : "guest" },
  });
  return { history, attempt, key: { environment, bindingId }, requestId, requestedAt };
}

function replacementGuestAcceptance(attempt: AttributedHandoff): AcceptedTravelHandoff {
  const { requestId, bindingId, owner } = attempt.verifiedSearch!;
  const requestedAtMs = attempt.requestedAt!;
  const scope = randomUUID();
  return { version: 2, requestId, bindingId, owner, requestedAtMs, acceptedAtMs: requestedAtMs + 1,
    environment: getPublicEnvironment(), product: attempt.type, transport: "android",
    selection: { resultId: attempt.resultId, expiresAt: requestedAtMs + 10_000, generation: { id: scope },
      ...(attempt.type === "car" ? { rateId: "rate-1" } : {}) },
    authorization: { scope, expiresAtMs: requestedAtMs + 20_000 },
  };
}

test("guest claim races protect sibling and refreshed offers without counting their search again", async () => {
  const [first, second] = await Promise.all([account(), account()]);
  const store = createProviderHandoffStore(() => db);
  for (const type of ["flight", "hotel", "car"] as const) {
    for (const countAsSearch of [true, false]) {
      const fixture = await guestClaimFixture(type, countAsSearch);
      const anonymous = await store.recordRedirect(fixture.attempt(null));
      assert.equal(anonymous?.searchHistoryId, fixture.history.id);
      assert.equal(await db.handoffSearchOwnerClaim.count({ where: fixture.key }), 0);

      const attempts = [fixture.attempt(first.id), fixture.attempt(second.id)];
      attempts[0].acceptedSearchResult = replacementGuestAcceptance(attempts[0]);
      if (!countAsSearch) attempts[1].acceptedSearchResult = replacementGuestAcceptance(attempts[1]);
      const results = await Promise.all(attempts.map(attempt => store.recordRedirect(attempt)));
      const winner = results.findIndex(result => result?.searchHistoryId === fixture.history.id);
      assert.notEqual(winner, -1);
      assert.equal(results[1 - winner]?.correlation, "unavailable");
      const claim = await db.handoffSearchOwnerClaim.findUniqueOrThrow({
        where: { environment_bindingId: fixture.key }, include: { redirectLog: true },
      });
      assert.equal(claim.redirectLog.id, results[winner]?.id);
      assert.equal(claim.redirectLog.userId, attempts[winner].userId);
      const retry = await store.recordRedirect(attempts[winner]);
      assert.equal(retry?.id, claim.redirectLogId);
      assert.equal(retry?.created, false);
      assert.equal((await store.recordRedirect(fixture.attempt(attempts[winner].userId)))?.searchHistoryId, fixture.history.id);
      assert.equal((await store.recordRedirect(fixture.attempt(attempts[1 - winner].userId)))?.correlation, "unavailable");
      assert.equal((await store.recordRedirect(fixture.attempt(null)))?.correlation, "unavailable");
      assert.equal(await db.handoffSearchOwnerClaim.count({ where: fixture.key }), 1);
      assert.equal(await db.searchHistory.count({ where: { requestId: fixture.requestId, countAsSearch } }), 1);
    }
  }
});

test("legacy ownership survives a missing or expired claim without promoting conflicting history", async () => {
  const [original, different] = await Promise.all([account(), account()]);
  const store = createProviderHandoffStore(() => db);
  const fixture = await guestClaimFixture("hotel");
  const older = new Date(fixture.requestedAt - 61 * 60_000);
  const legacy = {
    userId: original.id, userType: "user", type: "HOTEL" as const,
    metadata: { environment: fixture.key.environment, operationalRequestId: fixture.requestId,
      verifiedSearchResult: { version: 1, bindingId: fixture.key.bindingId, owner: "guest-to-registered" } },
  };
  await redirect(null, older, legacy);
  assert.equal(await db.handoffSearchOwnerClaim.count({ where: fixture.key }), 0);
  assert.equal((await store.recordRedirect(fixture.attempt(different.id)))?.correlation, "unavailable");
  const renewed = fixture.attempt(original.id);
  assert.equal((await store.recordRedirect(renewed))?.searchHistoryId, fixture.history.id);
  await db.$transaction(tx => deleteExpiredHandoffSearchClaims(tx, new Date(renewed.operationalSessionExpiresAtMs!)));
  assert.equal(await db.handoffSearchOwnerClaim.count({ where: fixture.key }), 0);
  assert.equal((await store.recordRedirect(fixture.attempt(different.id)))?.correlation, "unavailable");

  const ambiguous = await guestClaimFixture("hotel");
  await redirect(null, older, { ...legacy, metadata: { ...legacy.metadata, operationalRequestId: ambiguous.requestId,
    correlationReason: "conflicting_evidence",
    verifiedSearchResult: { ...legacy.metadata.verifiedSearchResult, bindingId: ambiguous.key.bindingId } } });
  assert.equal((await store.recordRedirect(ambiguous.attempt(different.id)))?.searchHistoryId, ambiguous.history.id);
});

test("a legacy writer and the claim writer serialize new transfers of the same original search", async () => {
  const [legacyAccount, currentAccount] = await Promise.all([account(), account()]);
  const fixture = await guestClaimFixture();
  const legacy = db.$transaction(async tx => {
    const { bindingId, environment } = fixture.key;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('handoff-search-owner'), hashtext(${bindingId}))`;
    const previous = await tx.redirectLog.findFirst({ where: {
      createdAt: { gte: new Date(fixture.requestedAt - handoffSearchMaxLifetimeMs) }, AND: [
        { metadata: { path: ["verifiedSearchResult", "bindingId"], equals: bindingId } },
        { metadata: { path: ["verifiedSearchResult", "owner"], equals: "guest-to-registered" } },
      ],
    }, select: { userId: true } });
    if (previous && previous.userId !== legacyAccount.id) return false;
    await tx.redirectLog.create({ data: {
      userId: legacyAccount.id, userType: "user", type: "FLIGHT", provider: "Fixture provider", sourcePage: "/flights",
      destinationUrl: "https://provider.example/deal", metadata: { environment, operationalRequestId: fixture.requestId,
        verifiedSearchResult: { version: 1, bindingId, owner: "guest-to-registered" } },
    } });
    return true;
  });
  const store = createProviderHandoffStore(() => db);
  const attempt = fixture.attempt(currentAccount.id);
  const [legacyWon, recorded] = await Promise.all([legacy, store.recordRedirect({
    ...attempt, acceptedSearchResult: replacementGuestAcceptance(attempt),
  })]);
  assert.ok(recorded);
  assert.equal(legacyWon, recorded.correlation === "unavailable");
  assert.equal(await db.redirectLog.count({ where: { metadata: { path: ["operationalRequestId"], equals: fixture.requestId } } }), 1);
});

test("a Car receipt cannot be reused for a different exact rate when both attempts carry acceptance evidence", async () => {
  const original = await account();
  const fixture = await guestClaimFixture("car");
  const instance = fixture.attempt(original.id);
  const accepted = {
    version: 2, requestId: fixture.requestId, bindingId: fixture.key.bindingId, environment: fixture.key.environment,
    product: "car", transport: "ios", owner: "guest-to-registered", requestedAtMs: fixture.requestedAt,
    acceptedAtMs: fixture.requestedAt + 1, selection: { resultId: instance.resultId, rateId: "first-rate", expiresAt: fixture.requestedAt + 30_000 },
  } as const;
  const store = createProviderHandoffStore(() => db);
  const originalReceipt = await store.recordRedirect({ ...instance, acceptedSearchResult: accepted });
  assert.equal(originalReceipt?.searchHistoryId, fixture.history.id);
  const row = await db.redirectLog.findUniqueOrThrow({ where: { id: originalReceipt!.id } });
  assert.deepEqual((row.metadata as Record<string, unknown>).acceptedSearchResult, accepted);
  const change = await store.recordRedirect({ ...instance, acceptedSearchResult: {
    ...accepted, selection: { ...accepted.selection, rateId: "other-same-seller-rate" },
  } });
  assert.equal(change, null);
  assert.equal((await store.recordRedirect(instance))?.id, originalReceipt?.id, "an older compatible replay retains its receipt");
});

test("guest claim and handoff commit together, including when the original search persists later", async () => {
  const [first, second] = await Promise.all([account(), account()]);
  const fixture = await guestClaimFixture("car");
  const attempt = fixture.attempt(first.id);
  const rollbackStore = createProviderHandoffStore(() => ({
    $transaction: (async (record: (tx: Prisma.TransactionClient) => Promise<unknown>) => db.$transaction(async tx => {
      await record(tx);
      throw new Error("Roll back the claim and receipt together");
    })) as unknown as typeof db.$transaction,
  }));
  assert.equal(await rollbackStore.recordRedirect(attempt), null);
  assert.equal(await db.handoffSearchOwnerClaim.count({ where: fixture.key }), 0);
  assert.equal(await db.redirectLog.count({ where: { metadata: { path: ["operationalRequestId"], equals: fixture.requestId } } }), 0);

  await db.searchHistory.delete({ where: { id: fixture.history.id } });
  let persistedHistoryId: string | undefined;
  const store = createProviderHandoffStore(() => db, async () => {
    const claim = await db.handoffSearchOwnerClaim.findUniqueOrThrow({
      where: { environment_bindingId: fixture.key }, include: { redirectLog: true },
    });
    assert.equal(claim.redirectLog.userId, second.id);
    const conflict = await store.recordRedirect(attempt);
    assert.equal(conflict?.correlation, "unavailable");
    const { id } = await db.searchHistory.create({ data: {
      requestId: fixture.requestId, type: "CAR", resultCount: 2,
      query: { environment: fixture.key.environment, handoffBindingId: fixture.key.bindingId },
    } });
    persistedHistoryId = id;
  });
  const recorded = await store.recordRedirect(fixture.attempt(second.id));
  assert.ok(persistedHistoryId);
  assert.equal(recorded?.searchHistoryId, persistedHistoryId);
});

test("replacement receipts survive late recording and remain exclusive after claim cleanup", async () => {
  const [original, competing] = await Promise.all([account(), account()]);
  const fixture = await guestClaimFixture("hotel");
  await db.searchHistory.delete({ where: { id: fixture.history.id } });
  const requestedAt = fixture.requestedAt - handoffSearchMaxLifetimeMs - 60_000;
  const attempt = { ...fixture.attempt(original.id), requestedAt, operationalSessionExpiresAtMs: requestedAt + 30_000 };
  const acceptance = replacementGuestAcceptance(attempt);
  let originalSearchHistoryId: string | undefined;
  const store = createProviderHandoffStore(() => db, async () => {
    const recorded = await db.redirectLog.findFirstOrThrow({ where: { metadata: { path: ["operationalRequestId"], equals: fixture.requestId } } });
    assert.ok(recorded.createdAt.getTime() > acceptance.selection.expiresAt);
    assert.deepEqual((recorded.metadata as Record<string, unknown>).verifiedSearchResult, {
      version: 2, bindingId: fixture.key.bindingId, owner: "guest-to-registered", acceptedAtMs: acceptance.acceptedAtMs,
    });
    const { id } = await db.searchHistory.create({ data: { requestId: fixture.requestId, type: "HOTEL", countAsSearch: false,
      query: { environment: fixture.key.environment, handoffBindingId: fixture.key.bindingId } } });
    originalSearchHistoryId = id;
  });
  const recorded = await store.recordRedirect({ ...attempt, acceptedSearchResult: acceptance });
  assert.ok(recorded && originalSearchHistoryId);
  assert.equal(recorded.searchHistoryId, originalSearchHistoryId);
  assert.equal(await db.handoffSearchOwnerClaim.count({ where: fixture.key }), 0, "the expired short-lived claim was pruned");
  // Move only this synthetic receipt beyond the old lookback to verify durable replacement ownership.
  const row = await db.redirectLog.update({ where: { id: recorded.id }, data: { createdAt: new Date(requestedAt + 30_000) } });
  const second = fixture.attempt(competing.id);
  const competitor = await createProviderHandoffStore(() => db).recordRedirect({ ...second, acceptedSearchResult: replacementGuestAcceptance(second) });
  assert.equal(competitor?.correlation, "unavailable");
  const bad = await redirect(null, row.createdAt, { userId: original.id, userType: "user", type: "HOTEL", metadata: {
    ...row.metadata as Prisma.JsonObject, acceptedSearchResult: { ...acceptance,
      authorization: { ...acceptance.authorization, expiresAtMs: acceptance.acceptedAtMs } },
  } });
  const resolved = await db.$queryRaw<Array<{ id: string; searchHistoryId: string | null }>>(
    handoffEvidenceForActivitySql([recorded.id, bad.id], fixture.key.environment),
  );
  assert.deepEqual(new Map(resolved.map(item => [item.id, item.searchHistoryId])),
    new Map([[recorded.id, originalSearchHistoryId], [bad.id, null]]));
});

for (const { replacement, webPlatform, agent } of [
  { replacement: false, webPlatform: "desktop", agent: "Mozilla/5.0 (X11; Linux x86_64) Chrome/131.0.0.0" },
  { replacement: true, webPlatform: "mobile", agent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Mobile Safari/604.1" },
] as const) {
  test(`December Package incident: real post-expiry component routes and Admin attribution (${webPlatform}, ${replacement ? "replacement session" : "no current session"})`, async t => {
    const settings = {
      AUTH_SECRET: "integration-only-operational-session-key-4a0000",
      TRAVEL_PROVIDER_MODE: "staging",
      NEXT_PUBLIC_APP_URL: "https://phase4a.test",
    };
    const restore = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
    Object.assign(process.env, settings);
    t.after(() => {
      for (const [key, value] of Object.entries(restore)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    });

    const minute = 60_000;
    const realNow = Date.now();
    // The SQL and cache admission clocks stay real. Supply the incident's
    // elapsed timestamps to publication and move the clock for handoff requests.
    const start = realNow - 36 * minute;
    let clock = start;
    const base = new Headers({ origin: settings.NEXT_PUBLIC_APP_URL, "sec-fetch-site": "same-origin",
      "user-agent": agent, "sec-ch-ua-mobile": webPlatform === "mobile" ? "?1" : "?0",
      [resultHandoffProtocolHeader]: resultHandoffProtocol, cookie: `${visitorDenialCookieName}=1` });
    function request(route: string, headers = base, body?: URLSearchParams | object) {
      const sending = new Headers(headers);
      if (body !== undefined) sending.set("content-type", body instanceof URLSearchParams ? "application/x-www-form-urlencoded" : "application/json");
      return new Request(settings.NEXT_PUBLIC_APP_URL + route, { method: "POST", headers: sending,
        body: body instanceof URLSearchParams ? body.toString() : body === undefined ? undefined : JSON.stringify(body) });
    }
    const original = prepareOperationalSearchSession(request("/api/flights/search"), clock);
    assert.ok(original);
    const originalGuest = original.reference.id;
    assert.equal(+original.reference.expiresAt, start + 30 * minute);
    const originalHeaders = new Headers(base);
    originalHeaders.append("cookie", `kt_search_session=${original.credential}`);
    const searchWriter = createSearchJourneyService(() => db, () => new Date(clock));
    const searchDefaults = { applicationSource: "WEB" as const, status: "SUCCESS" as const, latencyMs: 1, resultCount: 1 };
    const originalQuery = operationalSessionMetadata(original.reference, request("/api/flights/search", originalHeaders));
    const optionalBefore = await Promise.all([db.analyticsEvent.count(), db.journeyEvent.count(), db.visitor.count()]);
    const firstSearch = await searchWriter.recordSearchHistory({ ...searchDefaults, type: "FLIGHT", requestId: randomUUID(), query: originalQuery });
    assert.ok(firstSearch);
    await db.searchHistory.update({ where: { id: firstSearch.id }, data: { createdAt: new Date(clock) } });

    clock = start + 27 * minute;
    const searchRequest = request("/api/packages/search", originalHeaders);
    const parentRequestId = randomUUID();
    const bindings = (["hotel", "flight", "car"] as const).map(stage => {
      const binding = createHandoffSearchBinding({ requestId: randomUUID(), originProduct: stage,
        identity: { userId: null }, session: prepareOperationalSearchSession(searchRequest, clock), request: searchRequest, now: clock,
        packageComponent: { parentRequestId, stage } });
      assert.ok(binding);
      assert.equal(binding.sessionId, originalGuest);
      return binding;
    });
    const parent = await searchWriter.recordSearchHistory({ ...searchDefaults, type: "PACKAGE", requestId: parentRequestId, resultCount: 3,
      query: { ...originalQuery, mode: "hotel-flight-car", packageScope: "staged",
        packageComponents: Object.fromEntries(bindings.map(binding => [binding.originProduct,
          { outcome: "success", resultCount: 1, requestId: binding.requestId, observedAtMs: clock, providers: [] }])) } });
    assert.ok(parent);
    const parentHistoryId = parent.id;
    await db.searchHistory.update({ where: { id: parentHistoryId }, data: { createdAt: new Date(clock) } });
    const [hotelBinding, flightBinding, carBinding] = bindings;
    function writeComponent(binding: (typeof bindings)[number], type: "HOTEL" | "FLIGHT" | "CAR") {
      assert.ok(binding.packageComponent);
      return searchWriter.recordSearchHistory({ ...searchDefaults, type, requestId: binding.requestId, countAsSearch: false,
        query: { ...originalQuery, ...handoffSearchHistoryMetadata(binding) },
        packageComponent: { ...binding.packageComponent, parentSearchHistoryId: parentHistoryId } });
    }
    const hotelHistory = await writeComponent(hotelBinding, "HOTEL");
    const flightHistory = await writeComponent(flightBinding, "FLIGHT");
    assert.ok(hotelHistory && flightHistory);
    await db.searchHistory.updateMany({ where: { id: { in: [hotelHistory.id, flightHistory.id] } }, data: { createdAt: new Date(clock) } });

    const supplier = "https://affiliates.kayak.com/sandbox-clickout";
    const hotelSnapshot = randomUUID();
    const hotel: NormalizedHotelResult = {
      id: `kayak-sandbox:${hotelSnapshot}:phase4a-hotel`, provider: "KAYAK sandbox", inventoryKind: "bookable",
      name: "Synthetic Hotel", location: "Synthetic city", pricePerNight: 100, totalPrice: 200, currency: "USD",
      rating: 4, amenities: [], roomType: "Standard", cancellationInfo: "Test policy", bookingUrl: supplier, partnerRedirectUrl: supplier,
      valueScore: 80, travelConfidenceScore: 80, arrivalSuitabilityScore: 80, recommendationReasons: [], badges: [],
    };
    const hotelQuery = { destination: "Synthetic city", checkIn: "2035-01-02", checkOut: "2035-01-04", guests: 1, rooms: 1 };
    assert.equal(await rememberHotelSearchCohort([hotel], hotelQuery, clock,
      { snapshot: hotelSnapshot, origin: { binding: hotelBinding, legacyExpiresAt: clock + 29 * minute } }), true);
    const hotelCache = await getHotelHandoffResult(hotel.id, clock);
    assert.ok(hotelCache?.generation);
    const flight: NormalizedFlightResult = {
      id: `kayak-sandbox:${randomUUID()}:phase4a-flight`, provider: "KAYAK sandbox", providerOfferId: randomUUID(),
      providerExpiresAt: start + 40 * minute, airlineName: "Synthetic Air", originAirport: "JFK", destinationAirport: "LAX",
      departureTime: "2035-01-02T11:00:00Z", arrivalTime: "2035-01-02T17:00:00Z", duration: "6h", durationMinutes: 360,
      stops: 0, layovers: [], cabinClass: "economy", baggageInfo: "Test baggage", refundInfo: "Test policy", price: 120,
      currency: "USD", bookingUrl: supplier, partnerRedirectUrl: supplier, valueScore: 80, riskScore: 80, comfortScore: 80,
      travelConfidenceScore: 80, travelEffortScore: 80, recommendationReasons: [], badges: [],
    };
    assert.equal((await rememberFlights([flight], clock,
      { tripType: "one-way", origin: "JFK", destination: "LAX", departureDate: "2035-01-02",
        adults: 1, children: 0, infants: 0, travelers: 1, cabinClass: "economy" }, flightBinding.requestId, flightBinding)).persisted, true);
    const flightCache = await getFlightHandoffFromCache(flight.id, clock);
    assert.ok(flightCache);
    assert.equal(flightCache.expiresAt, flight.providerExpiresAt);
    const car = { id: `kayak-sandbox:${randomUUID()}:phase4a-car`, inventorySource: "kayak-sandbox", pickupLocation: "LAX Airport",
      offers: [{ id: "exact-rate", bookingUrl: supplier, totalPrice: 80, currency: "USD", rentalCompanyName: "Synthetic Cars" }] };
    const carQuery = { pickupLocation: "LAX Airport", dropoffLocation: "LAX Airport", pickupDate: "2035-01-02", pickupTime: "10:00",
      dropoffDate: "2035-01-04", dropoffTime: "10:00", driverAge: "35" };
    let carExpiresAt = 0;
    await rememberProviderResults("car", [car], { ...carQuery, handoffSearchBinding: carBinding }, clock + 10_000,
      { requireComplete: true, onCarRowsCommitted: expiresAt => { carExpiresAt = expiresAt; } });
    assert.equal(new Set([hotelCache.expiresAt, flightCache.expiresAt, carExpiresAt]).size, 3);
    const components = [
      { product: "hotel", resultId: hotel.id, binding: hotelBinding, expiresAt: hotelCache.expiresAt, historyId: hotelHistory.id,
        href: `/hotels/details/${encodeURIComponent(hotel.id)}?${new URLSearchParams({ ...hotelQuery, guests: "1", rooms: "1" })}` },
      { product: "flight", resultId: flight.id, binding: flightBinding, expiresAt: flightCache.expiresAt, historyId: flightHistory.id },
      { product: "car", resultId: car.id, binding: carBinding, expiresAt: carExpiresAt, historyId: null,
        href: `/cars/details/${encodeURIComponent(car.id)}?${new URLSearchParams(carQuery)}` },
    ] as const;
    assert.deepEqual(await issueResultHandoffAuthorization(flightBinding, "search", flightCache.expiresAt, searchRequest), {});
    const activation = await setResultHandoffActivation(true);
    assert.equal(activation.changed, true);
    t.after(async () => { await setResultHandoffActivation(false); });
    const grants = await Promise.all(components.map(async ({ binding, expiresAt }) => {
      const { resultHandoffAuthorization: grant } = await issueResultHandoffAuthorization(binding, "search", expiresAt, searchRequest);
      assert.ok(grant, "only the opted-in isolated fixture should issue V2");
      return grant;
    }));
    assert.equal((await setResultHandoffActivation(false)).changed, true);
    assert.deepEqual(await issueResultHandoffAuthorization(flightBinding, "search", flightCache.expiresAt, searchRequest), {},
      "rollback stops new issuance while the existing grants are exercised below");
    const changes = await db.adminAuditLog.findMany({ where: { targetId: activation.state.id, action: "FEATURE_CONTROL_UPDATED" },
      orderBy: { createdAt: "desc" }, take: 2 });
    assert.deepEqual(changes.map(change => (change.metadata as { nextEnabled: boolean }).nextEnabled), [false, true]);
    t.mock.method(Date, "now", () => clock);

    // Adapt signed-out Next request context only. The observed identity,
    // consent checks, recorder and cache reads use their production logic.
    const webAuth = { resolveOptionalWebApiSession: async () => null };
    const identity = loadHandoffSource<typeof import("../src/services/requestActivityIdentity")>("src/services/requestActivityIdentity.ts", {
      "@/lib/web-api-auth": webAuth,
    });
    const recorder = loadHandoffSource<typeof import("../src/services/providerHandoffActivity")>("src/services/providerHandoffActivity.ts", {
      "@/services/requestActivityIdentity": identity,
    });
    const next = createJiti(path.resolve("scripts/admin-journey.integration.ts"))("next/server") as typeof import("next/server");
    const afterResponse: (() => Promise<void>)[] = [];
    const redirectRoute = loadHandoffSource<typeof import("../src/app/api/redirect/route")>("src/app/api/redirect/route.ts", {
      "next/server": { ...next, after: (job: () => Promise<void>) => { afterResponse.push(job); } },
      "@/services/providerHandoffActivity": recorder,
    });
    const carRoute = loadHandoffSource<typeof import("../src/app/api/cars/handoff/route")>("src/app/api/cars/handoff/route.ts", {
      "@/services/providerHandoffActivity": recorder,
    });
    const transfer = loadHandoffSource<typeof import("../src/lib/deals/packageHandoffTransfer")>("src/lib/deals/packageHandoffTransfer.ts", {
      "@/lib/web-api-auth": webAuth,
    }).createPackageHandoffTransferHandler();
    clock = start + 30 * minute;
    assert.equal(readOperationalSearchSession(request("/api/redirect", originalHeaders), clock), null);
    const handoffHeaders = new Headers(originalHeaders);
    let replacementId: string | undefined;
    if (replacement) {
      const fresh = prepareOperationalSearchSession(request("/api/flights/search", originalHeaders), clock);
      assert.ok(fresh?.newCredential);
      replacementId = fresh.reference.id;
      assert.notEqual(replacementId, originalGuest);
      handoffHeaders.set("cookie", `${visitorDenialCookieName}=1; kt_search_session=${fresh.credential}`);
      assert.equal(readOperationalSearchSession(request("/api/redirect", handoffHeaders))?.id, replacementId);
      const replacementSearch = await searchWriter.recordSearchHistory({ ...searchDefaults, type: "FLIGHT", requestId: randomUUID(),
        query: operationalSessionMetadata(fresh.reference, request("/api/flights/search", handoffHeaders)) });
      assert.ok(replacementSearch);
      await db.searchHistory.update({ where: { id: replacementSearch.id }, data: { createdAt: new Date(clock) } });
    }

    const reader = createAdminOperationalReadService({ authorize: async () => true, database: () => db, environment: () => "staging" });
    const scope = new URLSearchParams({ environment: "staging" });
    const { loadAdminIdentityActivity } = identityActivityReader();
    const filters: ActivityFilters = { tab: "all", stage: "all", product: "all", interface: "customer", q: "",
      from: new Date(start - minute).toISOString(), to: new Date(realNow + minute).toISOString() };
    const receipts: { id: string; historyId: string }[] = [];
    for (const [index, component] of components.entries()) {
      clock = start + (component.product === "car" ? 31 : 30) * minute + index * 1_000;
      assert.ok(clock < component.expiresAt);
      const form = new URLSearchParams({ product: component.product, id: component.resultId, attempt: randomUUID(), authorization: grants[index] });
      if ("href" in component && component.href) form.set("href", component.href);
      const continuationHeaders = new Headers(handoffHeaders);
      continuationHeaders.set("origin", "null");
      const open = () => transfer(request("/api/packages/handoff-transfer", continuationHeaders, form));
      const response = await open();
      assert.equal(response.status, 200, `${component.product} transfers the authorized result into a new tab`);
      assert.equal(response.headers.get("referrer-policy"), "no-referrer");
      const html = await response.text();
      const bootstrap = /<script nonce="[^"]+">([^]*?)<\/script>/.exec(html)?.[1];
      assert.ok(bootstrap);
      const data = new Map<string, string>();
      const storage: Storage = { get length() { return data.size; }, clear: () => data.clear(),
        getItem: key => data.get(key) ?? null, key: index => [...data.keys()][index] ?? null,
        removeItem: key => { data.delete(key); }, setItem: (key, value) => { data.set(key, value); } };
      let destination = "";
      runInNewContext(bootstrap, { sessionStorage: storage, location: { replace: (url: string) => { destination = url; } } }, { timeout: 100 });
      assert.ok(destination.startsWith("/"));
      assert.ok(!destination.includes(grants[index]));
      assert.equal((await open()).status, 409, "the consumed transfer nonce is durable across requests");
      const proofClient = createOperationalHandoffProofClient(() => clock, () => storage);
      proofClient.setActor("guest");
      const proof = proofClient.prepareResultAuthorization(component.product, component.resultId)();
      assert.ok(proof === grants[index]);
      assert.equal(proofClient.prepareResultAuthorization(component.product, "wrong-result")(), undefined);

      const handoffId = randomUUID();
      const click = { handoffId, sourcePage: destination, resultHandoffAuthorization: proof };
      const result = component.product === "car"
        ? await carRoute.POST(request("/api/cars/handoff", handoffHeaders, { ...click, resultId: car.id, offerId: car.offers[0].id }))
        : await redirectRoute.POST(request("/api/redirect", handoffHeaders, { ...click, type: component.product, id: component.resultId }));
      assert.equal(result.status, component.product === "car" ? 204 : 200);
      for (const job of afterResponse.splice(0)) await job();
      const logged = await db.redirectLog.findMany({ where: { metadata: { path: ["resultId"], equals: component.resultId } } });
      assert.equal(logged.length, 1);
      const [receipt] = logged;
      const metadata = receipt.metadata as Prisma.JsonObject;
      assert.equal(receipt.userId, null);
      assert.equal(receipt.visitorId, null);
      assert.equal(metadata.operationalSessionId, replacementId);
      assert.equal(metadata.originatingGuestSessionId, originalGuest);
      assert.equal((metadata.acceptedSearchResult as Prisma.JsonObject).acceptedAtMs, clock);
      let historyId: string;
      if (component.product === "car") {
        assert.equal(metadata.correlationReason, "search_persistence_pending");
        const pending = ok(await reader.handoffs.detail(receipt.id, scope));
        assert.equal(pending.searchCorrelation.kind, "unavailable");
        assert.equal(pending.identity.kind, "unattributed");
        assert.equal(pending.identity.guestId, undefined);
        assert.equal(pending.identity.activity, undefined);
        if (replacementId) {
          const unrelated = ok(await loadAdminIdentityActivity("guest", replacementId, filters));
          assert.equal(unrelated.summary.providerHandoffs, 0);
        }
        const delayed = await writeComponent(carBinding, "CAR");
        assert.ok(delayed);
        historyId = delayed.id;
      } else historyId = component.historyId;
      const detail = ok(await reader.handoffs.detail(receipt.id, scope));
      assert.deepEqual(detail.searchCorrelation, { kind: "exact", searchHistoryId: historyId });
      assert.deepEqual(detail.identity, { kind: "guest", userId: null, visitorId: null, guestId: originalGuest,
        activity: { kind: "guest", id: originalGuest } });
      assert.equal(detail.webPlatform, webPlatform);
      const child = await db.searchHistory.findUniqueOrThrow({ where: { id: historyId } });
      assert.equal(child.countAsSearch, false);
      assert.deepEqual((child.query as Prisma.JsonObject).packageComponent,
        { stage: component.product, parentRequestId, parentSearchHistoryId: parent.id });
      assert.deepEqual((await db.$queryRaw<{ id: string }[]>(handoffEvidenceForSearchSql(child, "staging", {
        at: new Date(start).toISOString(), id: null, includeAt: true,
      }, 10))).map(row => row.id), [receipt.id]);
      receipts.push({ id: receipt.id, historyId });
    }

    const parentHandoffs = await db.$queryRaw<{ id: string; packageStage: string }[]>(handoffEvidenceForSearchSql({
      id: parentHistoryId, requestId: parentRequestId, packageParent: true,
    }, "staging", null, 10));
    assert.deepEqual(new Set(parentHandoffs.map(row => row.id)), new Set(receipts.map(row => row.id)));
    assert.deepEqual(parentHandoffs.map(row => row.packageStage).sort(), ["car", "flight", "hotel"]);

    const activity = ok(await loadAdminIdentityActivity("guest", originalGuest, filters, undefined, "all"));
    assert.equal(activity.summary.searchProducts?.packages, 1);
    assert.equal(activity.summary.searches, 2, "one first search and one counted Package");
    assert.equal(activity.summary.providerHandoffs, 3);
    for (const receipt of receipts) {
      const events = activity.events.filter(row => row.redirectLogId === receipt.id);
      assert.equal(events.length, 1);
      assert.equal(events[0].searchHistoryId, receipt.historyId);
      assert.equal(events[0].webPlatform, webPlatform);
    }
    if (replacementId) {
      const unrelated = ok(await loadAdminIdentityActivity("guest", replacementId, filters));
      assert.equal(unrelated.summary.providerHandoffs, 0);
    }
    const directory = adminIdentityPageSql({ query: originalGuest, role: "ALL", status: "ALL", showUsers: false, showGuests: false,
      showOperationalGuests: true, environment: "staging", limit: 1, offset: 0, now: new Date(realNow) });
    assert.ok(directory);
    const directoryRows = await db.$queryRaw<{ id: string; guestStatus: string }[]>(directory);
    assert.equal(directoryRows.length, 1);
    assert.equal(directoryRows[0].id, originalGuest);
    assert.equal(directoryRows[0].guestStatus, "INACTIVE");
    assert.deepEqual(await Promise.all([db.analyticsEvent.count(), db.journeyEvent.count(), db.visitor.count()]), optionalBefore);
    assert.equal(readOperationalSearchSession(request("/api/redirect", originalHeaders)), null);
    assert.equal((await db.searchHistory.findUniqueOrThrow({ where: { id: parent.id } })).countAsSearch, true);

    // V1's signed proof still carries essential origin in a tab that already
    // has that proof. No opener-free transfer or new V1 capability is implied.
    const v1 = handoffSearchProof(flightBinding).correlationProof;
    assert.ok(v1);
    const legacy = await redirectRoute.POST(request("/api/redirect", handoffHeaders,
      { handoffId: randomUUID(), type: "flight", id: flight.id, correlationProof: v1 }));
    assert.equal(legacy.status, 200);
    for (const job of afterResponse.splice(0)) await job();
    const legacyRecords = await db.redirectLog.findMany({ where: { metadata: { path: ["resultId"], equals: flight.id } } });
    const legacyReceipt = legacyRecords.find(row => !receipts.some(receipt => receipt.id === row.id));
    assert.ok(legacyReceipt);
    const legacyDetail = ok(await reader.handoffs.detail(legacyReceipt.id, scope));
    assert.deepEqual(legacyDetail.searchCorrelation, { kind: "exact", searchHistoryId: flightHistory.id });
    assert.equal(legacyDetail.identity.guestId, originalGuest);
    assert.equal(legacyDetail.webPlatform, webPlatform);
  });
}

test("canonical Guest Activity and Directory agree on verified handoff ownership", async t => {
  const site = "https://canonical-guest.test";
  const testEnv = {
    NEXT_PUBLIC_APP_URL: site,
    TRAVEL_PROVIDER_MODE: "staging",
    AUTH_SECRET: "canonical-guest-fixture-operational-key",
  };
  const previous = Object.entries(testEnv).map(([key]) => [key, process.env[key]] as const);
  Object.assign(process.env, testEnv);
  t.after(() => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  assert.equal((await setResultHandoffActivation(true)).changed, true);
  t.after(async () => { await setResultHandoffActivation(false); });

  const { loadAdminGuestCanonicalVisitor, loadAdminGuestCookiePreferences } =
    loadHandoffSource<typeof import("../src/services/adminGuestCookiePreferences")>("src/services/adminGuestCookiePreferences.ts", {
      "server-only": {},
      "@/lib/prisma": { withOptionalDb: (read: (database: typeof db) => Promise<unknown>) => read(db) },
      "@/services/accountAnalyticsPreferenceService": {},
    });
  const { loadAdminIdentityActivity } = identityActivityReader();
  let observedVisitor: string | null = null;
  const { recordProviderHandoffActivity } =
    loadHandoffSource<typeof import("../src/services/providerHandoffActivity")>("src/services/providerHandoffActivity.ts", {
      "@/services/requestActivityIdentity": {
        resolveObservedActivityIdentity: async () => ({ userId: null, visitorId: observedVisitor, applicationSource: "WEB" }),
      },
    });
  const reader = createAdminOperationalReadService({ authorize: async () => true, database: () => db, environment: () => "staging" });
  const query = new URLSearchParams({ environment: "staging" });
  const minute = 60_000;
  const start = Date.now() - 36 * minute;
  const acceptedAt = start + 32 * minute;
  const filters: ActivityFilters = { tab: "all", stage: "all", product: "all", interface: "customer", q: "",
    from: new Date(start - minute).toISOString(), to: new Date(Date.now() + 5 * minute).toISOString() };
  const directory = async (id: string) => {
    const sql = adminIdentityPageSql({ query: id, role: "ALL", status: "ALL", showUsers: false, showGuests: true,
      showOperationalGuests: true, environment: "staging", limit: 10, offset: 0 });
    assert.ok(sql);
    return (await db.$queryRaw<{ id: string; guestSource: string; guestStatus: string }[]>(sql)).filter(row => row.id === id);
  };
  const request = (credential?: string, declined = true) => new Request(site + "/api/redirect", {
    method: "POST", headers: {
      origin: site, "sec-fetch-site": "same-origin", "user-agent": "Mozilla/5.0 (X11; Linux x86_64) Chrome/133.0.0.0",
      [resultHandoffProtocolHeader]: resultHandoffProtocol,
      cookie: [credential && `${operationalSessionCookieName}=${credential}`, declined && `${visitorDenialCookieName}=1`]
        .filter(Boolean).join("; "),
    },
  });

  const products = ["flight", "hotel", "car"] as const;
  const cases = [
    { consent: "consented search, visitor-free handoff", hadVisitor: true, retainsVisitor: false, withdrawn: false, replacement: false },
    { consent: "consented search, visitor-free handoff after rollover", hadVisitor: true, retainsVisitor: false, withdrawn: false, replacement: true },
    { consent: "declined consent", hadVisitor: false, retainsVisitor: false, withdrawn: false, replacement: true },
    { consent: "withdrawal before handoff", hadVisitor: true, retainsVisitor: false, withdrawn: true, replacement: true },
    { consent: "same eligible Visitor", hadVisitor: true, retainsVisitor: true, withdrawn: false, replacement: false },
  ];
  for (const protocol of ["V1", "V2"] as const) {
    for (const scope of [...products, "package"] as const) {
      for (const scenario of cases) {
        await t.test(`${protocol} ${scope} with ${scenario.consent}`, async () => {
          const original = prepareOperationalSearchSession(request(), start, "staging");
          assert.ok(original);
          const originalId = original.reference.id;
          const visitorId = scenario.hadVisitor ? (await visitor()).id : null;
          // This previously declined row is eligible to follow an unambiguous Visitor until a verified handoff separates the session.
          const earlier = await search(null, new Date(start), {
            type: "FLIGHT", query: { environment: "staging", applicationSource: "WEB", ...operationalSessionMetadata(original.reference, request()) },
          });
          const searchRequest = request(original.credential, !visitorId);
          const sessionQuery = { environment: "staging", applicationSource: "WEB", ...operationalSessionMetadata(original.reference, searchRequest) };
          const parent = scope === "package" ? await search(visitorId, new Date(start + minute), {
            type: "PACKAGE", query: { ...sessionQuery, packageScope: "staged", packageOwnerKind: "guest", mode: "hotel-flight-car" },
          }) : null;

          const replacement = scenario.replacement ? prepareOperationalSearchSession(request(), acceptedAt - minute, "staging") : null;
          if (scenario.replacement) assert.ok(replacement);
          if (replacement) {
            await search(null, new Date(acceptedAt - minute), {
              type: "FLIGHT", query: { environment: "staging", applicationSource: "WEB",
                ...operationalSessionMetadata(replacement.reference, request(replacement.credential)) },
            });
          }
          if (scenario.withdrawn && visitorId) {
            await db.visitor.update({ where: { id: visitorId }, data: { consentStatus: "WITHDRAWN", trackingDisabledAt: new Date(acceptedAt - 1) } });
          }
          observedVisitor = scenario.retainsVisitor ? visitorId : null;
          const handoffRequest = request(replacement?.credential, !observedVisitor);
          assert.equal(readOperationalSearchSession(request(original.credential), acceptedAt), null);
          assert.equal(readOperationalSearchSession(handoffRequest, acceptedAt)?.id ?? null, replacement?.reference.id ?? null);

          const receipts: { id: string; historyId: string }[] = [];
          const parts = scope === "package" ? products : [scope];
          for (const product of parts) {
            const requestId = randomUUID();
            const packageComponent = parent?.requestId ? { parentRequestId: parent.requestId, stage: product } : undefined;
            const binding = createHandoffSearchBinding({ requestId, originProduct: product, identity: { userId: null },
              session: original, request: searchRequest, now: start + minute, packageComponent });
            assert.ok(binding);
            const history = await search(visitorId, new Date(start + minute), {
              requestId, type: product.toUpperCase() as "FLIGHT" | "HOTEL" | "CAR",
              countAsSearch: !parent, query: { ...sessionQuery, ...handoffSearchHistoryMetadata(binding),
                ...(parent && packageComponent ? { packageComponent: { ...packageComponent, parentSearchHistoryId: parent.id } } : {}) },
            });
            const expiresAt = start + 50 * minute;
            const resultId = randomUUID();
            const signed = protocol === "V1"
              ? { proof: handoffSearchProof(binding).correlationProof }
              : { resultHandoffAuthorization: (await issueResultHandoffAuthorization(binding, "search", expiresAt, searchRequest)).resultHandoffAuthorization,
                authorizationScope: "search" };
            assert.ok(("proof" in signed ? signed.proof : signed.resultHandoffAuthorization), `${protocol} proof issued`);
            assert.notEqual(await recordProviderHandoffActivity(handoffRequest, {
              type: product, provider: "Canonical fixture", destinationUrl: "https://provider.example/deal",
              resultId, handoffId: randomUUID(), requestId,
            }, undefined, {
              binding, references: [requestId], requestedAt: acceptedAt - 1, acceptedAt, requireVerified: true, requireDurable: true,
              selection: { resultId, expiresAt, generation: { id: randomUUID() }, ...(product === "car" ? { rateId: "fixture-rate" } : {}) },
              ...signed,
            }), false);
            const receipt = await db.redirectLog.findFirstOrThrow({ where: { metadata: { path: ["resultId"], equals: resultId } } });
            const metadata = receipt.metadata as { operationalSessionId?: string; verifiedSearchResult?: { version: number } };
            assert.equal(metadata.verifiedSearchResult?.version, protocol === "V1" ? 1 : 2);
            assert.equal(metadata.operationalSessionId ?? null, replacement?.reference.id ?? null);
            assert.equal(receipt.visitorId, observedVisitor);
            const detail = ok(await reader.handoffs.detail(receipt.id, query));
            assert.deepEqual(detail.searchCorrelation, { kind: "exact", searchHistoryId: history.id });
            assert.equal(detail.identity.activity?.id, observedVisitor ?? originalId);
            assert.equal(detail.webPlatform, "desktop");
            receipts.push({ id: receipt.id, historyId: history.id });
          }
          if (parent) {
            const links = await db.$queryRaw<{ id: string }[]>(handoffEvidenceForSearchSql({
              id: parent.id, requestId: parent.requestId, packageParent: true,
            }, "staging", null, 10));
            assert.deepEqual(new Set(links.map(row => row.id)), new Set(receipts.map(row => row.id)));
          }

          const canonical = await loadAdminGuestCanonicalVisitor(originalId, "staging");
          const directoryRows = await directory(originalId);
          const originalActivity = ok(await loadAdminIdentityActivity("guest", originalId, filters, undefined, "all"));
          const visitorActivity = visitorId ? await loadAdminIdentityActivity("guest", visitorId, filters, undefined, "all") : null;
          const allowedVisitor = visitorActivity?.status === "ok" ? visitorActivity.data : null;
          const handoffs = (rows: typeof originalActivity.events) => rows
            .filter(row => row.redirectLogId && receipts.some(receipt => receipt.id === row.redirectLogId))
            .map(row => [row.redirectLogId, row.searchHistoryId]).sort();
          const expectedHandoffs = receipts.map(row => [row.id, row.historyId]).sort();
          assert.deepEqual({
            canonical,
            directory: directoryRows.map(row => [row.id, row.guestSource, row.guestStatus]),
            operationalHandoffs: handoffs(originalActivity.events),
            visitorHandoffs: handoffs(allowedVisitor?.events ?? []),
            visitorHasEarlier: Boolean(allowedVisitor?.events.some(row => row.id === "s-" + earlier.id)),
          }, {
            canonical: scenario.retainsVisitor ? visitorId : null,
            directory: scenario.retainsVisitor ? [] : [[originalId, "operational", "INACTIVE"]],
            operationalHandoffs: scenario.retainsVisitor ? [] : expectedHandoffs,
            visitorHandoffs: scenario.retainsVisitor ? expectedHandoffs : [],
            visitorHasEarlier: scenario.retainsVisitor,
          });

          if (visitorId && !scenario.withdrawn) {
            assert.ok(allowedVisitor?.events.some(row => row.id === "s-" + (parent?.id ?? receipts[0].historyId)));
          }
          if (!scenario.retainsVisitor) {
            assert.ok(originalActivity.events.some(row => row.id === "s-" + earlier.id));
          }
          if (scenario.withdrawn) {
            assert.equal(visitorActivity?.status, "not_found");
            assert.equal((await loadAdminGuestCookiePreferences(originalId, "operational", "staging")).status, "withdrawn");
          } else if (!scenario.retainsVisitor) {
            assert.equal((await loadAdminGuestCookiePreferences(originalId, "operational", "staging")).status, "declined");
          }
          if (replacement) {
            const replacementId = replacement.reference.id;
            const replacementActivity = ok(await loadAdminIdentityActivity("guest", replacementId, filters, undefined, "all"));
            assert.deepEqual(handoffs(replacementActivity.events), []);
            assert.equal((await directory(replacementId))[0]?.guestStatus, "ACTIVE");
          }
          if (parent) {
            assert.equal((await db.searchHistory.findUniqueOrThrow({ where: { id: parent.id } })).countAsSearch, true);
            assert.equal(await db.searchHistory.count({ where: { id: { in: receipts.map(row => row.historyId) }, countAsSearch: true } }), 0);
          }
        });
      }
    }
  }
});
