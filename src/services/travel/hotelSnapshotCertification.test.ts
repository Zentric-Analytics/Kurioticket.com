import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as snapshotPublication from "./hotelSnapshotPublication";
import { persistHotelInventory } from "./persistHotelInventory";
import type { HotelSearchParams, NormalizedHotelResult } from "@/lib/types";

const snapshot = "00000000-0000-4000-8000-000000000001";
const search = { destination: "Synthetic", checkIn: "2099-12-25", checkOut: "2099-12-29", guests: 2, rooms: 1 };
const hotel = { id: `kayak-sandbox:${snapshot}:one`, provider: "KAYAK sandbox", totalPrice: 100 } as NormalizedHotelResult;
function fixture(rows: NormalizedHotelResult[], rejects: boolean, published = true, deferred = true) {
  const memory: NormalizedHotelResult[][] = []; const individuals: boolean[] = []; const certificates: boolean[] = []; const scheduled: Array<() => Promise<void>> = [];
  const registration = { id: "kayak", timeoutMs: 1000, supports: () => true,
    hotelBatch: async () => ({ supported: true, results: rows, batch: { checkpoint: null } }) };
  const dependencies: Record<string, unknown> = {
    "@/shared/search/inventory": { inventoryAccounting: () => [] },
    "./metasearch": { settleWithDeadline: (task: (signal: AbortSignal) => unknown) => task(new AbortController().signal) },
    "./providerRegistry": { providersFor: () => [registration], registeredProviderReady: () => true,
      runRegisteredProviders: async () => [{ provider: "KAYAK sandbox", status: "success", results: rows, latencyMs: 1 }] },
    "@/lib/searchCache": { rememberHotels: (value: NormalizedHotelResult[]) => { memory.push(value); } },
    "./providerSearchOutcome": { providerSearchWarnings: () => [] },
    "@/lib/hotels/hotelResultAvailability": { compareHotelsByAvailablePrice: () => 0 },
    "./kayakMetasearchProvider": {},
    "./providerResultCache": { getHotelSearchSnapshotCohort: async () => [],
      rememberHotelSearchCohort: async () => { if (rejects) throw new snapshotPublication.HotelSnapshotPublicationError(); return published; },
      rememberProviderResults: async (_vertical: string, _rows: unknown[], _search: unknown, _now: number, options: { requireComplete: boolean; requiresHotelSnapshot?: boolean }) => { individuals.push(options.requireComplete); certificates.push(options.requiresHotelSnapshot === true); } },
    "./persistHotelInventory": { persistHotelInventory }, "./hotelSnapshotPublication": snapshotPublication,
    "./hotelOperationalBinding": {},
  };
  const api = {} as {
    searchHotels: (search: HotelSearchParams, options: { defer?: (task: () => Promise<void>) => void }) => Promise<unknown>;
    searchHotelsByProvider: (search: HotelSearchParams, provider: string, options: { defer?: (task: () => Promise<void>) => void }) => Promise<unknown>;
    searchHotelBatch: (search: HotelSearchParams, context: object, snapshot: string, checkpoint: undefined, options: { defer?: (task: () => Promise<void>) => void }) => Promise<unknown>;
  };
  const compiled = ts.transpileModule(readFileSync("src/services/travel/hotelAggregator.ts", "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  runInNewContext(compiled, { exports: api, require: (name: string) => { assert.ok(name in dependencies, name); return dependencies[name]; }, Date, Map, Set, console: { info() {} } });
  const options = deferred ? { defer: (task: () => Promise<void>) => { scheduled.push(task); } } : {};
  return { memory, individuals, certificates, scheduled, calls: [() => api.searchHotels(search, options),
    () => api.searchHotelsByProvider(search, "kayak-sandbox", options),
    () => api.searchHotelBatch(search, {}, snapshot, undefined, options)] };
}
test("ordinary, provider-only and progressive paths never expose rejected snapshot candidates", async () => {
  for (const rows of [[hotel], [hotel, { ...hotel, id: "legacy" }]]) {
    for (const throws of [true, false]) {
      const f = fixture(rows, throws, false);
      for (const call of f.calls) await assert.rejects(call, snapshotPublication.HotelSnapshotPublicationError);
      assert.deepEqual(f.memory, []); assert.deepEqual(f.individuals, []); assert.deepEqual(f.scheduled, []);
    }
  }
});
test("certified snapshots use durable readers and optional individual persistence", async () => {
  const f = fixture([hotel], false);
  for (const call of f.calls) await call();
  assert.deepEqual(f.memory, []); assert.deepEqual(f.individuals, []); assert.equal(f.scheduled.length, 3);
  for (const task of f.scheduled) await task();
  assert.deepEqual(f.individuals, [false, false, false]);
  assert.deepEqual(f.certificates, [true, true, true]);
});
test("synchronous snapshot persistence also requires the durable certificate", async () => {
  const f = fixture([hotel], false, true, false);
  for (const call of f.calls) await call();
  assert.deepEqual(f.memory, []); assert.equal(f.scheduled.length, 0);
  assert.deepEqual(f.individuals, [false, false, false]); assert.deepEqual(f.certificates, [true, true, true]);
});
test("legacy individual fallback and memory continuity remain available", async () => {
  const rows = [{ ...hotel, id: "legacy" }]; const f = fixture(rows, false, false);
  for (const call of f.calls.slice(0, 2)) await call();
  assert.deepEqual(f.individuals, [true, true]); assert.deepEqual(JSON.parse(JSON.stringify(f.memory)), [rows, rows]); assert.equal(f.scheduled.length, 0);
});
