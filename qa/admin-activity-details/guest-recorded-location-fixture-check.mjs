import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";

// Run the production SQL builder and location reader against the same synthetic
// Prisma fixture used by Next. This catches incompatible raw-query responses
// before starting Chromium, without replacing the production location reader.
const qa = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(qa, "../..");
const jiti = createJiti(import.meta.url, { alias: {
  "server-only": path.join(repo, "node_modules/next/dist/compiled/server-only/empty.js"),
  "@/lib/prisma": path.join(qa, "old-drawer-fixture.js"),
  "@": path.join(repo, "src"),
} });
const { loadAdminGuestRecordedLocations, guestRecordedLocationKey } = await jiti.import(path.join(repo, "src/services/adminGuestRecordedLocationsService.ts"));
const { loadAdminAccountRecordedLocations, loadAdminDeviceSessions, loadAdminFullDeviceHistory } = await jiti.import(path.join(repo, "src/services/adminDeviceSessionsService.ts"));
const { guestLatestRecordedLocationsSql } = await jiti.import(path.join(repo, "src/lib/adminGuestAccessSql.ts"));
const { Prisma } = await jiti.import(path.join(repo, "src/generated/prisma/client.ts"));
const { getOptionalPrisma } = await jiti.import(path.join(qa, "old-drawer-fixture.js"));
const { readAdminOnlineUsers } = await jiti.import(path.join(qa, "online-users-fixture.js"));
const { registeredFixtureIp } = await jiti.import(path.join(qa, "network-location-fixture.js"));
const db = getOptionalPrisma();
const owner = "12345678-1234-4123-8123-123456789abc";
const other = "22345678-1234-4123-8123-123456789abc";
const absent = "32345678-1234-4123-8123-123456789abc";
const withStructuredLocation = "42345678-1234-4123-8123-123456789abc";
const now = new Date();
const all = { range: "all", page: 1 };
const key = id => guestRecordedLocationKey(id, "operational");

test("the Activity preview reads one same-owner access on the production query's clock", async () => {
  const account = "qa-registered-0001";
  const beforeLatest = new Date(now.toISOString().slice(0, 10) + "T00:00:03.500Z");
  const latest = await loadAdminDeviceSessions(account, "UTC", beforeLatest, "all");
  assert.equal(latest.status, "ok");
  assert.deepEqual(latest.sessions.map(row => row.id), ["qa-device-3"]);
  assert.equal(latest.sessions[0].locationLabel, null);

  const today = await loadAdminDeviceSessions(account, "UTC", beforeLatest, "today");
  assert.equal(today.status, "ok");
  assert.deepEqual(today.sessions.map(row => row.id), ["qa-device-2"]);
  assert.equal(today.sessions[0].locationLabel, "Nigeria");
  assert.ok(today.sessions[0].locationObservedAt > today.sessions[0].lastSeenAt);
  assert.ok(today.sessions[0].ipReference);
  assert.equal(JSON.stringify(today).includes(registeredFixtureIp), false);
  assert.deepEqual(await loadAdminDeviceSessions("qa-registered-unavailable-0001", "UTC", beforeLatest, "all"), {
    status: "ok", sessions: [],
  });
});

test("registered device history preserves owner, range, pagination and an independent location date", async () => {
  const load = async (query, id = "qa-registered-0001") => {
    const result = await loadAdminFullDeviceHistory(id, query, "UTC", now);
    assert.equal(result.status, "ok");
    return result;
  };
  const allHistory = await load(all);
  assert.equal(allHistory.total, 5);
  assert.deepEqual(allHistory.sessions.map(row => row.id), ["qa-device-3", "qa-device-2", "qa-device-1", "qa-device-0", "qa-device-yesterday"]);
  const today = await load({ range: "today", page: 1 });
  assert.equal(today.total, 4);
  const locationRow = today.sessions.find(row => row.id === "qa-device-2");
  assert.equal(locationRow.locationLabel, "Nigeria");
  assert.ok(locationRow.locationObservedAt > locationRow.lastSeenAt);
  assert.equal(locationRow.locationObservedAt.toISOString().slice(0, 10), now.toISOString().slice(0, 10));
  assert.notEqual(locationRow.lastSeenAt.toISOString().slice(0, 10), now.toISOString().slice(0, 10));
  assert.deepEqual((await load({ ...all, platform: "ios" })).sessions.map(row => row.id), ["qa-device-3", "qa-device-1"]);
  const emptyPage = await load({ ...all, page: 2 });
  assert.equal(emptyPage.total, 5);
  assert.deepEqual(emptyPage.sessions, []);
  const otherAccount = await load(all, "qa-registered-unavailable-0001");
  assert.equal(otherAccount.total, 0);
  assert.deepEqual(otherAccount.sessions, []);
});

