import { productionSandboxInventory } from "@/lib/productionSandboxPolicy";
import { createHash, randomUUID } from "node:crypto";
import { hotelOccupancy } from "@/lib/hotels/hotelOccupancy";
import { encodeCohort, decodeCohort, isCohortManifest } from "@/lib/search/cohortEncoding";
import { getPrisma } from "@/lib/prisma";
import { runCacheWrite } from "@/lib/search/cacheWriteGate";
import { withCacheDiagnosticStage } from "@/lib/search/diagnosticContext";
import { publishCohort } from "@/lib/search/publishCohort";
import { publishHotelCohortAliases } from "./publishHotelCohortAliases";
import { Prisma } from "@/generated/prisma/client";
import type { HotelSearchParams, NormalizedHotelResult } from "@/lib/types";
import type { LocationBoundCarSearchParams, NormalizedCarResult } from "@/lib/cars/types";

export type ProviderDetailsVertical = "hotel" | "car";
const TTL_MS = 30 * 60 * 1000;
const HOTEL_SEARCH_COHORT_PREFIX = "__hotel-search-cohort__:";
const HOTEL_SNAPSHOT_LOOKUP_PREFIX = "__hotel-snapshot-lookup-v1__:";
const CAR_SEARCH_COHORT_PREFIX = "__car-search-cohort__:";
const MEMORY_CAR_RESULT_LIMIT = 500;
const memoryCarResults = new Map<
  string,
  { value: unknown; expiresAt: number }
>();

const cacheKey = (vertical: ProviderDetailsVertical, resultId: string) =>
  `${vertical}:${resultId}`;

function boundedCacheWrite<T>(task: (db: Prisma.TransactionClient) => Promise<T>, deadline?: number) {
  return withCacheDiagnosticStage("cohort", true, () => runCacheWrite(() => getPrisma().$transaction(async db => {
    await db.$executeRaw`SET LOCAL statement_timeout = '4000ms'`;
    return task(db);
  }, { maxWait: 1000, timeout: 5000 }), deadline));
}

