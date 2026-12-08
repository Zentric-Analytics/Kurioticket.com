import { productionSandboxInventory } from "@/lib/productionSandboxPolicy";
import type {
  FlightSearchParams,
  HotelSearchParams,
  NormalizedFlightResult,
  NormalizedHotelResult,
  PublicFlightResult,
  PublicHotelResult,
} from "@/lib/types";
import type { FlightDetailsOffer } from "@/lib/flights/flightDetailsContract";
import { getPrisma } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma/client";
import { getSearchLegs } from "@/lib/flights/flightSearchJourney";
import { buildFlightItineraryKey } from "@/services/travel/flightOfferInventory";
import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { runCacheWrite } from "@/lib/search/cacheWriteGate";
import { currentSearchDiagnostics, withCacheDiagnosticStage } from "@/lib/search/diagnosticContext";
import { hotelOccupancy } from "@/lib/hotels/hotelOccupancy";
import { readStoredHandoffSearchBinding, type HandoffSearchBinding } from "@/services/handoffSearchBinding";
import { readTravelResultGeneration, type TravelResultGeneration } from "@/services/travelResultProvenance";

type CacheRecord<T> = {
  value: T;
  expiresAt: number;
};

type FlightPublication = TravelResultGeneration & {
  version: 1;
  bindingId: string;
  resultId: string;
  authorizationScope?: string;
  savedDetailsPublished?: true;
};
type FlightRefreshParents = ReadonlyMap<string, NonNullable<TravelResultGeneration["refreshedFrom"]>>;
type FlightRefreshPublication = {
  parents: FlightRefreshParents;
  authorization?: { scope: string; resultIds: ReadonlySet<string> };
  savedDetailsResultIds?: ReadonlySet<string>;
};
type FlightAuthorizationSelection = { scope: string; expiresAt: number };

export type SharedFlightCacheRecord = {
  publicResultId: string;
  normalizedResult: NormalizedFlightResult;
  searchContext: (FlightSearchParams & {
    handoffSearchBinding?: HandoffSearchBinding;
    flightPublication?: FlightPublication | null;
  }) | null;
  searchKey: string | null;
  itineraryKey: string;
  expiresAt: number;
};

export interface SharedFlightCacheBackend {
  write(records: SharedFlightCacheRecord[]): Promise<string[]>;
  find(publicResultId: string, now: number): Promise<SharedFlightCacheRecord | null>;
  findCompatible(searchKey: string, itineraryKey: string, now: number): Promise<SharedFlightCacheRecord[]>;
  cleanupExpired(now: number, limit: number): Promise<number>;
}

export const FLIGHT_CACHE_TTL_MS = 1000 * 60 * 30;
const CLEANUP_LIMIT = 200;
const CLEANUP_INTERVAL_MS = 60_000;
type HotelCacheRecord = CacheRecord<NormalizedHotelResult> & {
  cohort: NormalizedHotelResult[];
  searchKey: string | null;
  searchContext: HotelSearchParams | null;
};

const hotelCache = new Map<string, HotelCacheRecord>();
const hotelSearchCache = new Map<string, CacheRecord<NormalizedHotelResult[]>>();

const clone = <T>(value: T): T => structuredClone(value);
const jsonClone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

export function flightResultIdentityDigest(ids: string[]) {
  return createHash("sha256").update([...ids].sort().join("\n")).digest("hex");
}

function identitySetsEqual(expected: string[], persisted: string[]) {
  if (expected.length !== persisted.length) return false;
  const expectedSet = new Set(expected);
  const persistedSet = new Set(persisted);
  return expectedSet.size === expected.length &&
    persistedSet.size === persisted.length &&
    expectedSet.size === persistedSet.size &&
    [...expectedSet].every((id) => persistedSet.has(id));
}

function itineraryIdentity(result: NormalizedFlightResult) {
  return (result.legs ?? []).map(buildFlightItineraryKey).join("|");
}

