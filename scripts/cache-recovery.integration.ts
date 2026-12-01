import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { getPrisma } from "../src/lib/prisma";
import { getHotelSearchCohort, getProviderResultWithContext } from "../src/services/travel/providerResultCache";

// This reader never exports or restores a live database. The CI workflow owns
// its disposable PostgreSQL18 service and creates a separate empty restore DB.
const [mode, expectationPath] = process.argv.slice(2);
assert.ok(mode === "capture" || mode === "verify");
assert.ok(expectationPath, "A local expectation file is required");
let target: URL;
try { target = new URL(process.env.DATABASE_URL || "http://invalid"); }
catch { throw new Error("A disposable database target is required"); }
assert.ok(target.protocol === "postgresql:" && target.hostname === "127.0.0.1" && target.port === "5432",
  "Only the fixed loopback PostgreSQL test service is permitted");
assert.ok(target.pathname === (mode === "capture" ? "/kurioticket_cache_test" : "/kurioticket_cache_restore_test"),
  "Only the mode-specific disposable database is permitted");
assert.ok(!target.search && !target.hash, "Connection query overrides are forbidden");

const search = { destination: "Mission synthetic hotel fixture", checkIn: "2035-01-01", checkOut: "2035-01-03", guests: 2, rooms: 1 };
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
let phase = "inventory";
async function main() {
  const db = getPrisma();
  try {
    const hotels = await getHotelSearchCohort(search);
    assert.equal(hotels.length, 10_205, "Restore must retain every complete-cohort row");
    const first = hotels[0], last = hotels[10_204];
    const match = /^kayak-sandbox:([0-9a-f-]{36}):0$/.exec(first.id);
    assert.ok(match, "Only the synthetic fixture snapshot is expected");
    const prefix = `kayak-sandbox:${match[1]}:`;
    assert.equal(await db.providerResultCache.count({ where: { resultId: { startsWith: prefix } } }), 0,
      "Individual-row absence proves the durable cohort fallback, without a process-local cache");
    phase = "selected-details";
    for (const selected of [first, hotels[5102], last]) {
      const details = await getProviderResultWithContext("hotel", selected.id);
      assert.deepEqual(details?.result, selected); assert.deepEqual(details?.searchContext, search);
    }
    phase = "criteria-and-expiry";
    assert.equal(await getProviderResultWithContext("hotel", first.id.replace(match[1], randomUUID())), null);
    assert.deepEqual(await getHotelSearchCohort({ ...search, checkOut: "2035-01-04" }, undefined, first.id), []);
    assert.equal(await getProviderResultWithContext("hotel", first.id, Date.now() + 31 * 60_000), null);
    phase = "flight-records";
    const flights = await db.flightResultCache.findMany({ orderBy: { publicResultId: "asc" }, select: {
      publicResultId: true, normalizedResult: true, searchContext: true, searchKey: true, itineraryKey: true, expiresAt: true,
    } });
    assert.equal(flights.length, 103);
    const actual = { version: 1, hotelRows: hotels.length, hotelDigest: digest(hotels),
      selectedDetailsDigest: digest([first, hotels[5102], last]), flightRows: flights.length, flightDigest: digest(flights) };
    phase = "expectation";
    if (mode === "capture") await writeFile(expectationPath, JSON.stringify(actual));
    else assert.deepEqual(actual, JSON.parse(await readFile(expectationPath, "utf8")),
      "Fresh-process restored inventory, variants and flight expiries must match the independent source snapshot");
    console.info(JSON.stringify({ event: "synthetic-cache-recovery", mode, hotelRows: hotels.length, flightRows: flights.length,
      scope: "Disposable fixture only; not a live managed-backup or full-schema recovery acceptance" }));
  } finally { await db.$disconnect(); }
}
main().catch(() => { console.error(JSON.stringify({ event: "synthetic-cache-recovery-failed", phase })); process.exitCode = 1; });