// Compress and bound each database value; a small manifest publishes only a
// complete immutable generation. Compression is in the app, not PostgreSQL.
async function writeSearchCohort(vertical: ProviderDetailsVertical, resultId: string, results: unknown[], search: unknown, now: number, encoded?: Awaited<ReturnType<typeof encodeCohort>>) {
  const startedAt = performance.now();
  const { manifest, chunks } = encoded ?? await encodeCohort(results, randomUUID());
  const encodedAt = performance.now();
  const deadline = Date.now() + 10_000;
  const write = (entries: { id: string; value: unknown; contextValue: unknown }[]) => {
    const rows = entries.map(({ id, value, contextValue }) => {
    const payload = JSON.stringify(value);
    const context = JSON.stringify(contextValue);
    return Prisma.sql`(${cacheKey(vertical, id)}, ${vertical}, ${id}, ${payload}::jsonb, ${context}::jsonb, ${new Date(now + TTL_MS)}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`;
    });
    return boundedCacheWrite(db => db.$executeRaw(Prisma.sql`
    INSERT INTO "ProviderResultCache" ("cacheKey", "vertical", "resultId", "normalizedResult", "searchContext", "expiresAt", "createdAt", "updatedAt")
    VALUES ${Prisma.join(rows)}
    ON CONFLICT ("cacheKey") DO UPDATE SET
      "normalizedResult" = EXCLUDED."normalizedResult",
      "searchContext" = EXCLUDED."searchContext",
      "expiresAt" = EXCLUDED."expiresAt", "updatedAt" = CURRENT_TIMESTAMP
    `), deadline);
  };
  // Readers see either the previous complete generation or this complete one.
  // Failed/abandoned chunks expire normally; never publish a partial manifest.
  await publishCohort(chunks,
    (batch, offset) => write(batch.map((value, index) => ({
      id: `${resultId}:chunk:${manifest.generation}:${offset + index}`, value, contextValue: null,
    }))),
    () => {
      const snapshot = vertical === "hotel" ? /:snapshot:([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.exec(resultId)?.[1] : undefined;
      // Publish the lookup and complete manifest atomically. Every downstream
      // reader can recover the original search without optional individual rows.
      return write([{ id: resultId, value: manifest, contextValue: search },
        ...(snapshot ? [{ id: HOTEL_SNAPSHOT_LOOKUP_PREFIX + snapshot, value: { format: "hotel-snapshot-lookup-v1", cohortId: resultId }, contextValue: search }] : [])]);
    },
  );
  console.info("[provider-result-cache]", { event: "cohort_published", vertical,
    rawBytes: manifest.rawBytes, chunks: manifest.chunks, resultCount: results.length,
    encodeMs: Math.round(encodedAt - startedAt), writeMs: Math.round(performance.now() - encodedAt) });
}

async function readSearchCohort(vertical: ProviderDetailsVertical, resultId: string, now: number): Promise<unknown[]> {
  const db = getPrisma();
  const row = await db.providerResultCache.findUnique({ where: { cacheKey: cacheKey(vertical, resultId) } });
  if (!row || row.expiresAt.getTime() <= now) return [];
  // Existing unexpired cohorts remain readable through the rolling deploy.
  if (Array.isArray(row.normalizedResult)) return structuredClone(row.normalizedResult);
  const manifest = row.normalizedResult;
  if (!isCohortManifest(manifest)) return [];
  const chunks: unknown[] = [];
  for (let i = 0; i < manifest.chunks; i++) {
    const chunk = await db.providerResultCache.findUnique({
      where: { cacheKey: cacheKey(vertical, `${resultId}:chunk:${manifest.generation}:${i}`) },
    });
    if (!chunk || chunk.expiresAt.getTime() <= now) return [];
    chunks.push(chunk.normalizedResult);
  }
  return decodeCohort(manifest, chunks);
}

function rememberCarInMemory(key: string, value: unknown, expiresAt: number) {
  const now = Date.now();
  for (const [candidate, entry] of memoryCarResults) {
    if (entry.expiresAt <= now) memoryCarResults.delete(candidate);
  }
  if (
    !memoryCarResults.has(key) &&
    memoryCarResults.size >= MEMORY_CAR_RESULT_LIMIT
  ) {
    const oldest = memoryCarResults.keys().next().value;
    if (oldest) memoryCarResults.delete(oldest);
  }
  memoryCarResults.delete(key);
  memoryCarResults.set(key, {
    value: structuredClone(value),
    expiresAt,
  });
}

function readCarInMemory<T>(key: string, now: number): T | null {
  const entry = memoryCarResults.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= now) {
    memoryCarResults.delete(key);
    return null;
  }
  return structuredClone(entry.value) as T;
}

function hotelSearchCohortId(search: HotelSearchParams) {
  const identity = JSON.stringify([
    "hotel-search-cohort-v2",
    search.destinationId ?? "",
    search.destination.trim().toLocaleLowerCase(),
    search.checkIn,
    search.checkOut,
    search.guests,
    hotelOccupancy(search).adults,
    hotelOccupancy(search).children,
    search.rooms,
  ]);
  return `${HOTEL_SEARCH_COHORT_PREFIX}${createHash("sha256").update(identity).digest("hex")}`;
}

// KAYAK public IDs carry the server-generated snapshot before the supplier row.
// Include the search identity so a snapshot can never bridge different stays.
function hotelSnapshotCohortId(search: HotelSearchParams, resultId: string) {
  const snapshot = /^kayak-sandbox:([^:]+):/.exec(resultId)?.[1];
  return snapshot ? `${hotelSearchCohortId(search)}:snapshot:${snapshot}` : null;
}

function carLocationTargetIdentity(
  target: LocationBoundCarSearchParams["pickupLocationTarget"],
) {
  return target
    ? [
        target.id,
        target.selectionToken ?? "",
        target.codes?.iata ?? "",
        target.submittedValue,
      ]
    : null;
}

function carSearchCohortId(search: LocationBoundCarSearchParams) {
  const identity = JSON.stringify([
    "car-search-cohort-v2",
    search.pickupLocation.trim().toLocaleLowerCase(),
    carLocationTargetIdentity(search.pickupLocationTarget),
    search.dropoffLocation.trim().toLocaleLowerCase(),
    carLocationTargetIdentity(search.dropoffLocationTarget),
    search.pickupDate,
    search.pickupTime,
    search.dropoffDate,
    search.dropoffTime,
    search.driverAge,
  ]);
  return `${CAR_SEARCH_COHORT_PREFIX}${createHash("sha256").update(identity).digest("hex")}`;
}

export async function rememberProviderResults<T extends { id: string }>(
  vertical: ProviderDetailsVertical,
  results: T[],
  searchContext: unknown,
  now = Date.now(),
  options: { requireComplete?: boolean } = {},
) {
  results = results.filter(result=>!productionSandboxInventory(result));
  if (!results.length) return;
  const expiresAt = new Date(now + TTL_MS);
  if (vertical === "car") {
    for (const result of results) {
      rememberCarInMemory(
        cacheKey("car", result.id),
        result,
        expiresAt.getTime(),
      );
    }
  }
  try {
    const deadline = Date.now() + 10_000;
    // A bulk ON CONFLICT statement cannot update the same row twice.
    const uniqueResults = [...new Map(results.map(result => [result.id, result])).values()];
    for (let offset = 0; offset < uniqueResults.length; offset += 50) {
      const rows = uniqueResults.slice(offset, offset + 50).map(result => Prisma.sql`(
        ${cacheKey(vertical, result.id)}, ${vertical}, ${result.id},
        ${JSON.stringify(result)}::jsonb, ${JSON.stringify(searchContext ?? null)}::jsonb,
        ${expiresAt}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
      )`);
      await withCacheDiagnosticStage("individual-rows", options.requireComplete, () => runCacheWrite(() => getPrisma().$transaction(async db => {
        await db.$executeRaw`SET LOCAL statement_timeout = '4000ms'`;
        const persisted = await db.$executeRaw(Prisma.sql`
          INSERT INTO "ProviderResultCache" ("cacheKey", "vertical", "resultId", "normalizedResult", "searchContext", "expiresAt", "createdAt", "updatedAt")
          VALUES ${Prisma.join(rows)}
          ON CONFLICT ("cacheKey") DO UPDATE SET
            "normalizedResult" = EXCLUDED."normalizedResult",
            "searchContext" = EXCLUDED."searchContext",
            "expiresAt" = EXCLUDED."expiresAt", "updatedAt" = CURRENT_TIMESTAMP
        `);
        if (options.requireComplete && persisted !== rows.length) throw new Error("Provider inventory publication incomplete");
      }, { maxWait: 1000, timeout: 5000 }), deadline));
    }
  } catch {
    console.error("[provider-result-cache]", { event: "write_error", vertical });
    if (options.requireComplete) throw new Error("Provider inventory publication unavailable");
  }
}

/** Durable exact-snapshot lookup shared by Details, location and redirect readers. */
async function readHotelSnapshotResultWithContext<T>(resultId: string, now: number): Promise<{ result: T; searchContext: unknown } | null> {
  const snapshot = /^kayak-sandbox:([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}):.+$/i.exec(resultId)?.[1];
  if (!snapshot) return null;
  const row = await getPrisma().providerResultCache.findUnique({ where: { cacheKey: cacheKey("hotel", HOTEL_SNAPSHOT_LOOKUP_PREFIX + snapshot) } });
  if (!row || row.expiresAt.getTime() <= now) return null;
  const search = row.searchContext as HotelSearchParams | null;
  const lookup = row.normalizedResult as { format?: unknown; cohortId?: unknown } | null;
  if (!search || typeof search.destination !== "string" || typeof search.checkIn !== "string" || typeof search.checkOut !== "string"
    || !Number.isFinite(search.guests) || !Number.isFinite(search.rooms) || lookup?.format !== "hotel-snapshot-lookup-v1"
    || lookup.cohortId !== hotelSnapshotCohortId(search, resultId)) return null;
  const cohort = await readSearchCohort("hotel", lookup.cohortId as string, now);
  const result = cohort.find(candidate => candidate && typeof candidate === "object" && "id" in candidate && candidate.id === resultId);
  if (!result || productionSandboxInventory(result)) return null;
  return { result: structuredClone(result) as T, searchContext: structuredClone(search) };
}

export async function getProviderResult<T>(
  vertical: ProviderDetailsVertical,
  resultId: string,
  now = Date.now(),
): Promise<T | null> {
  if (vertical === "car") {
    const memory = readCarInMemory<T>(cacheKey("car", resultId), now);
    if (memory && !productionSandboxInventory(memory)) return memory;
  }
  try {
    const row = await getPrisma().providerResultCache.findUnique({
      where: { cacheKey: cacheKey(vertical, resultId) },
    });
    if (!row || row.expiresAt.getTime() <= now) return vertical === "hotel" ? (await readHotelSnapshotResultWithContext<T>(resultId, now))?.result ?? null : null;
    return productionSandboxInventory(row.normalizedResult) ? null : structuredClone(row.normalizedResult) as T;
  } catch {
    console.error("[provider-result-cache]", { event: "read_error", vertical });
    return null;
  }
}

export async function getProviderResultWithContext<T>(
  vertical: ProviderDetailsVertical,
  resultId: string,
  now = Date.now(),
): Promise<{ result: T; searchContext: unknown } | null> {
  try {
    const row = await getPrisma().providerResultCache.findUnique({
      where: { cacheKey: cacheKey(vertical, resultId) },
    });
    if (!row || row.expiresAt.getTime() <= now) return vertical === "hotel" ? await readHotelSnapshotResultWithContext<T>(resultId, now) : null;
    if (productionSandboxInventory(row.normalizedResult)) return null;
    return {
      result: structuredClone(row.normalizedResult) as T,
      searchContext: row.searchContext ? structuredClone(row.searchContext) : null,
    };
  } catch {
    console.error("[provider-result-cache]", { event: "context_read_error", vertical });
    return null;
  }
}

/** A server-owned copy of the complete provider result set provides continuity
 * when an individual upsert fails. It is keyed by canonical search fields, not
 * by client-supplied result data. */
export async function rememberCarSearchCohort(
  results: NormalizedCarResult[],
  search: LocationBoundCarSearchParams,
  now = Date.now(),
) {
  if (!results.length) return;
  const resultId = carSearchCohortId(search);
  rememberCarInMemory(
    cacheKey("car", resultId),
    results,
    now + TTL_MS,
  );
  try {
    await writeSearchCohort("car", resultId, results, search, now);
  } catch {
    console.error("[provider-result-cache]", { event: "cohort_write_error", vertical: "car" });
  }
}

export async function getCarSearchCohort(
  search: LocationBoundCarSearchParams,
  now = Date.now(),
): Promise<NormalizedCarResult[]> {
  const resultId = carSearchCohortId(search);
  const memory = readCarInMemory<NormalizedCarResult[]>(
    cacheKey("car", resultId),
    now,
  );
  if (memory && !productionSandboxInventory(memory)) return memory;
  try {
    return (await readSearchCohort("car", resultId, now) as NormalizedCarResult[]).filter(result=>!productionSandboxInventory(result));
  } catch {
    console.error("[provider-result-cache]", { event: "cohort_read_error", vertical: "car" });
    return [];
  }
}

export async function rememberHotelSearchCohort(
  results: NormalizedHotelResult[],
  search: HotelSearchParams,
  now = Date.now(),
) {
  results = results.filter(result=>!productionSandboxInventory(result));
  if (!results.length) return true;
  const resultId = hotelSearchCohortId(search);
  try {
    await publishHotelCohortAliases(results, resultId,
      row => hotelSnapshotCohortId(search, row.id),
      (key, rows, encoded) => writeSearchCohort("hotel", key, rows, search, now, encoded));
    return true;
  } catch {
    console.error("[provider-result-cache]", { event: "cohort_write_error", vertical: "hotel" });
    return false;
  }
}

export async function getHotelSearchCohort(
  search: HotelSearchParams,
  now = Date.now(),
  selectedResultId?: string,
): Promise<NormalizedHotelResult[]> {
  const resultId = hotelSearchCohortId(search);
  try {
    const snapshotId = selectedResultId ? hotelSnapshotCohortId(search, selectedResultId) : null;
    if (snapshotId) {
      const snapshot = await readSearchCohort("hotel", snapshotId, now) as NormalizedHotelResult[];
      if (snapshot.some(result => result.id === selectedResultId)) return snapshot.filter(result=>!productionSandboxInventory(result));
    }
    // Rolling deployments can still have only the old criteria-keyed cohort.
    // Never attach it to an offer from a different snapshot.
    const cohort = await readSearchCohort("hotel", resultId, now) as NormalizedHotelResult[];
    return !selectedResultId || cohort.some(result => result.id === selectedResultId) ? cohort.filter(result=>!productionSandboxInventory(result)) : [];
  } catch {
    console.error("[provider-result-cache]", { event: "cohort_read_error", vertical: "hotel" });
    return [];
  }
}

/** A continuation belongs to its signed snapshot, not the latest same-criteria search. */
export async function getHotelSearchSnapshotCohort(search: HotelSearchParams, snapshot: string, now = Date.now()) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(snapshot)) return [];
  const prefix = `kayak-sandbox:${snapshot}:`;
  try {
    const exact = await readSearchCohort("hotel", `${hotelSearchCohortId(search)}:snapshot:${snapshot}`, now) as NormalizedHotelResult[];
    if (exact.length) return exact.filter(row => row.id.startsWith(prefix) && !productionSandboxInventory(row));
    // Older rolling-deployment records may have only a criteria alias. It is
    // eligible only when it still contains this exact server-owned snapshot.
    return (await getHotelSearchCohort(search, now)).filter(row => row.id.startsWith(prefix));
  } catch { return []; }
}