function searchCompatibilityIdentity(search: FlightSearchParams) {
  return JSON.stringify([
    "flight-search-compatibility-v1",
    search.tripType,
    getSearchLegs(search),
    search.adults,
    search.children,
    search.infants,
    search.cabinClass,
  ]);
}

function withoutUnusedRawProviderReference(result: NormalizedFlightResult) {
  const persisted = jsonClone(result);
  delete persisted.rawProviderReference;
  return persisted;
}

function flightSearchCriteria(context: SharedFlightCacheRecord["searchContext"]): FlightSearchParams | null {
  if (!context) return null;
  const criteria = clone(context);
  delete criteria.handoffSearchBinding;
  delete criteria.flightPublication;
  return criteria;
}

function flightResultGeneration(record: SharedFlightCacheRecord, binding: HandoffSearchBinding | undefined) {
  if (binding?.originProduct !== "flight" || record.publicResultId !== record.normalizedResult.id) return;
  const publication = record.searchContext?.flightPublication;
  if (publication === undefined) {
    // Legacy rows have a trusted exact result and binding, but no saved generation ID.
    const id = createHash("sha256").update(JSON.stringify([
      "flight-legacy-publication", record.publicResultId, binding.bindingId, record.expiresAt,
    ])).digest("hex");
    return { id };
  }
  if (publication?.version !== 1 || publication.bindingId !== binding.bindingId
      || publication.resultId !== record.publicResultId) return;
  return readTravelResultGeneration(publication);
}

function flightAuthorizationScope(record: SharedFlightCacheRecord, generation: TravelResultGeneration | undefined) {
  if (!generation) return;
  const scope = record.searchContext?.flightPublication?.authorizationScope;
  if (!generation.refreshedFrom) return scope === "search" ? scope : undefined;
  return typeof scope === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(scope)
    ? scope : undefined;
}

function purgeExpired<T extends { expiresAt: number }>(cache: Map<string, T>, now = Date.now()) {
  for (const [key, record] of cache.entries()) {
    if (record.expiresAt <= now) cache.delete(key);
  }
}

type PrismaFlightCacheRow = {
  publicResultId: string;
  normalizedResult: unknown;
  searchContext: unknown;
  searchKey: string | null;
  itineraryKey: string;
  expiresAt: Date;
};

class FlightCachePublicationConflict extends Error {}

function fromPrismaRow(row: PrismaFlightCacheRow): SharedFlightCacheRecord {
  return {
    publicResultId: row.publicResultId,
    normalizedResult: clone(row.normalizedResult as NormalizedFlightResult),
    searchContext: row.searchContext
      ? clone(row.searchContext as SharedFlightCacheRecord["searchContext"])
      : null,
    searchKey: row.searchKey,
    itineraryKey: row.itineraryKey,
    expiresAt: row.expiresAt.getTime(),
  };
}

export function createPrismaFlightCacheBackend(
  getDatabase: typeof getPrisma = getPrisma,
  batchSize: 50 | 100 | 200 = 50,
): SharedFlightCacheBackend {
  // Internal experiment seam only: no environment/request control. Production
  // call sites retain 50 until isolated correctness/performance evidence exists.
  if (![50, 100, 200].includes(batchSize)) throw new RangeError("Unsupported flight cache batch size");
  return {
    async write(records) {
      if (!records.length) return [];
      const db = getDatabase();
      // Bound statement size without exposing partial inventory: every batch
      // commits in one transaction, or every batch rolls back on failure.
      return withCacheDiagnosticStage("individual-rows", true, () => runCacheWrite(async () => {
        try {
          return await db.$transaction(async tx => {
            await tx.$executeRaw`SET LOCAL statement_timeout = '4000ms'`;
            const ids: string[] = [];
            for (let offset = 0; offset < records.length; offset += batchSize) {
              const batch = records.slice(offset, offset + batchSize);
              const rows = await tx.$queryRaw<Array<{ publicResultId: string }>>(buildFlightCacheUpsertQuery(batch));
              if (rows.length !== batch.length) throw new FlightCachePublicationConflict();
              ids.push(...rows.map(({ publicResultId }) => publicResultId));
            }
            return ids;
          }, { maxWait: 1000, timeout: 10000 });
        } catch (error) {
          // A conflicting publication has rolled back. It is not a cache outage.
          if (error instanceof FlightCachePublicationConflict) return [];
          throw error;
        }
      }));
    },
    async find(publicResultId, now) {
      const row = await getDatabase().flightResultCache.findFirst({
        where: { publicResultId, expiresAt: { gt: new Date(now) } },
      });
      return row ? fromPrismaRow(row) : null;
    },
    async findCompatible(searchKey, itineraryKey, now) {
      const rows = await getDatabase().flightResultCache.findMany({
        where: { searchKey, itineraryKey, expiresAt: { gt: new Date(now) } },
        orderBy: { createdAt: "desc" },
      });
      return rows.map(fromPrismaRow);
    },
    async cleanupExpired(now, limit) {
      return getDatabase().$executeRaw`
        DELETE FROM "FlightResultCache"
        WHERE "publicResultId" IN (
          SELECT "publicResultId"
          FROM "FlightResultCache"
          WHERE "expiresAt" <= ${new Date(now)}
          ORDER BY "expiresAt" ASC
          LIMIT ${limit}
        )
      `;
    },
  };
}