test("registered location summaries keep the same scoped observation as device history", async () => {
  const account = "qa-registered-0001";
  const query = { range: "today", page: 1, platform: "desktop" };
  const summary = await loadAdminAccountRecordedLocations([account, "qa-registered-unavailable-0001"], { query, now });
  assert.deepEqual([...summary.keys()], [account]);
  const history = await loadAdminFullDeviceHistory(account, query, "UTC", now);
  assert.equal(history.status, "ok");
  const recorded = history.sessions.find(session => session.id === "qa-device-2");
  const summaryRow = summary.get(account);
  assert.equal(summaryRow.locationLabel, recorded.locationLabel);
  assert.deepEqual(summaryRow.locationObservedAt, recorded.locationObservedAt);
  assert.deepEqual(summaryRow.ipReference, recorded.ipReference);
  assert.equal(JSON.stringify(summaryRow).includes(registeredFixtureIp), false);
  assert.equal((await loadAdminAccountRecordedLocations([account], { query: { ...query, platform: "ios" }, now })).size, 0);
});

test("synthetic roster shows earlier account and pre-search guest observations on their own clocks", async () => {
  const roster = await readAdminOnlineUsers("staging", now);
  const account = roster.rows.find(row => row.kind === "registered");
  const saved = (await loadAdminAccountRecordedLocations([account.id])).get(account.id);
  assert.equal(account.locationLabel, saved.locationLabel);
  assert.equal(account.locationObservedAt, saved.locationObservedAt.toISOString());
  assert.ok(Date.parse(account.lastSeenAt) > Date.parse(account.locationObservedAt));
  assert.equal(Object.hasOwn(account, "lastKnownLocation"), false);
  assert.equal(JSON.stringify(roster).includes(registeredFixtureIp), false);
  const guest = roster.rows.find(row => row.kind === "guest" && row.platforms.includes("desktop_web"));
  assert.equal(guest.locationLabel, "Nigeria");
  assert.equal(Date.parse(guest.lastSeenAt) - Date.parse(guest.locationObservedAt), 12_000);
  assert.ok(guest.liveReference);
  const withoutEvidence = roster.rows.find(row => row.kind === "guest" && row.platforms.includes("ios"));
  assert.equal(withoutEvidence.locationLabel, null);
});

test("the real guest location query receives typed, dated operational evidence", async () => {
  const rows = await db.$queryRaw(guestLatestRecordedLocationsSql([owner], all, "staging", now));
  assert.equal(rows.length, 1);
  assert.deepEqual(Object.keys(rows[0]).sort(), [
    "guestId", "guestSource", "evidence", "locationLabel", "recordedCountryCode", "networkLocation", "at", "recordId", "sortAt",
  ].sort());
  assert.equal(rows[0].guestId, owner);
  assert.equal(rows[0].guestSource, "operational");
  assert.equal(rows[0].evidence, "search");
  assert.equal(rows[0].recordedCountryCode, "NG");
  assert.equal(rows[0].networkLocation, null);
  assert.equal(rows[0].locationLabel, null);
  assert.ok(rows[0].at instanceof Date && rows[0].at <= now);
  const result = await loadAdminGuestRecordedLocations([owner], all, "staging", now);
  assert.deepEqual([...result.keys()], [key(owner)]);
  assert.equal(result.get(key(owner)).label, "Nigeria");
  assert.equal(+result.get(key(owner)).at, +rows[0].at);
  assert.equal(result.get(key(owner)).observedAt, null);
  assert.equal(result.has(guestRecordedLocationKey(owner, "consented")), false);
});

