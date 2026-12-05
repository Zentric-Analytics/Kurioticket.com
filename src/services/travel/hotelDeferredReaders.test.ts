import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { createHash, randomUUID } from "node:crypto";
import { encodeCohort, decodeCohort, isCohortManifest } from "@/lib/search/cohortEncoding";
import { publishCohort } from "@/lib/search/publishCohort";
import { withCacheDiagnosticStage, currentSearchDiagnostics } from "@/lib/search/diagnosticContext";
import * as snapshotPublication from "./hotelSnapshotPublication";
import { readHotelSnapshotHandoffOrigin, type HotelSnapshotHandoffOrigin } from "./hotelOperationalBinding";
import { createCacheWriteGate } from "@/lib/search/cacheWriteGate";
import { persistHotelInventory } from "./persistHotelInventory";
import { publishHotelCohortAliases } from "./publishHotelCohortAliases";
import { hotelOccupancy } from "@/lib/hotels/hotelOccupancy";
import type { NormalizedHotelResult, HotelSearchParams } from "@/lib/types";
type Cached = { normalizedResult: unknown; searchContext: unknown; expiresAt: Date };
type Cache = { rememberHotelSearchCohort: typeof import("./providerResultCache").rememberHotelSearchCohort; getHotelHandoffResult: typeof import("./providerResultCache").getHotelHandoffResult; getProviderResult: (vertical: string, id: string) => Promise<NormalizedHotelResult | null>; getProviderResultWithContext: (vertical: string, id: string) => Promise<{ result: NormalizedHotelResult; searchContext: unknown } | null>; getHotelSearchCohort: (search: HotelSearchParams, now?: number, id?: string) => Promise<NormalizedHotelResult[]>; getHotelSearchSnapshotCohort: (search: HotelSearchParams, snapshot: string, now?: number) => Promise<NormalizedHotelResult[]> };
function load<T>(path: string, dependencies: Record<string, unknown>): T {
  const compiled = ts.transpileModule(readFileSync(path, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {} as T;
  runInNewContext(compiled, { exports, require: (name: string) => { assert.ok(name in dependencies, name); return dependencies[name]; }, console: { info() {}, error() {} }, Date, Map, Buffer, performance, structuredClone, URL, URLSearchParams, Request, Response, process: { env: {} } });
  return exports;
}
function fixture() {
  const rows = new Map<string, Cached>(); let failLookup = false;
  const reads: string[] = [];
  let publicationBarrier: (() => Promise<void>) | undefined;
  const dependencies = {
    "@/lib/productionSandboxPolicy": { productionSandboxInventory: () => false },
    "node:crypto": { createHash, randomUUID }, "@/lib/hotels/hotelOccupancy": { hotelOccupancy },
    "@/lib/search/cohortEncoding": { encodeCohort, decodeCohort, isCohortManifest },
    "@/lib/search/publishCohort": { publishCohort }, "./publishHotelCohortAliases": { publishHotelCohortAliases },
    "./hotelSnapshotPublication": snapshotPublication,
    "./hotelOperationalBinding": { readHotelSnapshotHandoffOrigin },
    "@/lib/search/cacheWriteGate": { runCacheWrite: (task: () => Promise<unknown>) => task() },
    "@/lib/search/diagnosticContext": { withCacheDiagnosticStage, currentSearchDiagnostics },
    "@/generated/prisma/client": { Prisma: { sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({ strings, values }), join: (values: unknown[]) => values } },
    "@/lib/prisma": { getPrisma: () => ({
      providerResultCache: { findUnique: async ({ where }: { where: { cacheKey: string } }) => { reads.push(where.cacheKey); return rows.get(where.cacheKey) ?? null; } },
      $transaction: async (task: (db: { $executeRaw: (query: unknown) => Promise<number> }) => Promise<unknown>) => {
        const writes = new Map<string, Cached>();
        const result = await task({ $executeRaw: async query => {
        const values = (query as { values?: unknown[] }).values;
        const text = (query as { strings?: string[] }).strings?.join("") ?? "";
        if (values && text.includes('UPDATE "ProviderResultCache" SET') && text.includes('jsonb_typeof("searchContext")')) {
          const prefix = "hotel:" + (values[4] as string).slice(0, -1);
          let affected = 0;
          for (const [key, row] of rows) if (key.startsWith(prefix) && !snapshotPublication.hasHotelSnapshotCertificate(row.searchContext)) {
            const context = row.searchContext && typeof row.searchContext === "object" && !Array.isArray(row.searchContext) ? row.searchContext : {};
            writes.set(key, { ...row, searchContext: snapshotPublication.certifiedHotelSnapshotContext(context) }); affected++;
          }
          return affected;
        }
        if (!Array.isArray(values) || !Array.isArray(values[0])) return 1;
        const pending = (values[0] as { values: [string, string, string, string, string, Date] }[]).map(({ values: row }) => ({ key: row[0], value: { normalizedResult: JSON.parse(row[3]), searchContext: JSON.parse(row[4]), expiresAt: row[5] } }));
        if (failLookup && pending.some(row => row.key.includes("__hotel-snapshot-lookup"))) throw Error("synthetic atomic publication failure");
        if (publicationBarrier && pending.some(row => row.key.includes("__hotel-snapshot-lookup"))) {
          const barrier = publicationBarrier; publicationBarrier = undefined; await barrier();
        }
        const guard = values[1] as { values?: unknown[] } | undefined;
        const conditions = guard?.values;
        let affected = 0;
        for (const row of pending) {
          const current = rows.get(row.key);
          if (conditions && current) {
            const expected = row.key === conditions[0] ? conditions[1] : conditions[5];
            const context = row.key === conditions[0] ? conditions[2] : conditions[6];
            if (!snapshotPublication.sameSnapshotJson(current.normalizedResult, JSON.parse(expected as string)) ||
              !snapshotPublication.sameSnapshotJson(current.searchContext, JSON.parse(context as string)) ||
              (row.key === conditions[0] && current.expiresAt <= (conditions[3] as Date))) continue;
          }
          writes.set(row.key, row.value); affected++;
        }
        return affected;
      } });
        for (const [key, value] of writes) rows.set(key, value);
        return result;
      },
    }) },
  };
  return { rows, reads, restart: (gate?: ReturnType<typeof createCacheWriteGate>) => load<Cache>("src/services/travel/providerResultCache.ts", {
    ...dependencies, "@/lib/search/cacheWriteGate": { runCacheWrite: gate ?? dependencies["@/lib/search/cacheWriteGate"].runCacheWrite },
  }), fail: () => { failLookup = true; }, pauseNextPublication: () => {
    let arrived!: () => void; let release!: () => void;
    const started = new Promise<void>(resolve => { arrived = resolve; });
    const resumed = new Promise<void>(resolve => { release = resolve; });
    publicationBarrier = async () => { arrived(); await resumed; };
    return { started, release };
  } };
}
const snapshot = "00000000-0000-4000-8000-000000000001";
const search: HotelSearchParams = { destination: "New York", destinationId: "place:nyc", checkIn: "2099-12-25", checkOut: "2099-12-29", guests: 2, adults: 1, children: 1, rooms: 1 };
const hotel = { id: "kayak-sandbox:" + snapshot + ":one", name: "Synthetic hotel", location: "New York", provider: "KAYAK sandbox", bookingUrl: "https://example.test/deal", totalPrice: 100, currency: "USD", propertyGroupId: snapshot + ":property" } as NormalizedHotelResult;

test("Hotel handoff captures the exact certified generation and the current progressive rate deadline", async () => {
  const f = fixture();
  const cache = f.restart();
  const publishedAt = Date.now();
  const rateLifetime = 30 * 60_000;
  const laterRate = { ...hotel, id: hotel.id.replace(":one", ":late"), totalPrice: 175 } as NormalizedHotelResult;

  assert.equal(await cache.rememberHotelSearchCohort([hotel], search, publishedAt), true);
  const original = await cache.getHotelHandoffResult(hotel.id, publishedAt);
  assert.deepEqual(original?.hotel, hotel);
  assert.equal(original?.expiresAt, publishedAt + rateLifetime);
  assert.ok(original?.generation?.id);
  assert.equal(await cache.getHotelHandoffResult(laterRate.id, publishedAt), null);

  const continuedAt = publishedAt + 30_000;
  assert.equal(await cache.rememberHotelSearchCohort([hotel, laterRate], search, continuedAt), true);
  const originalAfterContinuation = await f.restart().getHotelHandoffResult(hotel.id, publishedAt + rateLifetime);
  const later = await f.restart().getHotelHandoffResult(laterRate.id, publishedAt + rateLifetime);
  assert.deepEqual(later?.hotel, laterRate);
  assert.equal(later?.expiresAt, continuedAt + rateLifetime);
  assert.ok(later?.generation?.id);
  assert.notEqual(later.generation.id, original.generation.id);
  assert.equal(originalAfterContinuation?.generation?.id, later.generation.id);
  assert.equal(originalAfterContinuation?.expiresAt, later.expiresAt);
  assert.equal(await cache.getHotelHandoffResult(laterRate.id, continuedAt + rateLifetime), null);
});

test("Hotel handoff is bounded by the earliest required snapshot cache row", async () => {
  const f = fixture();
  const cache = f.restart();
  const publishedAt = Date.now();
  assert.equal(await cache.rememberHotelSearchCohort([hotel], search, publishedAt), true);
  const lookup = [...f.rows.entries()].find(([key]) => key.includes("__hotel-snapshot-lookup"))![1];
  const manifest = [...f.rows.entries()].find(([key]) => key.endsWith(":snapshot:" + snapshot))![1];
  const chunk = [...f.rows.entries()].find(([key]) => key.includes(":snapshot:") && key.includes(":chunk:"))![1];
  const requiredRows = [lookup, manifest, chunk];
  const normalExpiresAt = publishedAt + 30 * 60_000;
  const earlierExpiresAt = publishedAt + 10_000;
  for (const row of requiredRows) {
    row.expiresAt = new Date(earlierExpiresAt);
    const accepted = await cache.getHotelHandoffResult(hotel.id, earlierExpiresAt - 1);
    assert.equal(accepted?.expiresAt, earlierExpiresAt);
    assert.deepEqual(accepted?.hotel, hotel);
    assert.equal(await cache.getHotelHandoffResult(hotel.id, earlierExpiresAt), null);
    row.expiresAt = new Date(normalExpiresAt);
  }
});

test("a certified publication retains its immutable origin across late rates and private binding cleanup", async () => {
  const f = fixture();
  const cache = f.restart();
  const now = Date.now();
  const origin: HotelSnapshotHandoffOrigin = {
    binding: { requestId: randomUUID(), bindingId: randomUUID(), sessionId: randomUUID(),
      userId: null, transport: "android", originProduct: "hotel", environment: "staging", expiresAt: now + 60 * 60_000 },
    legacyExpiresAt: now + 35 * 60_000,
  };
  const sibling = { ...hotel, id: hotel.id.replace(":one", ":late"), totalPrice: 175 } as NormalizedHotelResult;
  assert.equal(await cache.rememberHotelSearchCohort([hotel], search, now, { snapshot, origin }), true);
  const afterFirst = await f.restart().getHotelHandoffResult(hotel.id, now);
  assert.equal(afterFirst?.authorization?.binding.bindingId, origin.binding.bindingId);
  assert.equal(afterFirst?.authorization?.legacyExpiresAt, origin.legacyExpiresAt);

  const snapshotRow = [...f.rows.entries()].find(([key]) => key.endsWith(":snapshot:" + snapshot))![1];
  const completeManifest = snapshotRow.normalizedResult as { hotelHandoffOriginV2: object };
  snapshotRow.normalizedResult = { ...completeManifest, hotelHandoffOriginV2: { ...completeManifest.hotelHandoffOriginV2, snapshot: randomUUID() } };
  const foreignOrigin = await cache.getHotelHandoffResult(hotel.id, now);
  assert.deepEqual(foreignOrigin?.hotel, hotel);
  assert.equal(foreignOrigin?.authorization, undefined, "moving origin metadata to a different snapshot cannot authorize it");
  snapshotRow.normalizedResult = completeManifest;

  const conflicting = { ...origin, binding: { ...origin.binding, requestId: randomUUID(), bindingId: randomUUID() } };
  await assert.rejects(cache.rememberHotelSearchCohort([hotel, sibling], search, now + 1, { snapshot, origin: conflicting }),
    snapshotPublication.HotelSnapshotPublicationError);
  assert.equal(await cache.getHotelHandoffResult(sibling.id, now + 1), null);

  const continuedAt = now + 90_000;
  assert.equal(await cache.rememberHotelSearchCohort([hotel, sibling], search, continuedAt), true);
  const afterPublication = await f.restart().getHotelHandoffResult(sibling.id, now + 30 * 60_000);
  assert.deepEqual(afterPublication?.hotel, sibling);
  assert.equal(afterPublication?.expiresAt, continuedAt + 30 * 60_000);
  assert.equal(afterPublication?.authorization?.binding.bindingId, origin.binding.bindingId);
  assert.equal(afterPublication?.authorization?.legacyExpiresAt, origin.legacyExpiresAt);
  assert.ok([...f.rows.keys()].every(key => !key.includes("operational-binding")),
    "no private row is required to read the certified publication");
  const criteriaManifest = [...f.rows.entries()].find(([key]) => key.includes("__hotel-search-cohort__") && !key.includes(":snapshot:") && !key.includes(":chunk:"))![1];
  assert.doesNotMatch(JSON.stringify(criteriaManifest.normalizedResult), /hotelHandoffOriginV2/);
  const publicContext = await f.restart().getProviderResultWithContext("hotel", sibling.id);
  assert.doesNotMatch(JSON.stringify(publicContext), /hotelHandoffOriginV2|legacyExpiresAt|authorization/);
});

test("a delayed earlier continuation cannot erase newer exact rates without individual rows", async () => {
  const f = fixture();
  const second = { ...hotel, id: hotel.id.replace(":one", ":two"), totalPrice: 120 } as NormalizedHotelResult;
  const third = { ...hotel, id: hotel.id.replace(":one", ":three"), totalPrice: 140 } as NormalizedHotelResult;
  assert.equal(await f.restart().rememberHotelSearchCohort([hotel], search), true);
  const pause = f.pauseNextPublication();
  const slowWriter = f.restart(createCacheWriteGate());
  const older = slowWriter.rememberHotelSearchCohort([hotel, second], search);
  await pause.started;
  try {
    assert.equal(await f.restart().rememberHotelSearchCohort([hotel, second], search), true);
    assert.equal(await f.restart().rememberHotelSearchCohort([hotel, second, third], search), true);
  } finally { pause.release(); }
  await assert.rejects(older, snapshotPublication.HotelSnapshotPublicationError);
  const reader = f.restart();
  assert.equal(f.rows.has("hotel:" + third.id), false);
  assert.deepEqual(await reader.getProviderResult("hotel", third.id), third);
  assert.deepEqual(await reader.getHotelSearchCohort(search, undefined, third.id), [hotel, second, third]);
  assert.equal(await slowWriter.rememberHotelSearchCohort([hotel, second, third], search), true,
    "a logical CAS rejection must not open the infrastructure cooldown");
});

test("conflicting immutable values fail before individual fallback or scheduling", async () => {
  const f = fixture(); const cache = f.restart();
  assert.equal(await cache.rememberHotelSearchCohort([hotel], search), true);
  const before = new Map(f.rows);
  let writes = 0; let scheduled = 0;
  await assert.rejects(persistHotelInventory(
    () => cache.rememberHotelSearchCohort([{ ...hotel, totalPrice: 999 } as NormalizedHotelResult], search),
    async () => { writes++; }, () => { scheduled++; }), snapshotPublication.HotelSnapshotPublicationError);
  assert.equal(writes, 0); assert.equal(scheduled, 0);
  assert.deepEqual(f.rows, before);
  assert.deepEqual(await f.restart().getProviderResult("hotel", hotel.id), hotel);
});

test("fresh marked individual rows cannot outlive, replace or bypass a complete cohort", async () => {
  for (const failure of ["expired", "chunk", "manifest", "lookup", "malformed-marker"]) {
    const f = fixture(); const cache = f.restart();
    assert.equal(await cache.rememberHotelSearchCohort([hotel], search), true);
    const context = snapshotPublication.certifiedHotelSnapshotContext(search);
    f.rows.set("hotel:" + hotel.id, { normalizedResult: { ...hotel, totalPrice: 999 }, searchContext: context,
      expiresAt: new Date(Date.now() + 60 * 60_000) } as Cached);
    assert.deepEqual(await cache.getProviderResult("hotel", hotel.id), hotel, "the complete cohort wins over conflicting individual data");
    const resolved = await cache.getProviderResultWithContext("hotel", hotel.id);
    assert.deepEqual(resolved?.result, hotel);
    assert.deepEqual(resolved?.searchContext, search);
    const manifest = [...f.rows.keys()].find(key => key.endsWith(":snapshot:" + snapshot))!;
    if (failure === "expired" || failure === "malformed-marker") f.rows.get(manifest)!.expiresAt = new Date(0);
    if (failure === "malformed-marker") (context as Record<string, unknown>)[snapshotPublication.HOTEL_SNAPSHOT_CERTIFICATE_KEY] = false;
    if (failure === "manifest") f.rows.delete(manifest);
    if (failure === "chunk") f.rows.delete([...f.rows.keys()].find(key => key.includes(":snapshot:") && key.includes(":chunk:"))!);
    if (failure === "lookup") f.rows.delete([...f.rows.keys()].find(key => key.includes("__hotel-snapshot-lookup"))!);
    assert.equal(await f.restart().getProviderResult("hotel", hotel.id), null, failure);
    assert.equal(await f.restart().getProviderResultWithContext("hotel", hotel.id), null, failure);
    if (failure !== "lookup") {
      assert.equal((await f.restart().getHotelSearchCohort(search, undefined, hotel.id)).length, 0);
      assert.equal((await f.restart().getHotelSearchSnapshotCohort(search, snapshot)).length, 0);
    }
  }
});

test("publication atomically upgrades legacy individual rows before optional marking", async () => {
  for (const context of [search, null, [], "legacy", [snapshotPublication.HOTEL_SNAPSHOT_CERTIFICATE_KEY], snapshotPublication.HOTEL_SNAPSHOT_CERTIFICATE_KEY]) {
    const f = fixture(); const cache = f.restart();
    f.rows.set("hotel:" + hotel.id, { normalizedResult: hotel, searchContext: context, expiresAt: new Date(Date.now() + 60 * 60_000) });
    assert.equal(await cache.rememberHotelSearchCohort([hotel], search), true);
    assert.equal(snapshotPublication.hasHotelSnapshotCertificate(f.rows.get("hotel:" + hotel.id)!.searchContext), true);
    f.rows.delete([...f.rows.keys()].find(key => key.includes(":snapshot:") && key.includes(":chunk:"))!);
    assert.equal(await cache.getProviderResult("hotel", hotel.id), null);
    assert.equal(await cache.getProviderResultWithContext("hotel", hotel.id), null);
  }
});

test("only unmarked legacy criteria cohorts may replace a missing snapshot alias", async () => {
  const f = fixture(); const cache = f.restart();
  assert.equal(await cache.rememberHotelSearchCohort([hotel], search), true);
  f.rows.delete([...f.rows.keys()].find(key => key.endsWith(":snapshot:" + snapshot))!);
  assert.equal((await cache.getHotelSearchCohort(search, undefined, hotel.id)).length, 0);
  const criteria = [...f.rows.entries()].find(([key]) => key.includes("__hotel-search-cohort__") && !key.includes(":snapshot:") && !key.includes(":chunk:"))![1];
  delete (criteria.normalizedResult as Record<string, unknown>)[snapshotPublication.HOTEL_SNAPSHOT_CERTIFICATE_KEY];
  assert.deepEqual(await cache.getHotelSearchCohort(search, undefined, hotel.id), [hotel]);
  assert.deepEqual(await cache.getHotelSearchSnapshotCohort(search, snapshot), [hotel]);
});

test("fresh workers resolve details, location and redirect before any optional individual write", async () => {
  const sibling = { ...hotel, id: hotel.id.replace(":one", ":sibling"), totalPrice: 175 } as NormalizedHotelResult;
  const f = fixture(); assert.equal(await f.restart().rememberHotelSearchCohort([hotel, sibling], search), true);
  assert.equal(f.rows.has("hotel:" + hotel.id), false, "no individual result was persisted");
  const cache = f.restart(); // New module/process-local memory, durable rows only.
  assert.deepEqual(await cache.getProviderResult("hotel", hotel.id), hotel);
  assert.deepEqual((await cache.getProviderResultWithContext("hotel", hotel.id))?.searchContext, search);
  const base = { "@/services/travel/providerResultCache": cache, "@/services/travel/hotelInventorySource": { isProviderHotelResult: (value: NormalizedHotelResult) => value.provider === "KAYAK sandbox" }, "@/lib/hotels/kayakHotelLocation": { kayakHotelLocationDetails: () => ({ address: "Synthetic address" }) }, "@/lib/searchCache": { getHotelFromCache: () => null, getHotelHandoffFromCache: () => null, getHotelDetailsCacheContext: () => null, getFlightFromCache: async () => null, toPublicHotel: (value: NormalizedHotelResult) => ({ id: value.id, name: value.name }) } };
  const details = load<{ GET: (request: Request) => Promise<Response> }>("src/app/api/hotels/details/route.ts", { ...base, "next/server": { NextResponse: { json: Response.json } }, "@/lib/hotels/hotelOccupancy": { hotelOccupancy } });
  // Match native's existing subset: no destinationId or adults/children split.
  const query = new URLSearchParams({ id: hotel.id, destination: search.destination, checkIn: search.checkIn, checkOut: search.checkOut, guests: "2", rooms: "1" });
  f.reads.length = 0;
  const detailResponse = await details.GET(new Request("https://example.test/api/hotels/details?" + query));
  assert.equal(detailResponse.status, 200); const detail = await detailResponse.json(); assert.equal(detail.hotel.id, hotel.id);
  assert.deepEqual(detail.propertyOffers.map((row: { hotel: { id: string } }) => row.hotel.id), [hotel.id, sibling.id]);
  const chunkReads = f.reads.filter(key => key.includes(":chunk:"));
  assert.ok(chunkReads.length > 0, "the fresh reader must load persisted chunks rather than process memory");
  assert.equal(new Set(chunkReads).size, chunkReads.length, "details must decode each immutable snapshot chunk only once per request");
  const location = load<{ resolveHotelLocation: (id: string) => Promise<{ hotelName: string } | null> }>("src/services/travel/hotelLocationResolver.ts", { ...base, "./hotelInventorySource": base["@/services/travel/hotelInventorySource"] });
  assert.equal((await location.resolveHotelLocation(hotel.id))?.hotelName, hotel.name);
  const redirect = load<{ POST: (request: Request) => Promise<Response> }>("src/app/api/redirect/route.ts", { ...base,
    "@/lib/deals/nativePackageStagingHandoff": {}, "@/shared/presentation/sandboxInventory": {},
    "next/server": { after: () => {}, NextResponse: { json: Response.json } }, "@/lib/productionSandboxPolicy": { productionSandboxHost: () => false },
    "@/lib/stagingSafety": { isStagingEnvironment: () => true }, "@/lib/hotels/hotelResultAvailability": { getHotelPriceDetails: () => ({ totalPrice: 100, currency: "USD" }) },
    "@/services/travel/flightRedirectHandoff": {}, "@/services/travel/kayakSandboxPublic": { sandboxBookingUrl: (url: string) => url },
    "@/services/providerHandoffActivity": { prepareProviderHandoffEvidence: (_request: Request, _activity: unknown, evidence: unknown) => evidence },
    "@/services/providerHandoffStore": { handoffTrackingId: () => undefined },
    "@/services/travel/hotelOperationalBinding": { kayakHotelSnapshot: () => snapshot, readHotelHandoffSearchEvidence: async () => undefined },
  });
  const redirected = await redirect.POST(new Request("https://example.test/api/redirect", { method: "POST", body: JSON.stringify({ type: "hotel", id: hotel.id }) }));
  assert.equal(redirected.status, 200); assert.deepEqual(await redirected.json(), { url: hotel.bookingUrl });
});

test("durable lookup rejects wrong snapshots, corrupt/incomplete generations and expired metadata", async () => {
  const f = fixture(); const cache = f.restart(); assert.equal(await cache.rememberHotelSearchCohort([hotel], search), true);
  assert.equal(await cache.getProviderResult("hotel", hotel.id.replace(snapshot, "00000000-0000-4000-8000-000000000002")), null);
  const index = [...f.rows.entries()].find(([key]) => key.includes("__hotel-snapshot-lookup"))!;
  const original = index[1].normalizedResult; index[1].normalizedResult = { format: "hotel-snapshot-lookup-v1", cohortId: "other-search" };
  assert.equal(await cache.getProviderResult("hotel", hotel.id), null); index[1].normalizedResult = original;
  index[1].expiresAt = new Date(0); assert.equal(await cache.getProviderResultWithContext("hotel", hotel.id), null); index[1].expiresAt = new Date(Date.now() + 60000);
  const chunk = [...f.rows.keys()].find(key => key.includes(":snapshot:") && key.includes(":chunk:"))!; f.rows.delete(chunk);
  assert.equal(await f.restart().getProviderResult("hotel", hotel.id), null);
  assert.equal(await f.restart().getProviderResultWithContext("hotel", hotel.id), null);
});

test("lookup publication is mandatory and deferral defaults off for old rolling readers", async () => {
  const f = fixture(); f.fail(); await assert.rejects(f.restart().rememberHotelSearchCohort([hotel], search), snapshotPublication.HotelSnapshotPublicationError);
  assert.equal([...f.rows.keys()].some(key => key.includes("__hotel-snapshot-lookup")), false);
  assert.equal([...f.rows.keys()].some(key => key.endsWith(":snapshot:" + snapshot)), false);
  const route = readFileSync("src/app/api/mobile/v1/hotels/progressive/route.ts", "utf8");
  assert.match(route, /defer:\s*process\.env\.HOTEL_DEFER_INDIVIDUAL_WRITES === "true" \? after : undefined/);
  // Legacy individual rows remain valid through the rollout before activation.
  const expiresAt = Date.now() + 60_000;
  f.rows.set("hotel:" + hotel.id, { normalizedResult: hotel, searchContext: search, expiresAt: new Date(expiresAt) });
  assert.deepEqual(await f.restart().getProviderResult("hotel", hotel.id), hotel);
  const handoff = await f.restart().getHotelHandoffResult(hotel.id, expiresAt - 1);
  assert.deepEqual(handoff?.hotel, hotel);
  assert.equal(handoff?.expiresAt, expiresAt);
  assert.equal(handoff?.generation, undefined);
  assert.equal(await f.restart().getHotelHandoffResult(hotel.id, expiresAt), null);
});
