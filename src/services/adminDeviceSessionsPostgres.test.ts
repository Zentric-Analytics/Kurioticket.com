import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import path from "node:path";
import test from "node:test";
import { Client } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import * as zod from "zod";
import { Prisma, PrismaClient } from "../generated/prisma/client";
import { loadIsolatedModule } from "../test-support/loadIsolatedModule";
import * as onlinePresence from "../lib/onlinePresence";
import * as presenceCredential from "../lib/onlinePresenceCredential";
import * as firstAccess from "../lib/guestFirstAccessObservation";
import * as liveCountry from "../lib/guestLiveCountry";
import * as guestPresenceWrite from "../lib/liveGuestPresenceWrite";
import * as presenceWrite from "../lib/onlinePresenceWrite";
import * as guestIdentity from "../lib/guestPresenceActivityIdentity";
import * as deviceHistory from "../lib/adminDeviceHistory";
import * as accessSql from "../lib/adminGuestAccessSql";
import * as accountLocation from "../lib/accountSessionNetworkLocation";
import * as presenceLocation from "../lib/presenceNetworkLocation";
import * as roster from "../lib/adminOnlineUsersSnapshot";
import * as liveGuestReference from "../lib/adminLiveGuestReference";
import * as networkLocationResolution from "../lib/networkLocationResolution";
import * as networkLocationDiagnostics from "../lib/networkLocationDiagnostics";
import * as activityTracking from "../lib/activityTrackingContract";
import * as boundedBody from "../lib/bounded-json-body";
import * as guestAccessObservation from "../lib/guestAccessObservation";
import * as devicePlatform from "../lib/adminDevicePlatform";
import * as pageViewCatalog from "../lib/pageViewCatalog";
import * as stagingSafety from "../lib/stagingSafety";
import * as visitorIdentity from "../lib/visitor-identity";
import * as visitorActivityIdentity from "./visitorActivityIdentity";
import { createNetworkLocationObservation, readNetworkLocationObservation } from "../lib/networkLocationObservation";
import type * as DeviceService from "./adminDeviceSessionsService";
import type * as PresenceService from "./onlinePresenceService";
import type * as OnlineUsersService from "./adminOnlineUsersService";

const database = process.env.USER_ACCESS_TEST_DATABASE_URL;

/** Actual production writer and reader against an isolated, migrated database.
 * The only module substitutions are server-only loading and the database port.
 * This deliberately ordered replay does not claim to reproduce a past browser
 * incident or test the HTTP authentication boundary.
 */
