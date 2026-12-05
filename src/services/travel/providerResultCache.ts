import { productionSandboxInventory } from "@/lib/productionSandboxPolicy";
import { createHash, randomUUID } from "node:crypto";
import { hotelOccupancy } from "@/lib/hotels/hotelOccupancy";
import { encodeCohort, decodeCohort, isCohortManifest } from "@/lib/search/cohortEncoding";
import { getPrisma } from "@/lib/prisma";
import { runCacheWrite } from "@/lib/search/cacheWriteGate";
import { withCacheDiagnosticStage, currentSearchDiagnostics } from "@/lib/search/diagnosticContext";
import { publishCohort } from "@/lib/search/publishCohort";
import { publishHotelCohortAliases } from "./publishHotelCohortAliases";
import { readHotelSnapshotHandoffOrigin, type HotelSnapshotHandoffOrigin } from "./hotelOperationalBinding";
import { assertHotelSnapshotExtension, HotelSnapshotPublicationError, isHotelSnapshotResultId, sameSnapshotJson,
  HOTEL_SNAPSHOT_CERTIFICATE_KEY, HOTEL_SNAPSHOT_CERTIFICATE, certifiedHotelSnapshotContext, hasHotelSnapshotCertificate, hotelBusinessSearchContext } from "./hotelSnapshotPublication";
import { Prisma } from "@/generated/prisma/client";
import type { HotelSearchParams, NormalizedHotelResult } from "@/lib/types";
import type { LocationBoundCarSearchParams, NormalizedCarResult } from "@/lib/cars/types";
import type { TravelResultGeneration } from "@/services/travelResultProvenance";

export type ProviderDetailsVertical = "hotel" | "car";
const TTL_MS = 30 * 60 * 1000;
const HOTEL_SEARCH_COHORT_PREFIX = "__hotel-search-cohort__:";
const HOTEL_SNAPSHOT_LOOKUP_PREFIX = "__hotel-snapshot-lookup-v1__:";
const HOTEL_SNAPSHOT_ORIGIN_KEY = "hotelHandoffOriginV2";
const CAR_SEARCH_COHORT_PREFIX = "__car-search-cohort__:";
const MEMORY_CAR_RESULT_LIMIT = 500;
const memoryCarResults = new Map<
  string,
  { value: unknown; expiresAt: number }
>();

const cacheKey = (vertical: ProviderDetailsVertical, resultId: string) =>
  `${vertical}:${resultId}`;

async function boundedCacheWrite<T>(task: (db: Prisma.TransactionClient) => Promise<T>, deadline?: number) {
  const outcome = await withCacheDiagnosticStage("cohort", true, () => runCacheWrite(async () => {
    try {
      return { ok: true as const, value: await getPrisma().$transaction(async db => {
        await db.$executeRaw`SET LOCAL statement_timeout = '4000ms'`;
        return task(db);
      }, { maxWait: 1000, timeout: 5000 }) };
    } catch (error) {
      // The transaction has already rolled back. Logical contention is not a
      // database outage and must not open the shared infrastructure circuit.
      if (error instanceof HotelSnapshotPublicationError) return { ok: false as const, error };
      throw error;
    }
  }, deadline));
  if (!outcome.ok) {
    throw outcome.error;
  }
  return outcome.value;
}