export function buildFlightCacheUpsertQuery(records: SharedFlightCacheRecord[]) {
  if (!records.length) throw new Error("Flight cache bulk upsert requires at least one record.");
  const rows = records.map((record) => Prisma.sql`(
    ${record.publicResultId},
    ${JSON.stringify(record.normalizedResult)}::jsonb,
    ${record.searchContext === null ? null : JSON.stringify(record.searchContext)}::jsonb,
    ${record.searchKey},
    ${record.itineraryKey},
    ${new Date(record.expiresAt)},
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
  )`);
  // A bound public ID identifies one publication. Provider refreshes assign a
  // fresh public ID, and retries must not replace its owner or offer snapshot.
  return Prisma.sql`
    INSERT INTO "FlightResultCache" (
      "publicResultId",
      "normalizedResult",
      "searchContext",
      "searchKey",
      "itineraryKey",
      "expiresAt",
      "createdAt",
      "updatedAt"
    )
    VALUES ${Prisma.join(rows)}
    ON CONFLICT ("publicResultId") DO UPDATE SET
      "normalizedResult" = EXCLUDED."normalizedResult",
      "searchContext" = EXCLUDED."searchContext",
      "searchKey" = EXCLUDED."searchKey",
      "itineraryKey" = EXCLUDED."itineraryKey",
      "expiresAt" = EXCLUDED."expiresAt",
      "updatedAt" = CURRENT_TIMESTAMP
    WHERE ("FlightResultCache"."searchContext"->'handoffSearchBinding')
        IS NOT DISTINCT FROM (EXCLUDED."searchContext"->'handoffSearchBinding')
      AND (
        "FlightResultCache"."searchContext"->'handoffSearchBinding' IS NULL
        OR (
          "FlightResultCache"."normalizedResult" = EXCLUDED."normalizedResult"
          AND "FlightResultCache"."searchContext" = EXCLUDED."searchContext"
          AND "FlightResultCache"."searchKey" IS NOT DISTINCT FROM EXCLUDED."searchKey"
          AND "FlightResultCache"."itineraryKey" = EXCLUDED."itineraryKey"
          AND "FlightResultCache"."expiresAt" = EXCLUDED."expiresAt"
        )
      )
    RETURNING "publicResultId"
  `;
}