test("PostgreSQL persists verified Render access observations and preserves exact ownership through heartbeat races", { skip: !database }, async t => {
  const target = new URL(database!);
  assert.equal(target.protocol, "postgresql:");
  assert.ok(["localhost", "127.0.0.1"].includes(target.hostname), "only a disposable local PostgreSQL server is allowed");
  assert.equal(target.pathname, "/kurioticket_guest_observations_test", "use the explicit CI test database connection");
  assert.equal(target.search, "");
  assert.equal(target.hash, "");
  const name = "kt_access_timing_" + randomUUID().replaceAll("-", "");
  const controlUrl = new URL(target);
  controlUrl.pathname = "/postgres";
  const isolatedUrl = new URL(target);
  isolatedUrl.pathname = "/" + name;
  const control = new Client({ connectionString: controlUrl.href });
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: isolatedUrl.href }), log: [] });
  let created = false;
  await control.connect();
  try {
    await control.query('CREATE DATABASE "' + name + '"');
    created = true;
    execFileSync(process.execPath, [path.resolve("node_modules/prisma/build/index.js"), "migrate", "deploy"], {
      env: { ...process.env, DATABASE_URL: isolatedUrl.href }, stdio: "pipe", timeout: 120_000,
    });
    const prismaPort = { getOptionalPrisma: () => db, isDatabaseConfigured: () => true };
    let resolveLocation = networkLocationResolution.resolveNetworkLocation;
    let rejectGuestLookupWrite = false;
    const presence = loadIsolatedModule<typeof PresenceService>("src/services/onlinePresenceService.ts", {
      "server-only": {},
      "node:crypto": { randomUUID },
      "@/lib/prisma": prismaPort,
      "@/lib/onlinePresence": onlinePresence,
      "@/lib/onlinePresenceCredential": presenceCredential,
      "@/lib/guestFirstAccessObservation": firstAccess,
      "@/lib/guestLiveCountry": liveCountry,
      "@/lib/liveGuestPresenceWrite": {
        writeGuestPresenceDetails: async (...args: Parameters<typeof guestPresenceWrite.writeGuestPresenceDetails>) => {
          if (rejectGuestLookupWrite) throw Object.assign(new Error("synthetic database conflict"), { code: "P2010", meta: { code: "40001" } });
          return guestPresenceWrite.writeGuestPresenceDetails(...args);
        },
      },
      "@/lib/onlinePresenceWrite": presenceWrite,
      "@/lib/presenceNetworkLocation": presenceLocation,
      "@/lib/networkLocationResolution": { resolveNetworkLocation: (...args: Parameters<typeof resolveLocation>) => resolveLocation(...args) },
      "@/lib/networkLocationDiagnostics": networkLocationDiagnostics,
      "@/services/guestPresenceActivityIdentity": guestIdentity,
    });
    const record = async (heartbeat: Parameters<typeof presence.recordOnlinePresence>[0]) => Boolean(await presence.recordOnlinePresence(heartbeat));
    const reader = loadIsolatedModule<typeof DeviceService>("src/services/adminDeviceSessionsService.ts", {
      "server-only": {},
      "@/generated/prisma/client": { Prisma },
      "@/lib/prisma": prismaPort,
      "@/lib/onlinePresence": onlinePresence,
      "@/lib/stagingSafety": { getPublicEnvironment: () => "staging" },
      "@/services/onlinePresenceService": presence,
      "@/lib/adminDeviceHistory": deviceHistory,
      "@/lib/adminGuestAccessSql": accessSql,
      "@/lib/accountSessionNetworkLocation": accountLocation,
    });
    const onlineReader = loadIsolatedModule<typeof OnlineUsersService>("src/services/adminOnlineUsersService.ts", {
      "server-only": {},
      "@/lib/adminLiveGuestReference": liveGuestReference,
      "@/generated/prisma/client": { Prisma },
      "@/lib/onlinePresenceCredential": { presenceSigningSecret: () => "test-only-signed-presence-reference-material" },
      "@/lib/guestFirstAccessObservation": firstAccess,
      "@/lib/guestLiveCountry": liveCountry,
      "@/lib/prisma": prismaPort,
      "@/lib/onlinePresence": onlinePresence,
      "@/lib/presenceNetworkLocation": presenceLocation,
      "@/services/onlinePresenceService": { getOnlinePresenceSnapshot: async () => ({ status: "ok" }) },
      "@/lib/adminOnlineUsersSnapshot": roster,
    });
    const onlineRows = async (at: Date) => {
      const result = await onlineReader.readAdminOnlineUsers("staging", at);
      assert.equal(result.status, "ok");
      if (result.status !== "ok") throw new Error("Online roster unavailable");
      return result.rows;
    };

    const requestedAt = new Date("2026-11-27T23:59:00.000Z");
    const heartbeatAt = new Date(+requestedAt + 1_000);
    const beforeHeartbeat = new Date(+requestedAt - 70_000);
    const ownerId = randomUUID(), otherId = randomUUID();
    const currentId = randomUUID(), signedOutId = randomUUID(), otherSessionId = randomUUID();
    await db.user.createMany({ data: [ownerId, otherId].map(id => ({ id, emailVerified: new Date(+requestedAt - 86_400_000) })) });
    const session = { client: "WEB" as const, authMethod: "PASSWORD" as const, assuranceLevel: "PRIMARY" as const,
      sessionVersion: 0, createdAt: new Date(+requestedAt - 86_400_000), expiresAt: new Date(+requestedAt + 86_400_000),
      os: "Windows", deviceLabel: "Windows computer", locationLabel: "Nigeria" };
    await db.accountSession.createMany({ data: [
      { ...session, id: currentId, userId: ownerId, browser: "Edge 157", lastSeenAt: beforeHeartbeat },
      { ...session, id: signedOutId, userId: ownerId, browser: "Chrome 158", lastSeenAt: new Date(+requestedAt - 4 * 3_600_000),
        revokedAt: new Date(+requestedAt - 3 * 3_600_000), revokeReason: "web_logout" },
      { ...session, id: otherSessionId, userId: otherId, browser: "Safari 26", lastSeenAt: new Date(+heartbeatAt + 500) },
    ] });
    const latest = async (at: Date) => {
      const result = await reader.loadAdminDeviceSessions(ownerId, "America/Los_Angeles", at, "all");
      assert.equal(result.status, "ok");
      if (result.status !== "ok") throw new Error("Device reader unavailable");
      assert.equal(result.sessions.length, 1);
      assert.notEqual(result.sessions[0].id, otherSessionId, "another account cannot become the latest access");
      return result.sessions[0];
    };
    assert.equal((await latest(requestedAt)).id, currentId, "the current device is selected before the heartbeat");

    // The account row represents a verified canonical session. Execute the
    // unchanged accepted-heartbeat writer and await its commit before the
    // delayed profile reader resumes with its original request timestamp.
    const sourceId = randomUUID();
    await presence.recordOnlinePresence({ environment: "staging", sourceId, platform: "desktop_web", accountSessionId: currentId,
      now: heartbeatAt, device: { deviceLabel: "Windows computer", browser: "Edge 157", os: "Windows" } });
    const saved = await db.accountSession.findUniqueOrThrow({ where: { id: currentId } });
    assert.equal(+saved.lastSeenAt, +heartbeatAt, "the real heartbeat writer advances the authenticated session");
    assert.equal(saved.revokedAt, null);
    const observed = await db.onlinePresenceSession.findUniqueOrThrow({ where: { environment_sourceId: { environment: "staging", sourceId } } });
    assert.equal(observed.accountSessionId, currentId);

    // The profile shows current mutable access state. Its earlier request
    // timestamp must not hide the heartbeat or expose the older browser.
    assert.equal((await latest(requestedAt)).id, currentId, "latest access must retain the current device after the heartbeat commits");
    assert.equal((await latest(new Date(+heartbeatAt + 1_000))).id, currentId, "a subsequent request sees the still-present current session");

    const nativeId = randomUUID(), nativeSource = randomUUID();
    await db.accountSession.create({ data: { ...session, id: nativeId, userId: ownerId, client: "MOBILE", platform: "android", lastSeenAt: requestedAt } });
    const beatAt = (offset: number) => ({ environment: "staging" as const, sourceId: nativeSource,
      platform: "android" as const, accountSessionId: nativeId, now: new Date(+heartbeatAt + offset) });
    const edgeLocation = (observedAt: Date, countryCode: string, city?: string, subdivisionName?: string) => {
      const value = createNetworkLocationObservation({ countryCode, city, subdivisionName, observedAt: observedAt.toISOString(), source: "edge" });
      assert.ok(value);
      return value;
    };
    const first = beatAt(30_000), second = beatAt(60_000), third = beatAt(90_000);
    // Native bearer auth has already refreshed lastSeenAt. This must not
    // suppress the separate location or let an older location move that clock.
    const bearerSeenAt = new Date(+first.now + 500);
    await db.accountSession.update({ where: { id: nativeId }, data: { lastSeenAt: bearerSeenAt } });
    assert.equal(await record(first), true);
    const lagos = edgeLocation(first.now, "NG", "Lagos", "Lagos State");
    assert.deepEqual(await presenceLocation.writePresenceNetworkLocation(db, first, lagos, bearerSeenAt), { history: true, live: true });
    assert.equal(+(await db.accountSession.findUniqueOrThrow({ where: { id: nativeId } })).lastSeenAt, +bearerSeenAt);
    assert.equal((await latest(bearerSeenAt)).locationLabel, "Lagos, Lagos State, Nigeria");
    const onlineCurrent = (await onlineRows(bearerSeenAt)).find(row => row.id === ownerId);
    assert.equal(onlineCurrent?.locationLabel, "Lagos, Lagos State, Nigeria");
    assert.equal(onlineCurrent?.locationObservedAt, first.now.toISOString());

    assert.equal(await record(second), true);
    const live = () => db.onlinePresenceSession.findUniqueOrThrow({ where: { environment_sourceId: { environment: "staging", sourceId: nativeSource } } });
    const secondRecord = await live();
    assert.equal(presenceLocation.readPresenceNetworkLocation(secondRecord.networkLocation, "registered", secondRecord.lastSeenAt,
      secondRecord.networkLocationEpochStartedAt ?? undefined)?.observedAt, first.now.toISOString());
    const onlineUnknown = (await onlineRows(second.now)).find(row => row.id === ownerId);
    assert.equal(onlineUnknown?.locationLabel, "Lagos, Lagos State, Nigeria");
    assert.equal(onlineUnknown?.locationObservedAt, first.now.toISOString());
    assert.equal(onlineUnknown?.lastSeenAt, second.now.toISOString());
    assert.equal((await reader.loadAdminAccountRecordedLocations([ownerId])).get(ownerId)?.locationLabel, "Lagos, Lagos State, Nigeria");
    assert.deepEqual(await presenceLocation.writePresenceNetworkLocation(db, first, lagos, second.now), { history: false, live: false });

    assert.equal(await record(third), true);
    const abuja = edgeLocation(third.now, "NG", "Abuja");
    const [written] = await Promise.all([
      presenceLocation.writePresenceNetworkLocation(db, third, abuja, third.now),
      presenceLocation.writePresenceNetworkLocation(db, second, edgeLocation(second.now, "GB"), third.now),
    ]);
    assert.deepEqual(written, { history: true, live: true });
    const currentRecord = await live();
    assert.equal(presenceLocation.readPresenceNetworkLocation(currentRecord.networkLocation, "registered", currentRecord.lastSeenAt)?.city, "Abuja");
    await db.accountSession.update({ where: { id: currentId }, data: { lastSeenAt: new Date(+third.now - 1) } });
    const latestSession = await latest(third.now);
    assert.equal(latestSession.id, nativeId, "sort by the latest independent access observation");
    assert.equal(latestSession.locationObservedAt?.toISOString(), third.now.toISOString());
    const todayAndroid = await reader.loadAdminFullDeviceHistory(ownerId, { range: "today", platform: "android", page: 1 }, "UTC", third.now);
    assert.equal(todayAndroid.status, "ok");
    if (todayAndroid.status !== "ok") throw new Error("Today's device history unavailable");
    assert.equal(todayAndroid.total, 1);
    assert.equal(todayAndroid.sessions[0].id, nativeId);
    assert.equal(todayAndroid.sessions[0].lastSeenAt.toISOString(), bearerSeenAt.toISOString(), "the displayed last-seen time is independent");
    assert.equal(todayAndroid.sessions[0].locationObservedAt?.toISOString(), third.now.toISOString());
    const storedAccountLocation = (query: Parameters<typeof reader.loadAdminFullDeviceHistory>[1]) =>
      reader.loadAdminAccountRecordedLocations([ownerId], { query, now: third.now, timeZone: "UTC" });
    assert.equal((await storedAccountLocation({ range: "today", platform: "android", page: 1 })).get(ownerId)?.locationLabel, "Abuja, Nigeria");
    assert.ok(!(await storedAccountLocation({ range: "today", platform: "ios", page: 1 })).has(ownerId));
    assert.ok(!(await storedAccountLocation({ range: "custom", from: "2026-11-27", to: "2026-11-27", platform: "android", page: 1 })).has(ownerId));
    const priorAndroid = await reader.loadAdminFullDeviceHistory(ownerId, { range: "custom", from: "2026-11-27", to: "2026-11-27", platform: "android", page: 1 }, "UTC", third.now);
    assert.equal(priorAndroid.status, "ok");
    if (priorAndroid.status !== "ok") throw new Error("Prior-day device history unavailable");
    assert.equal(priorAndroid.total, 0);
    const outOfRange = await reader.loadAdminFullDeviceHistory(ownerId, { range: "today", page: 2 }, "UTC", third.now);
    assert.equal(outOfRange.status, "ok");
    if (outOfRange.status !== "ok") throw new Error("Paginated device history unavailable");
    assert.equal(outOfRange.total, 2);
    assert.deepEqual(outOfRange.sessions, []);
    assert.equal(outOfRange.hasNext, false);

    const malformedAt = new Date(+third.now + 1_000);
    const malformedId = randomUUID();
    await db.accountSession.create({ data: { ...session, id: malformedId, userId: ownerId, client: "MOBILE", platform: "android",
      lastSeenAt: malformedAt, locationLabel: "Lagos, Nigeria", networkLocationObservedAt: malformedAt,
      networkLocation: { ...edgeLocation(malformedAt, "NG", "Lagos"), precision: "not-a-precision" } } });
    const malformedScope = { query: { range: "today", platform: "android", page: 1 } as const, now: malformedAt, timeZone: "UTC" };
    const skipped = await reader.loadAdminAccountRecordedLocations([ownerId], malformedScope);
    assert.equal(skipped.get(ownerId)?.locationObservedAt?.toISOString(), third.now.toISOString());
    assert.equal(skipped.get(ownerId)?.locationLabel, "Abuja, Nigeria");
    const exactHistory = await reader.loadAdminFullDeviceHistory(ownerId, malformedScope.query, "UTC", malformedAt);
    assert.equal(exactHistory.status, "ok");
    if (exactHistory.status !== "ok") throw new Error("Expected exact device rows");
    const exactMalformed = exactHistory.sessions.find(item => item.id === malformedId);
    assert.equal(exactMalformed?.locationLabel, null);
    assert.equal(exactMalformed?.locationObservedAt, null);

    await db.accountSession.update({ where: { id: nativeId }, data: { revokedAt: third.now } });
    const fourth = beatAt(120_000);
    assert.equal(await record(fourth), true);
    assert.deepEqual(await presenceLocation.writePresenceNetworkLocation(db, fourth, edgeLocation(fourth.now, "CA"), fourth.now), { history: false, live: false });
    assert.deepEqual(await presenceLocation.writePresenceNetworkLocation(db, { ...fourth, accountSessionId: otherSessionId },
      edgeLocation(fourth.now, "GB"), fourth.now), { history: false, live: false });
    const savedAfterRevocation = await db.accountSession.findUniqueOrThrow({ where: { id: nativeId } });
    assert.equal(savedAfterRevocation.networkLocationObservedAt?.toISOString(), third.now.toISOString());
    const expired = { ...fourth, sourceId: randomUUID(), accountSessionId: randomUUID() };
    await db.accountSession.create({ data: { ...session, id: expired.accountSessionId, userId: ownerId, expiresAt: expired.now } });
    assert.equal(await record(expired), true);
    assert.deepEqual(await presenceLocation.writePresenceNetworkLocation(db, expired, edgeLocation(expired.now, "NG"), expired.now), { history: false, live: false });

    const savedFlag = process.env.GUEST_LIVE_FINE_LOCATION_ENABLED;
    try {
      const guest = { ...fourth, sourceId: randomBytes(32).toString("hex"), accountSessionId: null };
      assert.equal(await record(guest), true);
      process.env.GUEST_LIVE_FINE_LOCATION_ENABLED = "false";
      assert.equal(await presenceLocation.writePresenceNetworkLocation(db, guest, edgeLocation(guest.now, "NG"), guest.now), null);
      process.env.GUEST_LIVE_FINE_LOCATION_ENABLED = "true";
      assert.deepEqual(await presenceLocation.writePresenceNetworkLocation(db, guest, edgeLocation(guest.now, "NG"), guest.now), { history: false, live: true });
      assert.ok((await onlineRows(guest.now)).some(row => row.kind === "guest" && row.locationLabel === "Nigeria" && row.locationObservedAt === guest.now.toISOString()));
      process.env.GUEST_LIVE_FINE_LOCATION_ENABLED = "false";
      assert.ok(!(await onlineRows(guest.now)).some(row => row.kind === "guest" && row.locationLabel === "Nigeria"));
      process.env.GUEST_LIVE_FINE_LOCATION_ENABLED = "true";
      assert.equal(await presenceLocation.writePresenceNetworkLocation(db, { ...guest, environment: "production" }, edgeLocation(guest.now, "NG"), guest.now), null);
      const renewed = { ...guest, now: new Date(+guest.now + 30_000) };
      assert.equal(await record(renewed), true);
      const retained = (await onlineRows(renewed.now)).find(row => row.kind === "guest" && row.locationLabel === "Nigeria");
      assert.equal(retained?.locationObservedAt, guest.now.toISOString());
      assert.equal(retained?.lastSeenAt, renewed.now.toISOString());

      const changed = { ...guest, now: new Date(+guest.now + 60_000) };
      assert.equal(await record(changed), true);
      const pending = edgeLocation(renewed.now, "GB", "London");
      assert.deepEqual(await presenceLocation.writePresenceNetworkLocation(db, renewed, pending, changed.now), { history: false, live: true });
      const resolvedLate = (await onlineRows(changed.now)).find(row => row.kind === "guest" && row.locationLabel === "London, United Kingdom");
      assert.equal(resolvedLate?.locationObservedAt, renewed.now.toISOString());
      assert.equal(resolvedLate?.lastSeenAt, changed.now.toISOString());

      const changedEdge = edgeLocation(changed.now, "CA", "Toronto");
      assert.deepEqual(await presenceLocation.writePresenceNetworkLocation(db, changed, changedEdge, changed.now), { history: false, live: true });
      const enriched = createNetworkLocationObservation({ countryCode: "CA", city: "Toronto", subdivisionName: "Ontario",
        observedAt: changed.now.toISOString(), resolvedAt: new Date(+changed.now + 400).toISOString(), source: "edge-maxmind" });
      assert.ok(enriched);
      assert.deepEqual(await presenceLocation.writePresenceNetworkLocation(db, changed, enriched, new Date(+changed.now + 400)), { history: false, live: true });
      assert.deepEqual(await presenceLocation.writePresenceNetworkLocation(db, renewed, pending, changed.now), { history: false, live: false });
      assert.deepEqual(await presenceLocation.writePresenceNetworkLocation(db, changed, changedEdge, changed.now), { history: false, live: false });
      assert.ok((await onlineRows(new Date(+changed.now + 400))).some(row => row.kind === "guest" && row.locationLabel === "Toronto, Ontario, Canada"));

      // The equal-time authenticated transition takes precedence without
      // adopting the anonymous tuple even before a fresh lookup completes.
      assert.equal(await record({ ...changed, accountSessionId: currentId }), true);
      const transitioned = await db.onlinePresenceSession.findUniqueOrThrow({ where: { environment_sourceId: { environment: "staging", sourceId: guest.sourceId } } });
      assert.equal(transitioned.accountSessionId, currentId);
      assert.equal(presenceLocation.readPresenceNetworkLocation(transitioned.networkLocation, "registered", transitioned.lastSeenAt), null);
      const signedOut = { ...guest, now: new Date(+changed.now + 30_000) };
      assert.equal(await record(signedOut), true);
      assert.deepEqual(await presenceLocation.writePresenceNetworkLocation(db, changed, enriched, signedOut.now), { history: false, live: false });
      assert.ok(!(await onlineRows(signedOut.now)).some(row => row.kind === "guest" && row.locationLabel));
      const signedOutLocation = edgeLocation(signedOut.now, "JP");
      assert.deepEqual(await presenceLocation.writePresenceNetworkLocation(db, signedOut, signedOutLocation, signedOut.now), { history: false, live: true });
      const oldApp = { ...guest, now: new Date(+signedOut.now + 30_000) };
      assert.equal(await presenceWrite.writeOnlinePresence(db, oldApp), 1);
      assert.ok(!(await onlineRows(oldApp.now)).some(row => row.kind === "guest" && row.locationLabel));

      // Exercise the actual service with a blocked, synthetic provider. The
      // initial signed country must appear before the provider is released.
      const freshAt = new Date(Date.now() - 35_000);
      const fresh = { ...guest, sourceId: randomBytes(32).toString("hex"), now: freshAt,
        guestActivity: { kind: "visitor" as const, id: randomUUID(), expiresAt: new Date(+freshAt + 60_000) } };
      const early = edgeLocation(fresh.now, "NG");
      const accurate = createNetworkLocationObservation({ countryCode: "NG", city: "Lagos", subdivisionName: "Lagos State",
        observedAt: fresh.now.toISOString(), resolvedAt: new Date().toISOString(), source: "edge-maxmind" });
      assert.ok(accurate);
      let notifyProvider = () => {};
      let finishProvider = () => {};
      const waiting = new Promise<void>(resolve => { notifyProvider = resolve; });
      const result = new Promise<typeof accurate>(resolve => { finishProvider = () => resolve(accurate); });
      resolveLocation = () => { notifyProvider(); return result; };
      const committed = await presence.recordOnlinePresence(fresh);
      assert.deepEqual(committed, { guestActivity: null }, "the now-ineligible visitor proof must degrade to a temporary guest");
      if (!committed) throw new Error("Expected an accepted temporary guest");
      const publication = presence.recordOnlinePresenceNetworkLocation({ ...fresh, ...committed }, { observation: early, publicIp: null, observedAt: early.observedAt });
      try {
        await Promise.race([waiting, publication.then(() => { throw new Error("Expected the synthetic provider to be pending"); })]);
        assert.ok((await onlineRows(new Date())).some(row => row.kind === "guest" && row.locationLabel === "Nigeria"));
        const next = { ...fresh, now: new Date(+fresh.now + 30_000) };
        assert.equal(await record(next), true);
        finishProvider();
        await publication;
        const improved = (await onlineRows(new Date())).find(row => row.kind === "guest" && row.locationLabel === "Lagos, Lagos State, Nigeria");
        assert.equal(improved?.locationObservedAt, fresh.now.toISOString());
        assert.equal(improved?.lastSeenAt, next.now.toISOString());
      } finally {
        finishProvider();
        await publication;
      }
      const failureAt = new Date(Date.now() - 1_000);
      const beforeClear = { ...guest, sourceId: randomBytes(32).toString("hex"), now: failureAt,
        guestActivity: { kind: "operational" as const, id: randomUUID(), expiresAt: new Date(+failureAt + 60_000) } };
      assert.equal(await record(beforeClear), true);
      assert.deepEqual(await presenceLocation.writePresenceNetworkLocation(db, beforeClear, edgeLocation(failureAt, "ZA"), failureAt), { history: false, live: true });
      rejectGuestLookupWrite = true;
      try {
        assert.equal(await record({ ...beforeClear, guestActivity: null }), true);
      } finally {
        rejectGuestLookupWrite = false;
      }
      const recovered = await db.onlinePresenceSession.findUniqueOrThrow({ where: { environment_sourceId: { environment: "staging", sourceId: beforeClear.sourceId } } });
      assert.equal(+recovered.lastSeenAt, +failureAt + 1, "a non-schema failure invalidates continuity even at an equal timestamp");
      assert.ok(!(await onlineRows(new Date())).some(row => row.locationLabel === "South Africa"));

      // Only the isolated test database temporarily simulates a pre-migration schema.
      const previousCountryFlag = process.env.GUEST_LIVE_COUNTRY_ENABLED;
      process.env.GUEST_LIVE_COUNTRY_ENABLED = "true";
      await db.$executeRaw`ALTER TABLE "OnlinePresenceSession" RENAME COLUMN "networkLocationEpochStartedAt" TO "fixtureEpochStartedAt"`;
      try {
        const legacy = { ...guest, sourceId: randomBytes(32).toString("hex"), now: new Date(), guestLiveCountryCode: "JP" };
        assert.equal(await record(legacy), true);
        const [legacyStored] = await db.$queryRaw<Array<{ guestLiveCountryCode: string | null }>>`
          SELECT "guestLiveCountryCode" FROM "OnlinePresenceSession" WHERE "environment" = 'staging' AND "sourceId" = ${legacy.sourceId}
        `;
        assert.equal(legacyStored?.guestLiveCountryCode, "JP", "a missing continuity column preserves existing exact-country storage");
      } finally {
        await db.$executeRaw`ALTER TABLE "OnlinePresenceSession" RENAME COLUMN "fixtureEpochStartedAt" TO "networkLocationEpochStartedAt"`;
        if (previousCountryFlag === undefined) delete process.env.GUEST_LIVE_COUNTRY_ENABLED;
        else process.env.GUEST_LIVE_COUNTRY_ENABLED = previousCountryFlag;
      }
    } finally {
      if (savedFlag === undefined) delete process.env.GUEST_LIVE_FINE_LOCATION_ENABLED;
      else process.env.GUEST_LIVE_FINE_LOCATION_ENABLED = savedFlag;
    }

    const environment: Record<string, string | undefined> = {
      ADMIN_NETWORK_LOCATION_RENDER_INGRESS_VERIFIED: "true", RENDER: "true", RENDER_SERVICE_ID: "srv-dabmo50jo6nc73881d60",
      TRAVEL_PROVIDER_MODE: "staging", NEXT_PUBLIC_APP_URL: "https://staging.kurioticket.com", NEXTAUTH_URL: "https://staging.kurioticket.com",
      BOT_EDGE_SECRET: undefined, BOT_REQUIRE_EDGE: undefined, ADMIN_NETWORK_LOCATION_MAXMIND_ENABLED: "true",
      GEOIP_PROVIDER: "maxmind", MAXMIND_GEOIP_ENABLED: "true", MAXMIND_ACCOUNT_ID: "test-account",
      MAXMIND_LICENSE_KEY: "test-license", IPINFO_TOKEN: "test-token", ADMIN_ACCESS_IPINFO_ENABLED: "true",
      GUEST_LIVE_FINE_LOCATION_ENABLED: "true", GUEST_LIVE_COUNTRY_ENABLED: "true", GUEST_LIVE_RENDER_INGRESS_VERIFIED: undefined,
    };
    const previousEnvironment = Object.fromEntries(Object.keys(environment).map(key => [key, process.env[key]]));
    function setFixtureEnvironment(values: Record<string, string | undefined>) {
      for (const [key, value] of Object.entries(values)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
    setFixtureEnvironment(environment);
    resolveLocation = networkLocationResolution.resolveNetworkLocation;
    const browserIp = "8.8.4.4", mobileIp = "2606:4700:4700::1111", guestIp = "9.9.9.9", legacyGuestIp = "1.0.0.1";
    const pageIp = "4.2.2.2";
    const lookups: Array<{ host: string; address: string }> = [];
    t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
      const url = input instanceof Request ? new URL(input.url) : new URL(input);
      const address = decodeURIComponent(url.pathname.split("/").at(-1) ?? "");
      assert.ok([browserIp, mobileIp, guestIp, legacyGuestIp, pageIp].includes(address), "only an exact fixture visitor IP is eligible");
      lookups.push({ host: url.hostname, address });
      if (url.hostname === "geoip.maxmind.com") {
        return address === browserIp ? Response.json({ country: { iso_code: "NG" }, city: { names: { en: "Ikeja" } },
          subdivisions: [{ iso_code: "LA", names: { en: "Lagos State" } }] }) : new Response(null, { status: 503 });
      }
      assert.equal(url.hostname, "api.ipinfo.io", "no live provider call is authorized by this fixture");
      return Response.json(address === mobileIp ? { country_code: "GB", country: "United Kingdom" } : { country_code: "NG", country: "Nigeria" });
    });
    try {
      const at = new Date(Date.now() - 4_000);
      const newerActivity = new Date(+at + 500);
      const browserId = randomUUID(), mobileId = randomUUID();
      const existing = { ...session, createdAt: new Date(+at - 86_400_000), expiresAt: new Date(+at + 86_400_000), lastSeenAt: newerActivity };
      await db.accountSession.createMany({ data: [
        { ...existing, id: browserId, userId: ownerId, locationLabel: null },
        { ...existing, id: mobileId, userId: otherId, client: "MOBILE", platform: "ios" },
      ] });
      await db.user.update({ where: { id: otherId }, data: { role: "ADMIN" } });
      const verifiedHeartbeat = async (platform: "desktop_web" | "ios" | "android" | "mobile_web", ip: string,
        accountSessionId: string | null, guestLiveCountryCode?: string) => {
        const path = platform === "ios" || platform === "android" ? "/api/mobile/v1/presence" : "/api/identity/online-presence";
        const request = new Request("https://staging.kurioticket.com" + path, { method: "POST", headers: {
          "cf-connecting-ip": ip, "rndr-id": "presence-test-trace",
        } });
        const evidence = networkLocationResolution.getNetworkLocationEvidence(request, at);
        assert.equal(evidence.ingress, "verified-render");
        assert.equal(evidence.observation, null, "Render supplies an address, not attested geography");
        const heartbeat = { environment: "staging" as const, sourceId: randomBytes(32).toString("hex"),
          platform, accountSessionId, guestLiveCountryCode, now: at };
        const committed = await presence.recordOnlinePresence(heartbeat);
        assert.ok(committed);
        await presence.recordOnlinePresenceNetworkLocation({ ...heartbeat, ...committed }, evidence);
        return heartbeat;
      };
      const browser = await verifiedHeartbeat("desktop_web", browserIp, browserId);
      await verifiedHeartbeat("ios", mobileIp, mobileId);
      const guest = await verifiedHeartbeat("android", guestIp, null);
      const legacy = await verifiedHeartbeat("mobile_web", legacyGuestIp, null, "JP");

      const browserSession = await db.accountSession.findUniqueOrThrow({ where: { id: browserId } });
      const mobileSession = await db.accountSession.findUniqueOrThrow({ where: { id: mobileId } });
      assert.equal(browserSession.locationLabel, "Ikeja, Lagos State, Nigeria");
      assert.equal(mobileSession.locationLabel, "United Kingdom");
      for (const observed of [browserSession, mobileSession]) {
        assert.equal(observed.networkLocationObservedAt?.toISOString(), at.toISOString());
        assert.equal(observed.lastSeenAt.toISOString(), newerActivity.toISOString());
        assert.doesNotMatch(JSON.stringify(observed.networkLocation), /8\.8\.4\.4|2606:/);
      }
      const guestPresence = await db.onlinePresenceSession.findUniqueOrThrow({ where: { environment_sourceId: { environment: "staging", sourceId: guest.sourceId } } });
      assert.equal(guestPresence.networkLocationObservedAt?.toISOString(), at.toISOString());
      assert.equal(presenceLocation.readPresenceNetworkLocation(guestPresence.networkLocation, "guest", at)?.source, "ipinfo-lite");
      assert.doesNotMatch(JSON.stringify(guestPresence.networkLocation), /9\.9\.9\.9/);
      const legacyPresence = await db.onlinePresenceSession.findUniqueOrThrow({ where: { environment_sourceId: { environment: "staging", sourceId: legacy.sourceId } } });
      assert.equal(legacyPresence.guestLiveCountryObservedAt?.toISOString(), at.toISOString());
      assert.ok(!lookups.some(call => call.host === "api.ipinfo.io" && call.address === legacyGuestIp));
      const rows = await onlineRows(newerActivity);
      const countryGuest = rows.find(row => row.kind === "guest" && row.platforms.includes("android") && row.locationLabel === "Nigeria");
      assert.equal(countryGuest?.locationObservedAt, at.toISOString());
      const browserRow = rows.find(row => row.id === ownerId);
      assert.equal(browserRow?.locationLabel, "Ikeja, Lagos State, Nigeria");
      assert.equal(browserRow?.locationObservedAt, browser.now.toISOString());
      assert.equal(rows.find(row => row.id === otherId)?.locationObservedAt, at.toISOString());
      assert.equal(await db.searchHistory.count({ where: { userId: { in: [ownerId, otherId] } } }), 0);

      const deferred: Array<() => Promise<void>> = [];
      const guestVisitor = await db.visitor.create({ data: { tokenHash: randomUUID(), consentStatus: "GRANTED" } });
      const page = loadIsolatedModule<typeof import("../app/api/activity/page-views/route")>("src/app/api/activity/page-views/route.ts", {
        "next/server": { NextResponse: Response, after: (task: () => Promise<void>) => { deferred.push(task); } },
        "@/lib/activityTrackingContract": activityTracking,
        "@/lib/verifiedInteractionSearch": { matchesInteractionSearch: () => false },
        zod,
        "@/lib/prisma": prismaPort,
        "@/lib/bounded-json-body": boundedBody,
        "@/lib/rate-limit": { checkRateLimit: () => ({ allowed: true }), getClientIp: () => "fixture" },
        "@/lib/visitor-identity": visitorIdentity,
        "@/lib/pageViewCatalog": pageViewCatalog,
        "@/lib/stagingSafety": stagingSafety,
        "@/services/visitorActivityIdentity": visitorActivityIdentity,
        "@/lib/guestAccessObservation": guestAccessObservation,
        "@/lib/adminDevicePlatform": devicePlatform,
        "@/lib/networkLocationDiagnostics": networkLocationDiagnostics,
        "@/lib/networkLocationResolution": networkLocationResolution,
        "@/services/requestActivityIdentity": { resolveObservedActivityIdentity: async () => ({
          userId: null, visitorId: guestVisitor.id, applicationSource: "WEB",
        }) },
      });
      const postPage = async (eventId: string) => {
        const response = await page.POST(new Request("https://staging.kurioticket.com/api/activity/page-views", {
          method: "POST", headers: { origin: "https://staging.kurioticket.com", "sec-fetch-site": "same-origin",
            "content-type": "application/json", "cf-connecting-ip": pageIp, "rndr-id": "page-test-trace" },
          body: JSON.stringify({ eventId, pageKey: "home" }),
        }));
        assert.equal(response.status, 202);
        return (await response.json()).accepted;
      };
      const pageLocation = async (eventId: string) => {
        const result = await db.analyticsEvent.findFirstOrThrow({ where: { visitorId: guestVisitor.id,
          metadata: { path: ["eventId"], equals: eventId } } });
        return (result.metadata as { guestAccess?: { networkLocation?: unknown } } | null)?.guestAccess?.networkLocation;
      };
      const pageBefore = Date.now();
      const firstPageId = randomUUID();
      assert.equal(await postPage(firstPageId), true);
      const pageAfter = Date.now();
      assert.equal(await pageLocation(firstPageId), null, "the verified Render address is not itself a location");
      assert.equal(deferred.length, 1);
      await deferred.shift()!();
      const observedPage = readNetworkLocationObservation(await pageLocation(firstPageId));
      assert.equal(observedPage?.source, "ipinfo-lite");
      assert.equal(observedPage?.countryCode, "NG");
      assert.ok(observedPage && Date.parse(observedPage.observedAt) >= pageBefore && Date.parse(observedPage.observedAt) <= pageAfter);
      assert.doesNotMatch(JSON.stringify(await pageLocation(firstPageId)), /4\.2\.2\.2/);

      const withdrawnPageId = randomUUID();
      assert.equal(await postPage(withdrawnPageId), true);
      await db.visitor.update({ where: { id: guestVisitor.id }, data: { consentStatus: "WITHDRAWN", trackingDisabledAt: new Date() } });
      await deferred.shift()!();
      assert.equal(await pageLocation(withdrawnPageId), null, "withdrawal prevents delayed geographic writes");
      assert.equal(await postPage(randomUUID()), false);
      assert.equal(deferred.length, 0);
    } finally {
      t.mock.restoreAll();
      setFixtureEnvironment(previousEnvironment);
    }

    const legacyOwner = await db.user.create({ data: { emailVerified: requestedAt } });
    await db.accountSession.create({ data: { ...session, userId: legacyOwner.id, lastSeenAt: requestedAt, locationLabel: "Kenya" } });
    await db.$transaction([
      db.$executeRaw`ALTER TABLE "AccountSession" RENAME COLUMN "networkLocation" TO "fixtureNetworkLocation"`,
      db.$executeRaw`ALTER TABLE "AccountSession" RENAME COLUMN "networkLocationObservedAt" TO "fixtureNetworkLocationObservedAt"`,
    ]);
    try {
      const summary = await reader.loadAdminAccountRecordedLocations([legacyOwner.id]);
      assert.deepEqual(summary.get(legacyOwner.id), { locationLabel: "Kenya", locationObservedAt: null });
      const retained = await reader.loadAdminFullDeviceHistory(legacyOwner.id, { range: "all", page: 1 }, "UTC", requestedAt);
      assert.equal(retained.status, "ok");
      if (retained.status !== "ok") throw new Error("Expected compatible historic device records");
      assert.equal(retained.sessions[0].locationLabel, "Kenya");
      assert.equal(retained.sessions[0].locationObservedAt, null, "a genuinely legacy label never receives a manufactured time");
    } finally {
      await db.$transaction([
        db.$executeRaw`ALTER TABLE "AccountSession" RENAME COLUMN "fixtureNetworkLocation" TO "networkLocation"`,
        db.$executeRaw`ALTER TABLE "AccountSession" RENAME COLUMN "fixtureNetworkLocationObservedAt" TO "networkLocationObservedAt"`,
      ]);
    }
  } finally {
    await db.$disconnect();
    if (created) await control.query('DROP DATABASE "' + name + '"');
    await control.end();
  }
});