// Compress and bound each database value; a small manifest publishes only a
// complete immutable generation. Compression is in the app, not PostgreSQL.
async function writeSearchCohort(
  vertical: ProviderDetailsVertical, resultId: string, results: unknown[], search: unknown,
  now: number, encoded?: Awaited<ReturnType<typeof encodeCohort>>, handoffOrigin?: HotelSnapshotHandoffOrigin,
) {
  const startedAt = performance.now();
  const deadline = Date.now() + 10_000;
  const snapshot = vertical === "hotel" ? /:snapshot:([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.exec(resultId)?.[1] : undefined;
  const previous = snapshot ? await getPrisma().providerResultCache.findUnique({ where: { cacheKey: cacheKey(vertical, resultId) } }) : null;
  const priorManifest = previous?.normalizedResult;
  if (snapshot && priorManifest && typeof priorManifest === "object" && !Array.isArray(priorManifest)
    && HOTEL_SNAPSHOT_ORIGIN_KEY in priorManifest) {
    const original = readHotelSnapshotHandoffOrigin(priorManifest[HOTEL_SNAPSHOT_ORIGIN_KEY], snapshot);
    if (!original || (handoffOrigin && !sameSnapshotJson(original, handoffOrigin))) throw new HotelSnapshotPublicationError();
    handoffOrigin = original;
  }
  if (snapshot) {
    if (previous && (previous.expiresAt.getTime() <= now || !sameSnapshotJson(previous.searchContext, search))) throw new HotelSnapshotPublicationError();
    // Decode precisely the captured generation; never reread a mutable alias
    // between validation and capturing the compare-and-publish expectation.
    const priorOffers = previous ? await readStoredSearchCohort(vertical, resultId, now, previous, true) : [];
    if (previous && !priorOffers.length) throw new HotelSnapshotPublicationError();
    assertHotelSnapshotExtension(results, priorOffers);
  }
  const generation = encoded ?? await encodeCohort(results, randomUUID());
  const { chunks } = generation;
  const manifest = vertical === "hotel" && results.some(row => Boolean(row && typeof row === "object" && "id" in row && typeof row.id === "string" && isHotelSnapshotResultId(row.id)))
    ? { ...generation.manifest, [HOTEL_SNAPSHOT_CERTIFICATE_KEY]: HOTEL_SNAPSHOT_CERTIFICATE,
        ...(snapshot && handoffOrigin ? { [HOTEL_SNAPSHOT_ORIGIN_KEY]: { snapshot, ...handoffOrigin } } : {}) } : generation.manifest;
  const encodedAt = performance.now();
  const write = (entries: { id: string; value: unknown; contextValue: unknown }[]) => {
    const guarded = Boolean(snapshot && entries.some(entry => entry.id === resultId));
    if (guarded && now + TTL_MS <= Date.now()) throw new HotelSnapshotPublicationError();
    const rows = entries.map(({ id, value, contextValue }) => {
    const payload = JSON.stringify(value);
    const context = JSON.stringify(contextValue);
    return Prisma.sql`(${cacheKey(vertical, id)}, ${vertical}, ${id}, ${payload}::jsonb, ${context}::jsonb, ${new Date(now + TTL_MS)}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`;
    });
    const guard = guarded ? Prisma.sql`WHERE
      ("ProviderResultCache"."cacheKey" = ${cacheKey(vertical, resultId)}
        AND "ProviderResultCache"."normalizedResult" = ${JSON.stringify(previous?.normalizedResult ?? null)}::jsonb
        AND "ProviderResultCache"."searchContext" = ${JSON.stringify(search)}::jsonb
        AND "ProviderResultCache"."expiresAt" > ${new Date(now)}
        AND "ProviderResultCache"."expiresAt" > (clock_timestamp() AT TIME ZONE 'UTC')
        AND EXCLUDED."expiresAt" > (clock_timestamp() AT TIME ZONE 'UTC'))
      OR ("ProviderResultCache"."cacheKey" = ${cacheKey(vertical, HOTEL_SNAPSHOT_LOOKUP_PREFIX + snapshot)}
        AND "ProviderResultCache"."normalizedResult" = ${JSON.stringify({ format: "hotel-snapshot-lookup-v1", cohortId: resultId })}::jsonb
        AND "ProviderResultCache"."searchContext" = ${JSON.stringify(search)}::jsonb)` : Prisma.empty;
    return boundedCacheWrite(async db => {
      const affected = await db.$executeRaw(Prisma.sql`
    INSERT INTO "ProviderResultCache" ("cacheKey", "vertical", "resultId", "normalizedResult", "searchContext", "expiresAt", "createdAt", "updatedAt")
    VALUES ${Prisma.join(rows)}
    ON CONFLICT ("cacheKey") DO UPDATE SET
      "normalizedResult" = EXCLUDED."normalizedResult",
      "searchContext" = EXCLUDED."searchContext",
      "expiresAt" = EXCLUDED."expiresAt", "updatedAt" = CURRENT_TIMESTAMP
      ${guard}
    `);
      // A losing manifest CAS must roll back a possibly updated lookup too.
      if (guarded && affected !== entries.length) throw new HotelSnapshotPublicationError();
      if (guarded) {
        // Upgrade already present legacy individuals in the same transaction.
        // Optional writes may never arrive, so they cannot carry this boundary.
        await db.$executeRaw(Prisma.sql`
          UPDATE "ProviderResultCache" SET "updatedAt" = CURRENT_TIMESTAMP, "searchContext" =
            CASE WHEN jsonb_typeof("searchContext") = 'object'
              THEN "searchContext" || jsonb_build_object(${HOTEL_SNAPSHOT_CERTIFICATE_KEY}::text, ${HOTEL_SNAPSHOT_CERTIFICATE}::text)
              ELSE jsonb_build_object(${HOTEL_SNAPSHOT_CERTIFICATE_KEY}::text, ${HOTEL_SNAPSHOT_CERTIFICATE}::text) END
          WHERE "vertical" = 'hotel' AND "resultId" LIKE ${`kayak-sandbox:${snapshot}:%`}
            AND NOT COALESCE(jsonb_typeof("searchContext") = 'object' AND "searchContext" ? ${HOTEL_SNAPSHOT_CERTIFICATE_KEY}::text, false)
        `);
      }
      return affected;
    }, deadline);
  };
  // Readers see either the previous complete generation or this complete one.
  // Failed/abandoned chunks expire normally; never publish a partial manifest.
  await publishCohort(chunks,
    (batch, offset) => write(batch.map((value, index) => ({
      id: `${resultId}:chunk:${manifest.generation}:${offset + index}`, value, contextValue: null,
    }))),
    () => {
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
  return readStoredSearchCohort(vertical, resultId, now, row);
}

type StoredCohortRow = { expiresAt: Date; normalizedResult: unknown };
type StoredCohort = { results: unknown[]; expiresAt: number; generation?: { id: string } };

async function readStoredSearchCohort(vertical: ProviderDetailsVertical, resultId: string, now: number, row: StoredCohortRow | null, certifying = false): Promise<unknown[]> {
  return (await readStoredSearchCohortRecord(vertical, resultId, now, row, certifying))?.results ?? [];
}

async function readStoredSearchCohortRecord(vertical: ProviderDetailsVertical, resultId: string, now: number, row: StoredCohortRow | null, certifying = false): Promise<StoredCohort | null> {
  if (!row || row.expiresAt.getTime() <= now) return null;
  let expiresAt = row.expiresAt.getTime();
  // Existing unexpired cohorts remain readable through the rolling deploy.
  if (Array.isArray(row.normalizedResult)) return { results: structuredClone(row.normalizedResult), expiresAt };
  const manifest = row.normalizedResult;
  if (!isCohortManifest(manifest)) return null;
  const db = getPrisma();
  const chunks: unknown[] = [];
  for (let i = 0; i < manifest.chunks; i++) {
    const chunk = await db.providerResultCache.findUnique({
      where: { cacheKey: cacheKey(vertical, `${resultId}:chunk:${manifest.generation}:${i}`) },
    });
    if (!chunk || chunk.expiresAt.getTime() <= now) return null;
    expiresAt = Math.min(expiresAt, chunk.expiresAt.getTime());
    chunks.push(chunk.normalizedResult);
  }
  try {
    return { results: await decodeCohort(manifest, chunks), expiresAt, generation: { id: manifest.generation } };
  } catch (error) {
    if (certifying) throw new HotelSnapshotPublicationError();
    throw error;
  }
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
  options: { requireComplete?: boolean; requiresHotelSnapshot?: boolean; onCarRowsCommitted?: (expiresAt: number, resultIds: string[]) => void } = {},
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
      const batch = uniqueResults.slice(offset, offset + 50);
      const rows = batch.map(result => Prisma.sql`(
        ${cacheKey(vertical, result.id)}, ${vertical}, ${result.id},
        ${JSON.stringify(result)}::jsonb, ${JSON.stringify(vertical === "hotel" && options.requiresHotelSnapshot && isHotelSnapshotResultId(result.id)
          ? certifiedHotelSnapshotContext(searchContext) : searchContext ?? null)}::jsonb,
        ${expiresAt}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
      )`);
      const persisted = await withCacheDiagnosticStage("individual-rows", options.requireComplete, () => runCacheWrite(() => getPrisma().$transaction(async db => {
        await db.$executeRaw`SET LOCAL statement_timeout = '4000ms'`;
        const persisted = await db.$executeRaw(Prisma.sql`
          INSERT INTO "ProviderResultCache" ("cacheKey", "vertical", "resultId", "normalizedResult", "searchContext", "expiresAt", "createdAt", "updatedAt")
          VALUES ${Prisma.join(rows)}
          ON CONFLICT ("cacheKey") DO UPDATE SET
            "normalizedResult" = EXCLUDED."normalizedResult",
            "searchContext" = CASE WHEN "ProviderResultCache"."vertical" = 'hotel'
              AND jsonb_typeof("ProviderResultCache"."searchContext") = 'object'
              AND "ProviderResultCache"."searchContext" ? ${HOTEL_SNAPSHOT_CERTIFICATE_KEY}::text
              THEN CASE WHEN jsonb_typeof(EXCLUDED."searchContext") = 'object'
                THEN EXCLUDED."searchContext" || jsonb_build_object(${HOTEL_SNAPSHOT_CERTIFICATE_KEY}::text, "ProviderResultCache"."searchContext" -> ${HOTEL_SNAPSHOT_CERTIFICATE_KEY}::text)
                ELSE "ProviderResultCache"."searchContext" END
              ELSE EXCLUDED."searchContext" END,
            "expiresAt" = EXCLUDED."expiresAt", "updatedAt" = CURRENT_TIMESTAMP
          ${vertical === "car" ? Prisma.sql`WHERE (
            ("ProviderResultCache"."searchContext"->'handoffSearchBinding' IS NULL
              AND EXCLUDED."searchContext"->'handoffSearchBinding' IS NULL)
            OR ("ProviderResultCache"."searchContext" IS NOT DISTINCT FROM EXCLUDED."searchContext"
              AND "ProviderResultCache"."normalizedResult" = EXCLUDED."normalizedResult"
              AND "ProviderResultCache"."expiresAt" = EXCLUDED."expiresAt")
          )` : Prisma.empty}
        `);
        if (options.requireComplete && persisted !== rows.length) throw new Error("Provider inventory publication incomplete");
        return persisted;
      }, { maxWait: 1000, timeout: 5000 }), deadline));
      if (vertical === "car" && persisted > 0) {
        // A conflicted batch does not identify which exact rows were written.
        options.onCarRowsCommitted?.(expiresAt.getTime(), persisted === batch.length ? batch.map(result => result.id) : []);
      }
    }
  } catch {
    console.error("[provider-result-cache]", { event: "write_error", vertical });
    if (options.requireComplete) throw new Error("Provider inventory publication unavailable");
  }
}

type HotelResultCacheRecord<T> = {
  result: T;
  validUntil: number;
  generation?: TravelResultGeneration;
  authorization?: HotelSnapshotHandoffOrigin;
};

type HotelSnapshotResult<T> = HotelResultCacheRecord<T> & {
  searchContext: unknown;
  hotelCohort?: NormalizedHotelResult[];
};

/** Durable exact-snapshot lookup shared by Details, location and redirect readers. */
async function readHotelSnapshotResultWithContext<T>(resultId: string, now: number, includeCohort = false): Promise<HotelSnapshotResult<T> | null> {
  const snapshot = /^kayak-sandbox:([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}):.+$/i.exec(resultId)?.[1];
  if (!snapshot) return null;
  const db = getPrisma();
  const row = await db.providerResultCache.findUnique({ where: { cacheKey: cacheKey("hotel", HOTEL_SNAPSHOT_LOOKUP_PREFIX + snapshot) } });
  if (!row || row.expiresAt.getTime() <= now) return null;
  const search = row.searchContext as HotelSearchParams | null;
  const lookup = row.normalizedResult as { format?: unknown; cohortId?: unknown } | null;
  if (!search || typeof search.destination !== "string" || typeof search.checkIn !== "string" || typeof search.checkOut !== "string"
    || !Number.isFinite(search.guests) || !Number.isFinite(search.rooms) || lookup?.format !== "hotel-snapshot-lookup-v1"
    || typeof lookup.cohortId !== "string" || lookup.cohortId !== hotelSnapshotCohortId(search, resultId)) return null;
  const manifest = await db.providerResultCache.findUnique({ where: { cacheKey: cacheKey("hotel", lookup.cohortId) } });
  const cohort = await readStoredSearchCohortRecord("hotel", lookup.cohortId, now, manifest);
  if (!cohort) return null;
  const result = cohort.results.find(candidate => candidate && typeof candidate === "object" && "id" in candidate && candidate.id === resultId);
  if (!result || productionSandboxInventory(result)) return null;
  const manifestValue = manifest?.normalizedResult;
  const authorization = cohort.generation && manifestValue && hasHotelSnapshotCertificate(manifestValue)
    ? readHotelSnapshotHandoffOrigin((manifestValue as Record<string, unknown>)[HOTEL_SNAPSHOT_ORIGIN_KEY], snapshot) : undefined;
  return {
    result: structuredClone(result) as T,
    ...(authorization ? { authorization } : {}),
    searchContext: structuredClone(hotelBusinessSearchContext(search)),
    validUntil: Math.min(row.expiresAt.getTime(), cohort.expiresAt),
    ...(cohort.generation ? { generation: cohort.generation } : {}),
    ...(includeCohort ? { hotelCohort: (cohort.results as NormalizedHotelResult[]).filter(row => !productionSandboxInventory(row)) } : {}),
  };
}

async function readHotelResult<T>(resultId: string, now: number): Promise<HotelResultCacheRecord<T> | null> {
  if (isHotelSnapshotResultId(resultId)) {
    const snapshot = await readHotelSnapshotResultWithContext<T>(resultId, now);
    if (snapshot) return snapshot;
  }
  const row = await getPrisma().providerResultCache.findUnique({ where: { cacheKey: cacheKey("hotel", resultId) } });
  if (!row || row.expiresAt.getTime() <= now) return readHotelSnapshotResultWithContext<T>(resultId, now);
  if (isHotelSnapshotResultId(resultId) && hasHotelSnapshotCertificate(row.searchContext)) return null;
  if (productionSandboxInventory(row.normalizedResult)) return null;
  return { result: structuredClone(row.normalizedResult) as T, validUntil: row.expiresAt.getTime() };
}

/** Capture the selected rate and validity from the same cache read for handoff recording. */
export async function getHotelHandoffResult(resultId: string, now = Date.now()) {
  try {
    const selected = await readHotelResult<NormalizedHotelResult>(resultId, now);
    return selected ? {
      hotel: selected.result,
      expiresAt: selected.validUntil,
      ...(selected.generation ? { generation: selected.generation } : {}),
      ...(selected.authorization ? { authorization: selected.authorization } : {}),
    } : null;
  } catch {
    console.error("[provider-result-cache]", { event: "read_error", vertical: "hotel" });
    return null;
  }
}

/** Request-local reuse of one complete durable generation; never a process cache.
 * Selected offer and sibling rates share the same manifest/expiry validation. */
export async function getHotelDetailsSnapshotContext(resultId: string, now = Date.now()) {
  try {
    const snapshot = await readHotelSnapshotResultWithContext<NormalizedHotelResult>(resultId, now, true);
    return snapshot ? { result: snapshot.result, searchContext: snapshot.searchContext, hotelCohort: snapshot.hotelCohort } : null;
  } catch {
    console.error("[provider-result-cache]", { event: "details_snapshot_read_error", vertical: "hotel" });
    return null;
  }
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
    if (vertical === "hotel") return (await readHotelResult<T>(resultId, now))?.result ?? null;
    const row = await getPrisma().providerResultCache.findUnique({
      where: { cacheKey: cacheKey(vertical, resultId) },
    });
    if (!row || row.expiresAt.getTime() <= now) return null;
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
): Promise<{ result: T; searchContext: unknown; expiresAt?: Date } | null> {
  try {
    if (vertical === "hotel" && isHotelSnapshotResultId(resultId)) {
      const snapshot = await readHotelSnapshotResultWithContext<T>(resultId, now);
      if (snapshot) return { result: snapshot.result, searchContext: snapshot.searchContext };
    }
    const row = await getPrisma().providerResultCache.findUnique({
      where: { cacheKey: cacheKey(vertical, resultId) },
    });
    if (!row || row.expiresAt.getTime() <= now) {
      const snapshot = vertical === "hotel" ? await readHotelSnapshotResultWithContext<T>(resultId, now) : null;
      return snapshot ? { result: snapshot.result, searchContext: snapshot.searchContext } : null;
    }
    if (productionSandboxInventory(row.normalizedResult)) return null;
    if (vertical === "hotel" && isHotelSnapshotResultId(resultId) && hasHotelSnapshotCertificate(row.searchContext)) return null;
    return {
      result: structuredClone(row.normalizedResult) as T,
      searchContext: row.searchContext ? structuredClone(vertical === "hotel" ? hotelBusinessSearchContext(row.searchContext) : row.searchContext) : null,
      expiresAt: row.expiresAt,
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
  handoff?: { snapshot: string; origin: HotelSnapshotHandoffOrigin; onCertified?: (expiresAt: number) => void },
) {
  results = results.filter(result=>!productionSandboxInventory(result));
  if (!results.length) return true;
  const resultId = hotelSearchCohortId(search);
  try {
    await publishHotelCohortAliases(results, resultId,
      row => hotelSnapshotCohortId(search, row.id),
      async (key, rows, encoded) => {
        const exactHandoff = handoff && key === `${resultId}:snapshot:${handoff.snapshot}` ? handoff : undefined;
        await writeSearchCohort("hotel", key, rows, search, now, encoded, exactHandoff?.origin);
        exactHandoff?.onCertified?.(now + TTL_MS);
      });
    return true;
  } catch (error) {
    if (error instanceof HotelSnapshotPublicationError) {
      currentSearchDiagnostics()?.("cache-complete", { stage: "cohort", required: true, category: "validation", durationMs: 0 });
      throw error;
    }
    if (results.some(row => isHotelSnapshotResultId(row.id))) throw new HotelSnapshotPublicationError();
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
      const row = await getPrisma().providerResultCache.findUnique({ where: { cacheKey: cacheKey("hotel", snapshotId) } });
      if (row) {
        const snapshot = await readStoredSearchCohort("hotel", snapshotId, now, row) as NormalizedHotelResult[];
        return snapshot.some(result => result.id === selectedResultId) ? snapshot.filter(result=>!productionSandboxInventory(result)) : [];
      }
    }
    // Rolling deployments can still have only the old criteria-keyed cohort.
    // Never attach it to an offer from a different snapshot.
    const row = await getPrisma().providerResultCache.findUnique({ where: { cacheKey: cacheKey("hotel", resultId) } });
    if (selectedResultId && hasHotelSnapshotCertificate(row?.normalizedResult)) return [];
    const cohort = await readStoredSearchCohort("hotel", resultId, now, row) as NormalizedHotelResult[];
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
    const resultId = hotelSearchCohortId(search);
    const snapshotId = `${resultId}:snapshot:${snapshot}`;
    const row = await getPrisma().providerResultCache.findUnique({ where: { cacheKey: cacheKey("hotel", snapshotId) } });
    if (row) return (await readStoredSearchCohort("hotel", snapshotId, now, row) as NormalizedHotelResult[]).filter(row => row.id.startsWith(prefix) && !productionSandboxInventory(row));
    // Older rolling-deployment records may have only a criteria alias. It is
    // eligible only when it still contains this exact server-owned snapshot.
    const legacy = await getPrisma().providerResultCache.findUnique({ where: { cacheKey: cacheKey("hotel", resultId) } });
    if (hasHotelSnapshotCertificate(legacy?.normalizedResult)) return [];
    return (await readStoredSearchCohort("hotel", resultId, now, legacy) as NormalizedHotelResult[]).filter(row => row.id.startsWith(prefix) && !productionSandboxInventory(row));
  } catch { return []; }
}
