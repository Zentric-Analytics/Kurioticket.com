import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { journeyWindow } from "@/lib/adminJourneyDateRange";
import { overviewVisitorJourneysHref, resolveOverviewRange } from "@/lib/adminOverviewRange";
import type { AdminJourneyResult } from "./adminJourneyContract";
import { createAdminJourneyService } from "./adminJourneyCore";

const database = process.env.ADMIN_JOURNEYS_TEST_DATABASE_URL;
const timeZone = "America/Los_Angeles";
const captured = new Date("2026-11-01T10:00:00.000Z");
const midnight = new Date("2026-11-01T07:00:00.000Z");
const minute = 60_000;
const at = (minutes: number) => new Date(+midnight + minutes * minute);

function ok<T>(result: AdminJourneyResult<T>): T {
  if (result.status !== "ok") assert.fail(JSON.stringify(result));
  return result.data;
}

test("PostgreSQL keeps Overview Today, Visitor Journeys and paginated Event History on their recorded scopes", { skip: !database }, async () => {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: database! }) });
  const prefix = `jr-${randomUUID()}-`;
  const id = () => prefix + randomUUID();
  const environment = "staging";
  const later = new Date(+captured + minute);
  const service = createAdminJourneyService({ authorize: async () => true, database: () => db, environment: () => environment, now: () => later });

  async function account(name: string) {
    return db.user.create({ data: { id: id(), name, email: `${randomUUID()}@admin-journey.test`, emailVerified: midnight } });
  }

  async function visitor(userId: string | null = null) {
    return db.visitor.create({ data: { id: id(), tokenHash: randomUUID(), currentUserId: userId,
      ...(userId ? { identityLinks: { create: { userId, source: "SIGN_IN" } } } : {}),
    } });
  }

  async function recordedSearch(owner: Awaited<ReturnType<typeof visitor>>, createdAt: Date, applicationSource: "WEB" | "IOS" | "ANDROID", scope: "staging" | "production" = environment) {
    const journey = await db.searchJourney.create({ data: { id: id(), visitorId: owner.id, startedAt: createdAt, lastActivityAt: createdAt } });
    const search = await db.searchHistory.create({ data: { id: id(), visitorId: owner.id, userId: owner.currentUserId, type: "FLIGHT", createdAt,
      query: { environment: scope, applicationSource, searchNetwork: { countryCode: "CA", ipAddress: "192.0.2.12" } },
    } });
    const completed = await db.journeyEvent.create({ data: { journeyId: journey.id, eventKey: id(), searchHistoryId: search.id,
      type: "SEARCH_COMPLETED", product: "FLIGHT", createdAt, metadata: { environment: scope },
    } });
    return { journey, search, completed };
  }

  try {
    const owner = await account("Example Registered Traveler");
    const other = await account("Another Registered Traveler");
    const desktop = await visitor(owner.id);
    const mobile = await visitor(owner.id);
    const ios = await visitor(other.id);
    const android = await visitor();
    const desktopRecord = await recordedSearch(desktop, midnight, "WEB");
    const mobileRecord = await recordedSearch(mobile, at(3), "WEB");
    const iosRecord = await recordedSearch(ios, at(4), "IOS");
    const androidRecord = await recordedSearch(android, at(5), "ANDROID");
    const previousDay = await recordedSearch(desktop, new Date(+midnight - 1), "WEB");
    const atCutoff = await recordedSearch(mobile, captured, "WEB");
    const production = await recordedSearch(desktop, at(8), "WEB", "production");
    const resultEvent = { journeyId: desktopRecord.journey.id, eventKey: id(), searchHistoryId: desktopRecord.search.id,
      type: "RESULTS_VIEWED" as const, product: "FLIGHT" as const, createdAt: at(1), metadata: { environment },
    };
    const results = await db.journeyEvent.create({ data: resultEvent });
    assert.equal((await db.journeyEvent.createMany({ data: resultEvent, skipDuplicates: true })).count, 0);
    await db.searchHistory.create({ data: { id: id(), type: "FLIGHT", createdAt: at(6),
      query: { environment, applicationSource: "ANDROID", operationalSessionId: randomUUID() },
    } });

    const desktopPage = { environment, transport: "web", platform: "Desktop web", pageKey: "flight_results",
      linkedJourneyId: desktopRecord.journey.id, linkedSearchHistoryId: desktopRecord.search.id };
    const page = await db.analyticsEvent.create({ data: { id: id(), name: "page_viewed", type: "PAGE_VIEW", visitorId: desktop.id,
      userId: null, createdAt: at(2), metadata: { ...desktopPage, originalIdentity: "guest" },
    } });
    const invalidPages = [
      { visitorId: desktop.id, userId: other.id, createdAt: at(2), metadata: desktopPage },
      { visitorId: mobile.id, userId: owner.id, createdAt: at(2), metadata: desktopPage },
      { visitorId: desktop.id, userId: owner.id, createdAt: at(2), metadata: { ...desktopPage, environment: "production" } },
      { visitorId: desktop.id, userId: owner.id, createdAt: at(2), metadata: { ...desktopPage, linkedSearchHistoryId: mobileRecord.search.id } },
      { visitorId: desktop.id, userId: owner.id, createdAt: captured, metadata: desktopPage },
    ];
    await db.analyticsEvent.createMany({ data: [
      ...invalidPages.map(candidate => ({ id: id(), name: "page_viewed", type: "PAGE_VIEW" as const, ...candidate })),
      { id: id(), name: "page_viewed", type: "PAGE_VIEW", visitorId: mobile.id, userId: owner.id, createdAt: at(3),
        metadata: { ...desktopPage, platform: "Mobile web", linkedJourneyId: mobileRecord.journey.id, linkedSearchHistoryId: mobileRecord.search.id } },
    ] });

    const overview = resolveOverviewRange({}, captured, timeZone);
    const scope = { from: overview.from.toISOString(), to: overview.to.toISOString() };
    assert.deepEqual(scope, { from: midnight.toISOString(), to: captured.toISOString() });
    const href = overviewVisitorJourneysHref(overview.period, scope);
    const raw = Object.fromEntries(new URL(href, "https://admin.test").searchParams);
    const linkedWindow = journeyWindow(raw, later, timeZone);
    assert.deepEqual(linkedWindow, scope);
    const summary = ok(await service.summary(scope));
    const list = ok(await service.list(linkedWindow));
    assert.deepEqual(list.scope, summary.scope);
    assert.deepEqual(summary.identities, { total: 4, guests: 1, registered: 3, registeredAccounts: 2 });
    assert.equal(summary.journeys, list.items.length);
    assert.equal(summary.rawEvents, list.items.reduce((total, item) => total + item.eventCount, 0));
    assert.deepEqual(summary.stages.SEARCH_COMPLETED, { identities: 4, journeys: 4, events: 4 });
    assert.equal(summary.recordedSearches.total, 4);
    assert.equal(summary.operationalSearches.total, 5, "the non-consented operational search stays outside journey counts");

    const first = ok(await service.detail(desktopRecord.journey.id, { ...linkedWindow, limit: "2" }));
    assert.deepEqual(first.events.map(event => event.id), [desktopRecord.completed.id, results.id]);
    assert.ok(first.nextCursor);
    const next = ok(await service.detail(desktopRecord.journey.id, { cursor: first.nextCursor }));
    assert.deepEqual(next.events.map(event => [event.id, event.type, event.pageView?.originalIdentity]), [[`pv-${page.id}`, "PAGE_VIEW", "guest"]]);
    assert.equal(next.nextCursor, null);
    assert.equal(first.journey.eventCount, 2);
    assert.equal(first.journey.linkedPageViewCount, 1);
    assert.deepEqual(first.journey, next.journey);
    assert.deepEqual(first.journey, list.items.find(item => item.id === desktopRecord.journey.id));
    assert.deepEqual(first.journey.identity, { kind: "registered", visitorId: desktop.id, userId: owner.id, name: owner.name, email: owner.email });
    assert.equal(first.journey.recordedLocation, "Canada");
    assert.doesNotMatch(JSON.stringify(first), /192\.0\.2\.12|tokenHash/);
    assert.deepEqual(list.items.map(item => [item.id, item.identity.userId, item.platforms]), [
      [androidRecord.journey.id, null, ["android"]], [iosRecord.journey.id, other.id, ["ios"]],
      [mobileRecord.journey.id, owner.id, ["mobile"]], [desktopRecord.journey.id, owner.id, ["desktop"]],
    ]);
    assert.deepEqual(ok(await service.list({ ...linkedWindow, identity: "guest" })).items.map(item => item.identity.visitorId), [android.id]);
    assert.equal((await service.detail(desktopRecord.journey.id, { ...linkedWindow, userId: other.id })).status, "not_found");
    for (const excluded of [previousDay, atCutoff, production]) {
      assert.equal((await service.detail(excluded.journey.id, linkedWindow)).status, "not_found");
    }
    assert.equal((await service.detail(production.journey.id, { ...linkedWindow, environment: "production" })).status, "invalid");
    assert.equal((await service.detail(atCutoff.journey.id, journeyWindow({}, later, timeZone))).status, "ok");
  } finally {
    const where = { id: { startsWith: prefix } };
    await db.analyticsEvent.deleteMany({ where });
    await db.searchHistory.deleteMany({ where });
    await db.visitor.deleteMany({ where });
    await db.user.deleteMany({ where });
    await db.$disconnect();
  }
});