export function createMemoryFlightCacheBackend(): SharedFlightCacheBackend {
  const rows = new Map<string, SharedFlightCacheRecord>();
  return {
    async write(records) {
      const conflicts = records.some((record) => {
        const existing = rows.get(record.publicResultId);
        if (!existing) return false;
        const binding = existing.searchContext?.handoffSearchBinding;
        return !isDeepStrictEqual(binding, record.searchContext?.handoffSearchBinding)
          || Boolean(binding && !isDeepStrictEqual(existing, record));
      });
      if (conflicts) return [];
      for (const record of records) rows.set(record.publicResultId, clone(record));
      return records.map(({ publicResultId }) => publicResultId);
    },
    async find(publicResultId, now) {
      const row = rows.get(publicResultId);
      return row && row.expiresAt > now ? clone(row) : null;
    },
    async findCompatible(searchKey, itineraryKey, now) {
      return [...rows.values()]
        .filter((row) => row.searchKey === searchKey && row.itineraryKey === itineraryKey && row.expiresAt > now)
        .map(clone);
    },
    async cleanupExpired(now, limit) {
      let deleted = 0;
      for (const [id, row] of rows) {
        if (deleted >= limit) break;
        if (row.expiresAt <= now) {
          rows.delete(id);
          deleted += 1;
        }
      }
      return deleted;
    },
  };
}

