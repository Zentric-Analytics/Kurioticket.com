import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { getPrisma } from "../src/lib/prisma";
import { rememberProviderResults, getProviderResult, getProviderResultWithContext, rememberHotelSearchCohort, getHotelSearchCohort, getHotelHandoffResult } from "../src/services/travel/providerResultCache";
import type { NormalizedHotelResult } from "../src/lib/types";
import { createPrismaFlightCacheBackend, type SharedFlightCacheRecord } from "../src/lib/searchCache";
import { GET as hotelDetails } from "../src/app/api/hotels/details/route";
import { deleteExpiredCacheBatch } from "../src/lib/cacheMaintenance";
import { persistHotelInventory } from "../src/services/travel/persistHotelInventory";
import type { HotelSnapshotHandoffOrigin } from "../src/services/travel/hotelOperationalBinding";
import { fork } from "node:child_process";
import { HotelSnapshotPublicationError, HOTEL_SNAPSHOT_CERTIFICATE_KEY, HOTEL_SNAPSHOT_CERTIFICATE } from "../src/services/travel/hotelSnapshotPublication";
import type { Prisma } from "../src/generated/prisma/client";

function pausedSnapshotWriter(key: string, results: NormalizedHotelResult[], search: Parameters<typeof rememberHotelSearchCohort>[1]) {
  const child = fork(new URL("./hotel-snapshot-race-child.ts", import.meta.url), [], {
    execArgv: ["--import", "jiti/register"], stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  let wasCaptured = false; let wasCompleted = false;
  let captured!: () => void; let failCaptured!: (error: Error) => void;
  let complete!: (rejected: boolean) => void; let failComplete!: (error: Error) => void;
  const ready = new Promise<void>((resolve, reject) => { captured = resolve; failCaptured = reject; });
  const done = new Promise<boolean>((resolve, reject) => { complete = resolve; failComplete = reject; });
  void ready.catch(() => {}); void done.catch(() => {});
  const fail = () => { const error = new Error("Isolated snapshot child failed"); failCaptured(error); failComplete(error); };
  const watchdog = setTimeout(() => { fail(); child.kill(); }, 25_000);
  child.on("message", (message: { kind?: string; rejected?: boolean }) => {
    if (message.kind === "captured") { wasCaptured = true; captured(); }
    if (message.kind === "completed") { wasCompleted = true; complete(message.rejected === true); }
  });
  child.on("error", fail);
  const exited = new Promise<void>((resolve, reject) => child.on("exit", code => {
    clearTimeout(watchdog); if (code !== 0 || !wasCaptured || !wasCompleted) { fail(); reject(new Error("Isolated snapshot child exit failed")); } else resolve();
  }));
  void exited.catch(() => {});
  child.send({ kind: "init", value: { key, results, search } });
  return { ready, done, exited, resume: () => { if (child.connected) child.send({ kind: "resume" }); }, dispose: () => { clearTimeout(watchdog); if (child.exitCode === null && !child.killed) child.kill(); } };
}

// Deliberately refuse non-disposable targets, including all Render hosts.
const target = new URL(process.env.DATABASE_URL || "http://invalid");
assert.ok(["localhost", "127.0.0.1"].includes(target.hostname));
assert.equal(target.pathname, "/kurioticket_cache_test");
assert.equal(target.protocol, "postgresql:");
assert.equal(target.search, "", "Connection query overrides are forbidden");
assert.equal(target.hash, "");

test("PostgreSQL persists every batched offer, duplicate update and complete cohort", async t => {
  const db = getPrisma();
  try {
    await db.$executeRawUnsafe(`CREATE TABLE "ProviderResultCache" (
      "cacheKey" text PRIMARY KEY, "vertical" text NOT NULL, "resultId" text NOT NULL,
      "normalizedResult" jsonb NOT NULL, "searchContext" jsonb,
      "expiresAt" timestamp(3) NOT NULL, "createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" timestamp(3) NOT NULL, UNIQUE ("vertical", "resultId")
    )`);
    const results: NormalizedHotelResult[] = Array.from({ length: 1042 }, (_, i) => ({
      id: `integration-${i}`, name: `Hotel ${i}`, pricePerNight: i + 1, totalPrice: i + 1,
      provider: "Synthetic", currency: "USD", bookingUrl: "https://example.com", partnerRedirectUrl: "https://example.com",
      rating: 4, location: "Test city", amenities: [], roomType: randomBytes(1024).toString("hex"), cancellationInfo: "Test policy",
      valueScore: 80, travelConfidenceScore: 80, arrivalSuitabilityScore: 80, recommendationReasons: [], badges: [],
    }));
    const search = { destination: "Synthetic test city", checkIn: "2030-01-01", checkOut: "2030-01-02", guests: 1, rooms: 1 };
    await rememberProviderResults("hotel", [...results, { ...results[0], pricePerNight: 999 }], search);
    assert.equal(await db.providerResultCache.count(), 1042);
    assert.deepEqual((await getProviderResultWithContext("hotel", results[1041].id))?.result, results[1041]);
    assert.equal((await getProviderResultWithContext<{ pricePerNight: number }>("hotel", results[0].id))?.result.pricePerNight, 999);
    await rememberHotelSearchCohort(results, search);
    assert.deepEqual(await getHotelSearchCohort(search), results);
    const updatedCohort = results.map(result => ({ ...result, cancellationInfo: "Updated policy" }));
    await rememberHotelSearchCohort(updatedCohort, search);
    assert.deepEqual(await getHotelSearchCohort(search), updatedCohort);
    const manifestRow = await db.providerResultCache.findFirstOrThrow({ where: {
      resultId: { startsWith: "__hotel-search-cohort__:", not: { contains: ":chunk:" } },
    } });
    const manifest = manifestRow.normalizedResult as { generation: string; chunks: number; format: string };
    assert.equal(manifest.format, "gzip-chunks-v1");
    assert.ok(manifest.chunks > 8, "exercise more than one bounded chunk-write batch");
    const firstChunk = await db.providerResultCache.findUniqueOrThrow({ where: {
      cacheKey: `${manifestRow.cacheKey}:chunk:${manifest.generation}:0`,
    } });
    assert.ok(Buffer.byteLength(JSON.stringify(firstChunk.normalizedResult)) <= 87386);
    await db.providerResultCache.delete({ where: { cacheKey: firstChunk.cacheKey } });
    assert.deepEqual(await getHotelSearchCohort(search), [], "missing chunk must never expose a partial result set");
    await db.providerResultCache.create({ data: firstChunk as never });
    assert.deepEqual(await getHotelSearchCohort(search), updatedCohort);
    await db.$executeRawUnsafe(`CREATE FUNCTION reject_manifest() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW."normalizedResult"->>'format' = 'gzip-chunks-v1' THEN RAISE EXCEPTION 'synthetic publish failure'; END IF; RETURN NEW; END $$`);
    await db.$executeRawUnsafe(`CREATE TRIGGER reject_manifest BEFORE INSERT OR UPDATE ON "ProviderResultCache" FOR EACH ROW EXECUTE FUNCTION reject_manifest()`);
    await rememberHotelSearchCohort(results, search);
    await db.$executeRawUnsafe('DROP TRIGGER reject_manifest ON "ProviderResultCache"');
    assert.deepEqual(await getHotelSearchCohort(search), updatedCohort, "failed publication preserves the previous complete generation");
    await new Promise(resolve => setTimeout(resolve, 5100));
    // A later search must not overwrite the first search's distinct result identity.
    await rememberProviderResults("hotel", [{ id: "second-search", name: "Other hotel" }], search);
    assert.deepEqual((await getProviderResultWithContext("hotel", results[1041].id))?.result, results[1041]);
    // Repeat the same criteria with fresh provider IDs, then resolve an older
    // offer on a worker with no in-memory hotel cache.
    const original = { ...results[0], id: "kayak-sandbox:original:one", provider: "KAYAK sandbox", propertyGroupId: "original:hotel" };
    if (original.inventoryKind === "discovery") throw new Error("Expected priced inventory");
    const sibling = { ...original, id: "kayak-sandbox:original:two", totalPrice: 280, roomType: "Suite" };
    const newer = { ...original, id: "kayak-sandbox:newer:one", propertyGroupId: "newer:hotel" };
    await rememberProviderResults("hotel", [original, sibling], search);
    assert.equal(await rememberHotelSearchCohort([original, sibling], search), true);
    assert.equal(await rememberHotelSearchCohort([newer], search), true);
    assert.deepEqual(await getHotelSearchCohort(search), [newer]);
    assert.deepEqual(await getHotelSearchCohort(search, undefined, original.id), [original, sibling]);
    assert.deepEqual(await getHotelSearchCohort(search, undefined, "kayak-sandbox:missing:one"), []);
    const params = new URLSearchParams({ id: original.id, ...search, guests: "1", rooms: "1" });
    const response = await hotelDetails(new Request(`https://kurioticket.test/api/hotels/details?${params}`));
    assert.equal(response.status, 200);
    const details = await response.json();
    assert.deepEqual(details.propertyOffers.map((offer: { hotel: { id: string } }) => offer.hotel.id), [original.id, sibling.id]);
    assert.equal(details.propertyOffers[1].hotel.totalPrice, 280);
    assert.equal(details.propertyOffers[1].hotel.roomType, "Suite");
    assert.deepEqual(await getHotelSearchCohort(search, Date.now() + 31 * 60_000, original.id), []);
    await t.test("independent PostgreSQL writers cannot regress snapshots, initial aliases or expiration", async () => {
      for (const scenario of ["delayed", "initial", "divergent", "expiry"] as const) {
        const snapshot = randomUUID();
        const raceSearch = { ...search, destination: "Synthetic race " + snapshot };
        const offer = (suffix: string, price: number): NormalizedHotelResult => ({
          ...results[0], id: `kayak-sandbox:${snapshot}:${suffix}`, propertyGroupId: `${snapshot}:property`, provider: "KAYAK sandbox",
          inventoryKind: "bookable", pricePerNight: price, totalPrice: price, currency: "USD",
          bookingUrl: "https://example.test/deal", partnerRedirectUrl: "https://example.test/deal",
        });
        const first = offer("a", 100), second = offer("b", 120), third = offer("c", 140);
        assert.equal(await rememberHotelSearchCohort([first], raceSearch), true);
        const manifest = await db.providerResultCache.findFirstOrThrow({ where: { resultId: { endsWith: ":snapshot:" + snapshot } } });
        const lookupKey = `hotel:__hotel-snapshot-lookup-v1__:${snapshot}`;
        if (scenario === "initial") await db.providerResultCache.deleteMany({ where: { OR: [
          { resultId: { contains: ":snapshot:" + snapshot } }, { cacheKey: lookupKey },
        ] } });
        const child = pausedSnapshotWriter(manifest.cacheKey, [first, second], raceSearch);
        try {
          await child.ready;
          if (scenario === "expiry") {
            await db.providerResultCache.update({ where: { cacheKey: manifest.cacheKey }, data: { expiresAt: new Date(Date.now() - 1) } });
          } else {
            if (scenario === "delayed") assert.equal(await rememberHotelSearchCohort([first, second], raceSearch), true);
            assert.equal(await rememberHotelSearchCohort(scenario === "divergent" ? [first, third] : [first, second, third], raceSearch), true);
          }
          const before = await db.providerResultCache.findUniqueOrThrow({ where: { cacheKey: lookupKey } });
          child.resume();
          assert.equal(await child.done, true, "the stale child must reject its certificate");
          await child.exited;
          assert.deepEqual(await db.providerResultCache.findUniqueOrThrow({ where: { cacheKey: lookupKey } }), before,
            "a rejected manifest must not mutate its lookup, context or TTL");
          const expected = scenario === "expiry" ? [] : scenario === "divergent" ? [first, third] : [first, second, third];
          assert.deepEqual(await getHotelSearchCohort(raceSearch, undefined, first.id), expected);
          assert.equal(await db.providerResultCache.count({ where: { resultId: { in: [first.id, second.id, third.id] } } }), 0);
          if (expected.length) {
            assert.deepEqual((await getProviderResultWithContext("hotel", third.id))?.result, third);
            const params = new URLSearchParams({ id: first.id, ...raceSearch, guests: "1", rooms: "1" });
            const response = await hotelDetails(new Request(`https://kurioticket.test/api/hotels/details?${params}`));
            assert.equal(response.status, 200);
            const payload = await response.json();
            assert.deepEqual(payload.propertyOffers.map((offer: { hotel: { id: string } }) => offer.hotel.id), expected.map(row => row.id));
            if (scenario === "divergent") assert.equal(await getProviderResultWithContext("hotel", second.id), null);
          } else assert.equal(await getProviderResultWithContext("hotel", first.id), null);
        } finally { child.dispose(); }
      }
    });
    await t.test("fresh individual certificates stay sticky and cannot bypass expired or missing cohorts", async () => {
      const snapshot = randomUUID(); const strictSearch = { ...search, destination: "Synthetic certificate " + snapshot };
      const first = { ...results[0], id: `kayak-sandbox:${snapshot}:a`, provider: "KAYAK sandbox", propertyGroupId: snapshot + ":property" };
      const sibling = { ...first, id: `kayak-sandbox:${snapshot}:b` };
      const scalar = { ...first, id: `kayak-sandbox:${snapshot}:c` };
      const later = Date.now() + 60_000;
      await rememberProviderResults("hotel", [first], [HOTEL_SNAPSHOT_CERTIFICATE_KEY], later, { requireComplete: true });
      await rememberProviderResults("hotel", [sibling], HOTEL_SNAPSHOT_CERTIFICATE_KEY, later, { requireComplete: true });
      await rememberProviderResults("hotel", [scalar], strictSearch, later, { requireComplete: true });
      assert.equal(await rememberHotelSearchCohort([first, sibling, scalar], strictSearch), true);
      for (const offer of [first, sibling, scalar]) {
        const upgraded = await db.providerResultCache.findUniqueOrThrow({ where: { cacheKey: "hotel:" + offer.id } });
        assert.equal((upgraded.searchContext as Record<string, unknown>)[HOTEL_SNAPSHOT_CERTIFICATE_KEY], HOTEL_SNAPSHOT_CERTIFICATE,
          "publication must upgrade legacy object, key-containing array and scalar contexts before optional writes run");
      }
      await rememberProviderResults("hotel", [first, sibling, scalar], strictSearch, later, { requireComplete: true, requiresHotelSnapshot: true });
      const individualKey = "hotel:" + first.id;
      const individual = await db.providerResultCache.findUniqueOrThrow({ where: { cacheKey: individualKey } });
      assert.equal((individual.searchContext as Record<string, unknown>)[HOTEL_SNAPSHOT_CERTIFICATE_KEY], HOTEL_SNAPSHOT_CERTIFICATE);
      const afterCohortExpiry = Date.now() + 30 * 60_000 + 1000;
      assert.ok(individual.expiresAt.getTime() > afterCohortExpiry);
      assert.equal(await getProviderResult("hotel", first.id, afterCohortExpiry), null);
      assert.equal(await getProviderResultWithContext("hotel", first.id, afterCohortExpiry), null);
      await rememberProviderResults("hotel", [{ ...first, totalPrice: 999 } as NormalizedHotelResult], strictSearch, later, { requireComplete: true });
      const updated = await db.providerResultCache.findUniqueOrThrow({ where: { cacheKey: individualKey } });
      assert.equal((updated.searchContext as Record<string, unknown>)[HOTEL_SNAPSHOT_CERTIFICATE_KEY], HOTEL_SNAPSHOT_CERTIFICATE,
        "a compatible unmarked upsert must retain an existing certificate requirement");
      assert.deepEqual(await getProviderResult("hotel", first.id), first);
      assert.deepEqual(await getProviderResultWithContext("hotel", first.id), { result: first, searchContext: strictSearch });
      await rememberProviderResults("hotel", [first], null, later, { requireComplete: true });
      const nullContextUpdate = await db.providerResultCache.findUniqueOrThrow({ where: { cacheKey: individualKey } });
      assert.equal((nullContextUpdate.searchContext as Record<string, unknown>)[HOTEL_SNAPSHOT_CERTIFICATE_KEY], HOTEL_SNAPSHOT_CERTIFICATE,
        "null/scalar context concatenation must not turn the certificate into an unmarked JSON array");
      const manifest = await db.providerResultCache.findFirstOrThrow({ where: { resultId: { endsWith: ":snapshot:" + snapshot } } });
      await db.providerResultCache.update({ where: { cacheKey: manifest.cacheKey }, data: { expiresAt: new Date(0) } });
      assert.equal(await getProviderResult("hotel", first.id), null);
      assert.deepEqual(await getHotelSearchCohort(strictSearch, undefined, first.id), []);
      const params = new URLSearchParams({ id: first.id, ...strictSearch, guests: "1", rooms: "1" });
      assert.equal((await hotelDetails(new Request(`https://kurioticket.test/api/hotels/details?${params}`))).status, 404);
      await db.providerResultCache.update({ where: { cacheKey: manifest.cacheKey }, data: { expiresAt: manifest.expiresAt } });
      const chunk = await db.providerResultCache.findFirstOrThrow({ where: { resultId: { startsWith: manifest.resultId + ":chunk:" } } });
      await db.providerResultCache.delete({ where: { cacheKey: chunk.cacheKey } });
      assert.equal(await getProviderResultWithContext("hotel", first.id), null);
      assert.equal((await hotelDetails(new Request(`https://kurioticket.test/api/hotels/details?${params}`))).status, 404);
      await db.providerResultCache.delete({ where: { cacheKey: `hotel:__hotel-snapshot-lookup-v1__:${snapshot}` } });
      await db.providerResultCache.update({ where: { cacheKey: individualKey }, data: { searchContext: { ...strictSearch, [HOTEL_SNAPSHOT_CERTIFICATE_KEY]: false } } });
      assert.equal(await getProviderResult("hotel", first.id), null);
      assert.equal(await getProviderResultWithContext("hotel", first.id), null);
    });
    await t.test("snapshot-only PostgreSQL readers preserve details/context and atomic lookup publication", async () => {
      const snapshot = randomUUID();
      const deferredSearch = { ...search, destinationId: "place:fixture", guests: 2, adults: 1, children: 1 };
      const deferred = { ...original, id: `kayak-sandbox:${snapshot}:deferred`, propertyGroupId: `${snapshot}:hotel` };
      const publishedAt = Date.now();
      const origin: HotelSnapshotHandoffOrigin = {
        binding: { requestId: randomUUID(), bindingId: randomUUID(), sessionId: randomUUID(),
          userId: null, transport: "android", originProduct: "hotel", environment: "staging",
          expiresAt: publishedAt + 60 * 60_000 },
        legacyExpiresAt: publishedAt + 200,
      };
      const certified: number[] = [];
      const onCertified = (expiresAt: number) => { certified.push(expiresAt); };
      assert.equal(await rememberHotelSearchCohort([deferred], deferredSearch, publishedAt, { snapshot, origin, onCertified }), true);
      const afterPrivateExpiry = await getHotelHandoffResult(deferred.id, origin.legacyExpiresAt + 1);
      assert.deepEqual(afterPrivateExpiry?.authorization, origin, "the manifest keeps origin after the private compatibility deadline");
      assert.ok(afterPrivateExpiry?.generation?.id);
      assert.deepEqual(certified, [publishedAt + 30 * 60_000]);
      assert.equal(afterPrivateExpiry.expiresAt, certified[0]);
      assert.equal(await db.providerResultCache.findUnique({ where: { cacheKey: "hotel:" + deferred.id } }), null);
      assert.deepEqual(await getProviderResultWithContext("hotel", deferred.id), { result: deferred, searchContext: deferredSearch });
      const query = new URLSearchParams({ id: deferred.id, ...search, guests: "2", rooms: "1" });
      const response = await hotelDetails(new Request(`https://kurioticket.test/api/hotels/details?${query}`));
      assert.equal(response.status, 200);
      assert.equal((await response.json()).hotel.id, deferred.id);
      assert.equal(await getProviderResultWithContext("hotel", deferred.id.replace(snapshot, randomUUID())), null);

      const lookupKey = `hotel:__hotel-snapshot-lookup-v1__:${snapshot}`;
      const lookup = await db.providerResultCache.findUniqueOrThrow({ where: { cacheKey: lookupKey } });
      await db.providerResultCache.update({ where: { cacheKey: lookupKey }, data: { expiresAt: new Date(0) } });
      assert.equal(await getProviderResultWithContext("hotel", deferred.id), null);
      await db.providerResultCache.update({ where: { cacheKey: lookupKey }, data: { expiresAt: lookup.expiresAt } });
      assert.deepEqual((await getProviderResultWithContext("hotel", deferred.id))?.result, deferred);

      await db.$executeRawUnsafe(`CREATE FUNCTION reject_snapshot_lookup() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN IF NEW."normalizedResult"->>'format' = 'hotel-snapshot-lookup-v1' THEN RAISE EXCEPTION 'synthetic lookup failure'; END IF; RETURN NEW; END $$`);
      await db.$executeRawUnsafe(`CREATE TRIGGER reject_snapshot_lookup BEFORE INSERT OR UPDATE ON "ProviderResultCache" FOR EACH ROW EXECUTE FUNCTION reject_snapshot_lookup()`);
      const failedSnapshot = randomUUID();
      const failed = { ...deferred, id: `kayak-sandbox:${failedSnapshot}:failed`, propertyGroupId: `${failedSnapshot}:hotel` };
      try {
        await assert.rejects(rememberHotelSearchCohort([failed], deferredSearch, Date.now(),
          { snapshot: failedSnapshot, origin, onCertified }), HotelSnapshotPublicationError);
        assert.deepEqual(certified, [publishedAt + 30 * 60_000], "rolled-back publication cannot issue authorization");
        assert.equal(await db.providerResultCache.count({ where: { resultId: { endsWith: ":snapshot:" + failedSnapshot } } }), 0,
          "a rejected lookup must roll back its same-statement complete manifest");
        assert.equal(await db.providerResultCache.findUnique({ where: { cacheKey: `hotel:__hotel-snapshot-lookup-v1__:${failedSnapshot}` } }), null);
        assert.equal(await getProviderResultWithContext("hotel", failed.id), null);
      } finally { await db.$executeRawUnsafe('DROP TRIGGER reject_snapshot_lookup ON "ProviderResultCache"'); }
      // Let the intentional publication failure's circuit cooldown expire so
      // the following lock test still exercises a genuine database timeout.
      await new Promise(resolve => setTimeout(resolve, 5100));
    });
    await t.test("committed exact Car rows keep their original search and cache deadline", async () => {
      const original = { id: `kayak-sandbox:${randomUUID()}:vehicle`, offers: [{ id: "rate-first" }] };
      const independent = { id: `kayak-sandbox:${randomUUID()}:vehicle`, offers: [{ id: "rate-second" }] };
      const first = { pickupLocation: "Same airport", handoffSearchBinding: { bindingId: randomUUID() } };
      const second = { pickupLocation: "Same airport", handoffSearchBinding: { bindingId: randomUUID() } };
      const publishedAt = Date.now();
      const deadline = publishedAt + 30 * 60_000;
      const deadlines: number[] = [];
      const options = { onCarRowsCommitted: (expiresAt: number) => { deadlines.push(expiresAt); } };
      await rememberProviderResults("car", [original], first, publishedAt, options);
      assert.deepEqual(deadlines, [deadline]);
      await rememberProviderResults("car", [{ ...original, offers: independent.offers }], second, publishedAt + 1000, options);
      assert.deepEqual(deadlines, [deadline], "a conflicting publication cannot issue authorization");
      await rememberProviderResults("car", [original], first, publishedAt + 1000, options);
      assert.deepEqual(deadlines, [deadline], "a retry cannot extend the original result's deadline");
      await rememberProviderResults("car", [independent], second, publishedAt + 1000, options);
      assert.deepEqual(deadlines, [deadline, deadline + 1000]);
      assert.deepEqual(await getProviderResultWithContext("car", original.id, deadline - 1), {
        result: original, searchContext: first, expiresAt: new Date(deadline),
      });
      assert.equal(await getProviderResultWithContext("car", original.id, deadline), null);
      assert.deepEqual(await getProviderResultWithContext("car", independent.id, deadline), {
        result: independent, searchContext: second, expiresAt: new Date(deadline + 1000),
      });
    });
    // A blocked database must not hold the response indefinitely or proceed
    // with thousands of queued writes. Use only this disposable table.
    let releaseLock!: () => void;
    let confirmLock!: () => void;
    const held = new Promise<void>(resolve => { releaseLock = resolve; });
    const acquired = new Promise<void>(resolve => { confirmLock = resolve; });
    const lock = db.$transaction(async tx => {
      await tx.$executeRawUnsafe('LOCK TABLE "ProviderResultCache" IN ACCESS EXCLUSIVE MODE');
      confirmLock();
      await held;
    }, { timeout: 15_000 });
    await acquired;
    const started = Date.now();
    try {
      await rememberProviderResults("hotel", Array.from({ length: 200 }, (_, i) => ({ id: `blocked-${i}` })), search);
      assert.ok(Date.now() - started < 7000, "cache write must terminate within its bounded database deadline");
    } finally { releaseLock(); await lock; }
    assert.equal(await db.providerResultCache.count({ where: { resultId: { startsWith: "blocked-" } } }), 0);
  } finally { await db.$disconnect(); }
});

test("flight cache batches commit all identities and roll back a later batch failure", async () => {
  // The preceding lock-timeout test deliberately opens the shared circuit.
  await new Promise(resolve => setTimeout(resolve, 5100));
  const db = getPrisma();
  try {
    await db.$executeRawUnsafe(`CREATE TABLE "FlightResultCache" (
      "publicResultId" text PRIMARY KEY, "normalizedResult" jsonb NOT NULL,
      "searchContext" jsonb, "searchKey" text, "itineraryKey" text NOT NULL,
      "expiresAt" timestamp(3) NOT NULL, "createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`);
    const backend = createPrismaFlightCacheBackend();
    const records = Array.from({ length: 103 }, (_, i): SharedFlightCacheRecord => ({
      publicResultId: `flight-integration-${i}`, normalizedResult: { id: `flight-integration-${i}` } as never,
      searchContext: null, searchKey: null, itineraryKey: "test", expiresAt: Date.now() + 60_000,
    }));
    assert.deepEqual(await backend.write(records), records.map(record => record.publicResultId));
    assert.equal(await db.flightResultCache.count(), 103);
    const invalid = records.slice(0, 100).map((record, i) => ({ ...record, publicResultId: i < 50 ? `rollback-${i}` : "duplicate-in-second-batch" }));
    await assert.rejects(backend.write(invalid));
    assert.equal(await db.flightResultCache.count(), 103, "no first-batch rows may survive failure of the second batch");
    const cutoff = new Date("2020-01-01T00:00:00Z");
    await db.$executeRaw`INSERT INTO "FlightResultCache" ("publicResultId", "normalizedResult", "itineraryKey", "expiresAt")
      SELECT 'expired-' || n, '{}'::jsonb, 'test', ${cutoff} FROM generate_series(1, 205) n`;
    const first = await deleteExpiredCacheBatch(cutoff, db);
    assert.equal(first.flights, 200);
    assert.equal(await db.flightResultCache.count(), 108, "all 103 valid rows survive");
    const second = await deleteExpiredCacheBatch(cutoff, db);
    assert.equal(second.flights, 5);
    assert.equal(await db.flightResultCache.count(), 103);
    assert.ok(await db.providerResultCache.count() > 0, "valid provider records survive");
    await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT true AS locked FROM pg_advisory_xact_lock(6213, 1)`;
      assert.equal((await deleteExpiredCacheBatch(cutoff, db)).skipped, true);
    });
  } finally { await db.$disconnect(); }
});

test("a representative complete hotel cohort supports exact cold details while deferred individual writes fail", async () => {
  // Synthetic PostgreSQL-only inventory. This is not a supplier acceptance run
  // and does not enable HOTEL_DEFER_INDIVIDUAL_WRITES in any environment.
  // The preceding flight rollback intentionally opens the shared cache circuit.
  await new Promise(resolve => setTimeout(resolve, 5100));
  const db = getPrisma();
  const snapshot = randomUUID();
  const prefix = `kayak-sandbox:${snapshot}:`;
  const search = { destination: "Mission synthetic hotel fixture", checkIn: "2035-01-01", checkOut: "2035-01-03", guests: 2, rooms: 1 };
  const results: NormalizedHotelResult[] = Array.from({ length: 10_205 }, (_, index) => ({
    id: `${prefix}${index}`, propertyGroupId: `${snapshot}:property-${Math.floor(index / 4)}`,
    name: `Synthetic property ${Math.floor(index / 4)}`, provider: "KAYAK sandbox", currency: "USD",
    pricePerNight: 100 + index / 100, totalPrice: 200 + index / 50,
    bookingUrl: "https://example.invalid/synthetic", partnerRedirectUrl: "https://example.invalid/synthetic",
    rating: 4, location: "Synthetic city", amenities: [randomBytes(128).toString("hex")],
    roomType: `Fixture variant ${index % 4}`, cancellationInfo: `Fixture policy ${index % 3}`,
    valueScore: 80, travelConfidenceScore: 80, arrivalSuitabilityScore: 80, recommendationReasons: [], badges: [],
  }));
  const deferred: Array<() => Promise<void>> = [];
  try {
    await persistHotelInventory(
      () => rememberHotelSearchCohort(results, search),
      requireComplete => rememberProviderResults("hotel", results, search, Date.now(), { requireComplete }),
      task => { deferred.push(task); },
    );
    assert.equal(deferred.length, 1, "complete publication must precede scheduling optional rows");
    assert.equal(await db.providerResultCache.count({ where: { resultId: { startsWith: prefix } } }), 0);
    assert.deepEqual(await getHotelSearchCohort(search, undefined, results[0].id), results);
    // Read through the durable fallback without rememberHotels or an individual row.
    for (const index of [0, 97, 5102, 10_204]) {
      const selected = await getProviderResultWithContext("hotel", results[index].id);
      assert.deepEqual(selected?.result, results[index]); assert.deepEqual(selected?.searchContext, search);
    }
    const params = new URLSearchParams({ ...search, guests: "2", rooms: "1", id: results[0].id });
    const response = await hotelDetails(new Request(`https://kurioticket.test/api/hotels/details?${params}`));
    assert.equal(response.status, 200);
    const details = await response.json();
    assert.deepEqual(details.propertyOffers.map((offer: { hotel: { id: string; totalPrice: number; roomType: string } }) =>
      [offer.hotel.id, offer.hotel.totalPrice, offer.hotel.roomType]),
    results.slice(0, 4).map(row => [row.id, row.totalPrice, row.roomType]));

    // Only the disposable loopback database above can reach this trigger.
    // Sequence advancement survives rollback, proving the failing DB write ran.
    await db.$executeRawUnsafe('CREATE SEQUENCE deferred_individual_attempts');
    await db.$executeRawUnsafe(`CREATE FUNCTION reject_deferred_individual() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW."resultId" LIKE '${prefix}%' THEN PERFORM nextval('deferred_individual_attempts'); RAISE EXCEPTION 'synthetic optional individual failure'; END IF; RETURN NEW; END $$`);
    await db.$executeRawUnsafe('CREATE TRIGGER reject_deferred_individual BEFORE INSERT OR UPDATE ON "ProviderResultCache" FOR EACH ROW EXECUTE FUNCTION reject_deferred_individual()');
    try {
      await deferred[0]();
      const attempts = await db.$queryRaw<Array<{ is_called: boolean }>>`SELECT is_called FROM deferred_individual_attempts`;
      assert.equal(attempts[0]?.is_called, true, "optional writer must reach the intentional PostgreSQL failure");
      assert.equal(await db.providerResultCache.count({ where: { resultId: { startsWith: prefix } } }), 0);
      assert.deepEqual((await getProviderResultWithContext("hotel", results[10_204].id))?.result, results[10_204]);
      assert.deepEqual(await getHotelSearchCohort(search, undefined, results[0].id), results);
      assert.deepEqual(await getHotelSearchCohort({ ...search, checkOut: "2035-01-04" }, undefined, results[0].id), []);
      assert.equal(await getProviderResultWithContext("hotel", results[0].id, Date.now() + 31 * 60_000), null);
    } finally {
      await db.$executeRawUnsafe('DROP TRIGGER reject_deferred_individual ON "ProviderResultCache"');
      await db.$executeRawUnsafe('DROP FUNCTION reject_deferred_individual()');
      await db.$executeRawUnsafe('DROP SEQUENCE deferred_individual_attempts');
    }
    // Separate setup from the runtime measurement: populate an already-existing
    // legacy cohort, then certify it through the actual bounded publication path.
    await new Promise(resolve => setTimeout(resolve, 5100));
    const upgradeSnapshot = randomUUID(), upgradePrefix = `kayak-sandbox:${upgradeSnapshot}:`;
    const upgradeSearch = { ...search, destination: "Mission synthetic legacy upgrade fixture" };
    const upgrade = results.map((row, index) => ({ ...row, id: upgradePrefix + index, propertyGroupId: `${upgradeSnapshot}:property-${Math.floor(index / 4)}` }));
    for (let offset = 0; offset < upgrade.length; offset += 100) await db.providerResultCache.createMany({ data: upgrade.slice(offset, offset + 100).map(row => ({
      cacheKey: "hotel:" + row.id, vertical: "hotel", resultId: row.id,
      normalizedResult: row as unknown as Prisma.InputJsonValue, searchContext: upgradeSearch,
      expiresAt: new Date(Date.now() + 30 * 60_000), updatedAt: new Date(),
    })) });
    const publicationStarted = performance.now();
    assert.equal(await rememberHotelSearchCohort(upgrade, upgradeSearch), true);
    const publicationMs = performance.now() - publicationStarted;
    const marked = await db.$queryRaw<Array<{ count: number }>>`SELECT count(*)::int AS count FROM "ProviderResultCache"
      WHERE "vertical" = 'hotel' AND "resultId" LIKE ${upgradePrefix + "%"}
        AND jsonb_typeof("searchContext") = 'object' AND "searchContext" ->> ${HOTEL_SNAPSHOT_CERTIFICATE_KEY}::text = ${HOTEL_SNAPSHOT_CERTIFICATE}::text`;
    assert.equal(marked[0].count, upgrade.length);
    const plans = await db.$queryRaw<Array<{ "QUERY PLAN": Array<Record<string, unknown>> }>>`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
      UPDATE "ProviderResultCache" SET "updatedAt" = "updatedAt"
      WHERE "vertical" = 'hotel' AND "resultId" LIKE ${upgradePrefix + "%"}
        AND NOT COALESCE(jsonb_typeof("searchContext") = 'object' AND "searchContext" ? ${HOTEL_SNAPSHOT_CERTIFICATE_KEY}::text, false)`;
    const plan = plans[0]["QUERY PLAN"][0]; const nodes: string[] = [];
    const visit = (node: unknown) => { if (!node || typeof node !== "object") return;
      const value = node as Record<string, unknown>; if (typeof value["Node Type"] === "string") nodes.push(value["Node Type"]);
      if (Array.isArray(value.Plans)) value.Plans.forEach(visit);
    };
    visit(plan.Plan);
    assert.equal(typeof plan["Execution Time"], "number");
    assert.ok(nodes.includes("ModifyTable"));
    console.info("[hotel-snapshot:legacy-upgrade-profile]", JSON.stringify({ synthetic: true, postgres: 18, rows: upgrade.length,
      publicationMs, alreadyMarkedScanMs: plan["Execution Time"], planNodes: nodes, scope: "Isolated CI fixture; not Render latency or a supplier load test" }));
  } finally { await db.$disconnect(); }
});