test("a historical detailed observation projects only its original country and timestamp", async () => {
  const [row] = await db.$queryRaw(guestLatestRecordedLocationsSql([withStructuredLocation], all, "staging", now));
  const result = await loadAdminGuestRecordedLocations([withStructuredLocation], all, "staging", now);
  assert.deepEqual([...result.keys()], [key(withStructuredLocation)]);
  assert.equal(result.get(key(withStructuredLocation)).label, "Nigeria");
  assert.equal(result.get(key(withStructuredLocation)).observedAt?.toISOString(), row.networkLocation.observedAt);
  assert.equal((await loadAdminGuestRecordedLocations([owner], all, "staging", now)).get(key(owner)).label, "Nigeria");
});

test("the fixture returns locations only for requested eligible identities", async () => {
  assert.equal((await loadAdminGuestRecordedLocations([absent, "qa-page-history-guest"], all, "staging", now)).size, 0);
  const result = await loadAdminGuestRecordedLocations([other, other], all, "staging", now);
  assert.deepEqual([...result.keys()], [key(other)]);
  assert.equal(result.get(key(other)).label, "Nigeria");
});

test("the fixture preserves the environment boundary", async () => {
  assert.equal((await loadAdminGuestRecordedLocations([owner, other], all, "production", now)).size, 0);
});

test("the fixture respects the actual requested date window", async () => {
  const yesterday = new Date(now.getTime() - 86_400_000).toISOString().slice(0, 10);
  const history = { range: "custom", page: 1, from: yesterday, to: yesterday };
  assert.equal((await loadAdminGuestRecordedLocations([owner], history, "staging", now)).size, 0);
  assert.equal((await loadAdminGuestRecordedLocations([owner], { range: "today", page: 1 }, "staging", now)).get(key(owner)).label, "Nigeria");
});

test("the fixture respects platform scope without inventing another device", async () => {
  assert.equal((await loadAdminGuestRecordedLocations([owner], { ...all, platform: "ios" }, "staging", now)).size, 0);
  assert.equal((await loadAdminGuestRecordedLocations([owner], { ...all, platform: "android" }, "staging", now)).get(key(owner)).label, "Nigeria");
  for (const platform of ["desktop", "mobile", "ios", "android", "web"]) {
    assert.equal((await loadAdminGuestRecordedLocations([other], { ...all, platform }, "staging", now)).get(key(other)).label, "Nigeria");
  }
});

test("account presence responses remain separate and owner scoped", async () => {
  const statement = (userId, environment, ids) => Prisma.sql`
    SELECT s."id", COALESCE(BOOL_OR(p."accountSessionId" IS NOT NULL), FALSE) AS "online"
    FROM "AccountSession" s LEFT JOIN "OnlinePresenceSession" p ON p."accountSessionId" = s."id"
      AND p."environment" = ${environment}
    WHERE s."userId" = ${userId} AND s."id" IN (${Prisma.join(ids)}) GROUP BY s."id"`;
  assert.deepEqual(await db.$queryRaw(statement("qa-registered-0001", "staging", ["qa-device-0", "qa-device-2"])), [
    { id: "qa-device-0", online: true }, { id: "qa-device-2", online: false },
  ]);
  assert.deepEqual(await db.$queryRaw(statement("qa-registered-0001", "staging", ["qa-device-2"])), [{ id: "qa-device-2", online: false }]);
  assert.deepEqual(await db.$queryRaw(statement("unknown-user", "staging", ["qa-device-0"])), []);
  assert.deepEqual(await db.$queryRaw(statement("qa-registered-0001", "production", ["qa-device-0"])), []);
});

test("unknown raw queries cannot silently receive another reader's response", async () => {
  await assert.rejects(db.$queryRaw(Prisma.sql`SELECT 1`), /Unsupported synthetic database query/);
});