export function createFlightResultCache(backend: SharedFlightCacheBackend) {
  let lastCleanupAt = 0;
  const cleanup = async (now: number) => {
    if (now - lastCleanupAt < CLEANUP_INTERVAL_MS) return;
    lastCleanupAt = now;
    const trace = currentSearchDiagnostics();
    trace?.("cache-start", { stage: "cleanup", required: false });
    try {
      const deleted = await backend.cleanupExpired(now, CLEANUP_LIMIT);
      trace?.("cache-complete", { stage: "cleanup", required: false, category: "success" });
      if (deleted) console.info("[flight-result-cache]", { event: "cleanup", deleted });
    } catch {
      trace?.("cache-complete", { stage: "cleanup", required: false, category: "failed" });
      console.error("[flight-result-cache]", { event: "cleanup_error" });
    }
  };

  return {
    async remember(
      results: NormalizedFlightResult[],
      now = Date.now(),
      search?: FlightSearchParams,
      requestId?: string,
      handoffSearchBinding?: HandoffSearchBinding,
      refresh?: FlightRefreshPublication,
    ): Promise<{
      persisted: boolean;
      validForMs: number;
      handoffAuthorizationExpiresAt?: number;
      handoffAuthorizationResultIds?: string[];
    }> {
      const records = results.flatMap((result) => {
        if (productionSandboxInventory(result)) return [];
        const expiresAt = Math.min(
          now + FLIGHT_CACHE_TTL_MS,
          result.providerExpiresAt ?? Number.POSITIVE_INFINITY,
        );
        if (expiresAt <= now) return [];
        const refreshedFrom = refresh?.parents.get(result.id);
        const authorizationScope = !refresh ? "search"
          : refreshedFrom && refresh.authorization?.resultIds.has(result.id) ? refresh.authorization.scope : undefined;
        const flightPublication: FlightPublication | null =
          handoffSearchBinding && (!refresh || refreshedFrom) ? {
            version: 1, bindingId: handoffSearchBinding.bindingId, resultId: result.id, id: randomUUID(),
            ...(refreshedFrom ? { refreshedFrom } : {}),
            ...(authorizationScope ? { authorizationScope } : {}),
            ...(refreshedFrom && handoffSearchBinding.userId && refresh?.savedDetailsResultIds?.has(result.id)
              ? { savedDetailsPublished: true as const } : {}),
          } : null;
        return [{
          publicResultId: result.id,
          normalizedResult: withoutUnusedRawProviderReference(result),
          searchContext: search ? jsonClone({
            ...search,
            ...(handoffSearchBinding ? { handoffSearchBinding, flightPublication } : {}),
          }) : null,
          searchKey: search ? searchCompatibilityIdentity(search) : null,
          itineraryKey: itineraryIdentity(result),
          expiresAt,
        }];
      });
      const expectedIds = records.map(({ publicResultId }) => publicResultId);
      const expectedIdentityDigest = flightResultIdentityDigest(expectedIds);
      const startedAt = performance.now();
      if (!records.length) {
        console.error("[flight-result-cache]", {
          event: "write_error",
          outcome: "total_failure",
          requestId,
          expectedCount: results.length,
          persistedCount: 0,
          identityDigestMatch: false,
          elapsedMs: performance.now() - startedAt,
        });
        return { persisted: false, validForMs: 0 };
      }
      try {
        const persistedIds = await backend.write(records);
        const persistedIdentityDigest = flightResultIdentityDigest(persistedIds);
        const identityDigestMatch = expectedIdentityDigest === persistedIdentityDigest;
        const setsMatch = identitySetsEqual(expectedIds, persistedIds);
        if (!setsMatch || !identityDigestMatch) {
          console.error("[flight-result-cache]", {
            event: "write_error",
            outcome: "total_failure",
            requestId,
            expectedCount: records.length,
            persistedCount: persistedIds.length,
            identityDigestMatch,
            elapsedMs: performance.now() - startedAt,
          });
          return { persisted: false, validForMs: 0 };
        }
        console.info("[flight-result-cache]", {
          event: "write",
          outcome: "full_success",
          requestId,
          expectedCount: records.length,
          persistedCount: persistedIds.length,
          identityDigestMatch: true,
          elapsedMs: performance.now() - startedAt,
        });
        await cleanup(now);
        const handoffAuthorizationExpiresAt = records.reduce((expiresAt, row) =>
          row.searchContext?.flightPublication?.authorizationScope ? Math.max(expiresAt, row.expiresAt) : expiresAt, 0);
        return {
          persisted: true,
          validForMs: Math.max(0, Math.min(...records.map(({ expiresAt }) => expiresAt)) - now),
          ...(handoffAuthorizationExpiresAt ? { handoffAuthorizationExpiresAt } : {}),
          ...(refresh?.authorization && handoffAuthorizationExpiresAt ? {
            handoffAuthorizationResultIds: records.flatMap((row) =>
              row.searchContext?.flightPublication?.authorizationScope ? [row.publicResultId] : []),
          } : {}),
        };
      } catch {
        console.error("[flight-result-cache]", {
          event: "write_error",
          outcome: "total_failure",
          requestId,
          expectedCount: records.length,
          persistedCount: 0,
          identityDigestMatch: false,
          elapsedMs: performance.now() - startedAt,
        });
        return { persisted: false, validForMs: 0 };
      }
    },
    async get(publicResultId: string, now = Date.now()) {
      try {
        const record = await backend.find(publicResultId, now);
        console.info("[flight-result-cache]", { event: record ? "hit" : "miss" });
        await cleanup(now);
        return record && !productionSandboxInventory(record.normalizedResult) ? record.normalizedResult : null;
      } catch {
        console.error("[flight-result-cache]", { event: "read_error" });
        return null;
      }
    },
    async getSearch(publicResultId: string, now = Date.now()) {
      try {
        const record = await backend.find(publicResultId, now);
        return record && !productionSandboxInventory(record.normalizedResult) ? flightSearchCriteria(record.searchContext) : null;
      } catch {
        console.error("[flight-result-cache]", { event: "search_read_error" });
        return null;
      }
    },
    async getHandoff(publicResultId: string, now = Date.now()) {
      try {
        const record = await backend.find(publicResultId, now);
        console.info("[flight-result-cache]", { event: record ? "hit" : "miss" });
        await cleanup(now);
        if (!record || productionSandboxInventory(record.normalizedResult)) return null;
        const binding = readStoredHandoffSearchBinding(record.searchContext?.handoffSearchBinding);
        const generation = flightResultGeneration(record, binding);
        return {
          flight: record.normalizedResult,
          binding,
          expiresAt: record.expiresAt,
          generation,
          authorizationScope: flightAuthorizationScope(record, generation),
        };
      } catch {
        console.error("[flight-result-cache]", { event: "read_error" });
        return null;
      }
    },
    async getCompatible(publicResultId: string, now = Date.now()) {
      try {
        const selected = await backend.find(publicResultId, now);
        if (!selected || productionSandboxInventory(selected.normalizedResult)) return [];
        if (!selected.itineraryKey || !selected.searchKey) return [selected.normalizedResult];
        const records = await backend.findCompatible(selected.searchKey, selected.itineraryKey, now);
        return records.map(({ normalizedResult }) => normalizedResult).filter(result=>!productionSandboxInventory(result));
      } catch {
        console.error("[flight-result-cache]", { event: "compatible_read_error" });
        return [];
      }
    },
    async getDetailsContext(publicResultId: string, now = Date.now()) {
      try {
        const selected = await backend.find(publicResultId, now);
        if (!selected || productionSandboxInventory(selected.normalizedResult)) return null;
        const compatible = selected.itineraryKey && selected.searchKey
          ? await backend.findCompatible(selected.searchKey, selected.itineraryKey, now)
          : [selected];
        const binding = readStoredHandoffSearchBinding(selected.searchContext?.handoffSearchBinding);
        const compatibleRows = compatible.filter(row =>
          isDeepStrictEqual(row.searchContext?.handoffSearchBinding, binding)
          && !productionSandboxInventory(row.normalizedResult));
        const generations = new Map<string, TravelResultGeneration>();
        const authorizations = new Map<string, FlightAuthorizationSelection>();
        const savedDetailsParents = new Set<string>();
        for (const row of [...compatibleRows, selected]) {
          const generation = flightResultGeneration(row, binding);
          if (generation) generations.set(row.publicResultId, generation);
          const scope = flightAuthorizationScope(row, generation);
          if (scope) authorizations.set(row.publicResultId, { scope, expiresAt: row.expiresAt });
          if (binding?.userId && generation &&
            (scope === "search" || row.searchContext?.flightPublication?.savedDetailsPublished === true)) {
            savedDetailsParents.add(row.publicResultId);
          }
        }
        return {
          flight: selected.normalizedResult,
          search: flightSearchCriteria(selected.searchContext),
          ...(binding ? { binding } : {}),
          compatibleFlights: compatibleRows.map(({ normalizedResult }) => normalizedResult),
          generations,
          authorizations,
          savedDetailsParents,
        };
      } catch {
        console.error("[flight-result-cache]", { event: "details_context_read_error" });
        return null;
      }
    },
  };
}

let flightResultCache = createFlightResultCache(createPrismaFlightCacheBackend());

/** Test-only dependency seam; production always uses the Prisma backend. */
export function setFlightResultCacheBackendForTests(backend: SharedFlightCacheBackend) {
  flightResultCache = createFlightResultCache(backend);
}

export async function rememberFlights(
  results: NormalizedFlightResult[],
  now = Date.now(),
  search?: FlightSearchParams,
  requestId?: string,
  handoffSearchBinding?: HandoffSearchBinding,
  refresh?: FlightRefreshPublication,
) {
  return flightResultCache.remember(results, now, search, requestId, handoffSearchBinding, refresh);
}

export async function getFlightFromCache(id: string, now = Date.now()) {
  return flightResultCache.get(id, now);
}

export async function getFlightHandoffFromCache(id: string, now = Date.now()) {
  return flightResultCache.getHandoff(id, now);
}

/** Returns the server-owned search composition that produced this exact result. */
export async function getFlightSearchFromCache(id: string, now = Date.now()) {
  return flightResultCache.getSearch(id, now);
}

export async function getCompatibleFlightsFromCache(id: string, now = Date.now()) {
  return flightResultCache.getCompatible(id, now);
}

/** Resolves Flight Details in two bounded queries: exact row plus itinerary peers. */
export async function getFlightDetailsCacheContext(id: string, now = Date.now()) {
  return flightResultCache.getDetailsContext(id, now);
}

function hotelSearchIdentity(search: HotelSearchParams) {
  return JSON.stringify([
    "hotel-search-context-v2",
    search.destinationId ?? "",
    search.destination.trim().toLocaleLowerCase(),
    search.checkIn,
    search.checkOut,
    search.guests,
    hotelOccupancy(search).adults,
    hotelOccupancy(search).children,
    search.rooms,
  ]);
}

export function rememberHotels(
  results: NormalizedHotelResult[],
  search?: HotelSearchParams,
  now = Date.now(),
) {
  purgeExpired(hotelCache, now);
  purgeExpired(hotelSearchCache, now);
  const expiresAt = now + FLIGHT_CACHE_TTL_MS;
  const searchKey = search ? hotelSearchIdentity(search) : null;
  const searchContext = search ? clone(search) : null;
  const snapshot = clone(results.filter(result=>!productionSandboxInventory(result)));
  if (searchKey) {
    hotelSearchCache.set(searchKey, {
      value: snapshot,
      expiresAt,
    });
  }
  for (const result of snapshot) {
    hotelCache.set(result.id, {
      value: result,
      cohort: search ? snapshot : [],
      expiresAt,
      searchKey,
      searchContext,
    });
  }
}

export function getHotelHandoffFromCache(id: string, now = Date.now()) {
  purgeExpired(hotelCache, now);
  const entry = hotelCache.get(id);
  return entry && !productionSandboxInventory(entry.value)
    ? { hotel: clone(entry.value), expiresAt: entry.expiresAt }
    : null;
}

export function getHotelFromCache(id: string, now = Date.now()) {
  return getHotelHandoffFromCache(id, now)?.hotel ?? null;
}

export function getHotelDetailsCacheContext(
  id: string,
  search?: HotelSearchParams,
  now = Date.now(),
) {
  purgeExpired(hotelCache, now);
  purgeExpired(hotelSearchCache, now);

  if (search) {
    const cohort = hotelSearchCache.get(hotelSearchIdentity(search))?.value ?? [];
    const selected = cohort.find((hotel) => hotel.id === id);
    if (!selected || productionSandboxInventory(selected)) return null;
    return {
      hotel: clone(selected),
      searchContext: clone(search),
      relatedHotels: cohort
        .filter((hotel) => hotel.id !== id && !productionSandboxInventory(hotel))
        .map(clone),
    };
  }

  const selected = hotelCache.get(id);
  if (!selected || productionSandboxInventory(selected.value)) return null;
  // Keep the exact array that produced this offer. The latest criteria-keyed
  // search can belong to a different provider snapshot with identical criteria.
  const cohort = selected.cohort;
  return {
    hotel: clone(selected.value),
    searchContext: selected.searchContext ? clone(selected.searchContext) : null,
    relatedHotels: cohort
      .filter((hotel) => hotel.id !== id)
      .map(clone),
  };
}

export function toPublicFlight(result: NormalizedFlightResult): PublicFlightResult {
  const publicResult = { ...result };
  // Old KAYAK snapshots could derive fareTerms from arbitrary flattened fee labels.
  // Their supplier-row marker identifies that legacy shape; keep no unverified terms publicly.
  if (/^kayak(?: sandbox)?$/i.test(result.provider.trim()) && result.providerDetails && Object.hasOwn(result.providerDetails, "suppliedFacts")) {
    publicResult.fareTerms = [];
  }
  // Explicit projection also strips raw rows from offers cached before structured normalization.
  if (result.providerDetails) {
    const source = result.providerDetails;
    publicResult.providerDetails = {};
    for (const key of ["airlineBaggagePolicies", "offerOwner", "price", "totalEmissionsKg", "updatedAt", "passengerIdentityDocumentsRequired", "supportedIdentityDocumentTypes", "supportedLoyaltyProgrammes", "conditions", "optionalServices"] as const) {
      if (source[key] !== undefined) Object.assign(publicResult.providerDetails, { [key]: source[key] });
    }
  }
  delete publicResult.rawProviderReference;
  delete publicResult.providerOfferId;
  delete publicResult.providerExpiresAt;
  return publicResult;
}

export function toFlightDetailsOffer(result: NormalizedFlightResult): FlightDetailsOffer {
  const offer = { ...toPublicFlight(result) } as Partial<PublicFlightResult>;
  delete offer.bookingUrl;
  delete offer.partnerRedirectUrl;
  return offer as FlightDetailsOffer;
}

export function toPublicHotel(result: NormalizedHotelResult): PublicHotelResult {
  const publicResult = { ...result };
  delete publicResult.rawProviderReference;
  return publicResult;
}
