import { createSearchDiagnostics } from "@/shared/search/diagnostics";
import { withSearchDiagnosticContext } from "@/lib/search/diagnosticContext";
import { diagnosticSearchResponse } from "@/lib/search/diagnosticResponse";
import { withOperationalGuestDevice } from "@/lib/operationalGuestDeviceObservation";
import { allowsNativePackageStagingHandoff } from "@/lib/deals/nativePackageStagingHandoff";
import { hasDisplayOnlyInventory } from "@/shared/presentation/sandboxInventory";
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import ts from "typescript";
import type { OperationalSessionReference } from "@/lib/operationalSearchSession";
import { handoffTrackingId, type AttributedHandoff } from "@/services/providerHandoffStore";
import { prepareProviderHandoffEvidence, recordProviderHandoffActivity } from "@/services/providerHandoffActivity";
import { createHandoffSearchBinding, handoffSearchHistoryMetadata, verifyHandoffSearchBinding, type HandoffSearchBinding } from "@/services/handoffSearchBinding";
import { issueResultHandoffAuthorization, verifyResultHandoffAuthorization } from "@/services/resultHandoffAuthorization";
import { resultHandoffProtocolHeader, resultHandoffProtocol } from "@/lib/resultHandoffAuthorizationWire";
import { countHotelInventory, readHotelResultAccounting } from "@/lib/hotels/hotelResultAccounting";
import { isProviderHotelResult } from "./hotelInventorySource";
import { createHotelOperationalBindingStore, kayakHotelSnapshot, returnedKayakHotelSnapshot } from "./hotelOperationalBinding";

const snapshot = "11111111-1111-4111-8111-111111111111";
const otherSnapshot = "22222222-2222-4222-8222-222222222222";
const requestId = "33333333-3333-4333-8333-333333333333";
const wrongRequestId = "44444444-4444-4444-8444-444444444444";
const provider = "KAYAK sandbox";
const result = (snapshotId = snapshot, row = "210:2") => ({ id: "kayak-sandbox:" + snapshotId + ":" + row, provider });

type Row = { cacheKey: string; vertical: string; resultId: string; normalizedResult: Record<string, unknown>; expiresAt: Date };
function fixture(start = 1_800_000_000_000) {
  let clock = start;
  const rows = new Map<string, Row>();
  let available = true;
  const tx = {
    $executeRaw: async () => 0,
    providerResultCache: {
      createMany: async ({ data, skipDuplicates }: { data: Row[]; skipDuplicates: boolean }) => {
        assert.equal(skipDuplicates, true);
        assert.equal(data.length, 1);
        const row = data[0];
        if (rows.has(row.cacheKey)) return { count: 0 };
        rows.set(row.cacheKey, structuredClone(row));
        return { count: 1 };
      },
      findUnique: async ({ where }: { where: { cacheKey: string } }) => rows.get(where.cacheKey) ?? null,
    },
  };
  type Database = NonNullable<ReturnType<Parameters<typeof createHotelOperationalBindingStore>[0]>>;
  const db = { $transaction: async (fn: (transaction: typeof tx) => Promise<unknown>) => fn(tx) } as unknown as Database;
  const store = createHotelOperationalBindingStore(() => available ? db : null, () => clock);
  const session: OperationalSessionReference = { id: "55555555-5555-4555-8555-555555555555", environment: "staging", expiresAt: new Date(clock + 5 * 60_000) };
  return { store, session, rows, now: () => clock, advance: (ms: number) => { clock += ms; }, unavailable: () => { available = false; } };
}

test("snapshot extraction accepts only normalized KAYAK offers scoped to a server snapshot", () => {
  assert.equal(kayakHotelSnapshot(result()), snapshot);
  assert.equal(kayakHotelSnapshot({ ...result(), provider: "Different provider" }), undefined);
  assert.equal(kayakHotelSnapshot({ id: "kayak-sandbox:210:2", provider }), undefined);
  assert.equal(kayakHotelSnapshot({ id: "kayak-sandbox:" + snapshot + ":", provider }), undefined);
  assert.equal(returnedKayakHotelSnapshot([result(), result(snapshot, "210:3")]), snapshot);
  assert.equal(returnedKayakHotelSnapshot([result(), result(otherSnapshot)]), undefined);
  assert.equal(returnedKayakHotelSnapshot([result(), { id: "kayak-sandbox:invalid", provider }]), undefined);
  assert.equal(returnedKayakHotelSnapshot([]), undefined);
});

test("private binding survives a browser reload, but never another account, session or environment", async () => {
  const { store, session, rows } = fixture();
  for (const owner of [null, "account-a"]) {
    const id = owner === null ? snapshot : otherSnapshot;
    assert.equal(await store.remember(id, requestId, session, owner), true);
    assert.equal(await store.resolve(id, session, owner), requestId);
    assert.equal(await store.resolve(id, session, owner === null ? "account-a" : null), undefined);
    assert.equal(await store.resolve(id, { ...session, id: "66666666-6666-4666-8666-666666666666" }, owner), undefined);
    assert.equal(await store.resolve(id, { ...session, environment: "production" }, owner), undefined);
    assert.equal(await store.resolve(id, null, owner), undefined);
  }
  assert.equal(rows.size, 2);
  for (const row of rows.values()) {
    assert.ok(!row.cacheKey.startsWith("hotel:"));
    assert.deepEqual(Object.keys(row.normalizedResult).sort(), ["operationalSessionId", "requestId", "userId"]);
    assert.equal(+row.expiresAt, +session.expiresAt);
  }
});

test("duplicate snapshots cannot replace the original reference or extend its expiry", async () => {
  const { store, session, rows, advance } = fixture();
  assert.equal(await store.remember(snapshot, requestId, session, null), true);
  advance(60_000);
  const renewed = { ...session, expiresAt: new Date(+session.expiresAt + 30 * 60_000) };
  assert.equal(await store.remember(snapshot, wrongRequestId, renewed, "different-account"), false);
  assert.equal(await store.remember(snapshot, wrongRequestId, renewed, null), false);
  assert.equal(await store.resolve(snapshot, renewed, null), requestId);
  assert.equal(+Array.from(rows.values())[0].expiresAt, +session.expiresAt);
  advance(4 * 60_000);
  assert.equal(await store.resolve(snapshot, renewed, null), undefined);
  assert.equal(await store.resolve(snapshot, session, null), undefined);
});

test("missing evidence or a database outage never invents a binding", async () => {
  const { store, session, rows, unavailable } = fixture();
  assert.equal(await store.remember(snapshot, "not-a-uuid", session, null), false);
  assert.equal(await store.remember(snapshot, requestId, null, null), false);
  assert.equal(await store.remember(snapshot, requestId, { ...session, environment: "production" }, null), false);
  assert.equal(await store.resolve(snapshot, session, null), undefined);
  assert.equal(rows.size, 0);
  unavailable();
  assert.equal(await store.remember(snapshot, requestId, session, null), false);
  assert.equal(await store.resolve(snapshot, session, null), undefined);
});

test("a published hotel rate retains its original binding past session expiry, including a sibling rate", async () => {
  const { store, session, rows, now, advance } = fixture();
  const binding: HandoffSearchBinding = { requestId, bindingId: randomUUID(), originProduct: "hotel",
    userId: "account-a", sessionId: session.id, transport: "ios", environment: "staging", expiresAt: now() + 30 * 60_000 };
  advance(4 * 60_000 + 59_000);
  assert.equal(await store.remember(snapshot, requestId, session, "account-a", binding), true);
  assert.deepEqual((await store.resolveProgressive(snapshot, session, "account-a"))?.handoffSearchBinding, binding);
  advance(1_001);
  assert.equal(await store.resolve(snapshot, session, "account-a"), undefined, "expired session still cannot authorize the old flow");
  const alternateRate = result(snapshot, "210:3");
  const restored = await store.readResultEvidence(alternateRate);
  assert.deepEqual(restored, { binding, expiresAt: binding.expiresAt });
  assert.equal(await store.readResultEvidence(result(otherSnapshot, "210:3")), undefined);
  const request = new Request("https://staging.kurioticket.com/api/redirect", { headers: { "x-mobile-platform": "ios" } });
  const previousMode = process.env.TRAVEL_PROVIDER_MODE;
  process.env.TRAVEL_PROVIDER_MODE = "staging";
  try {
    const check = (userId: string | null, references: readonly unknown[] = []) => verifyHandoffSearchBinding({
      request, binding: restored!.binding, proof: undefined, product: "hotel", userId, session: null, references, now: now(),
    });
    assert.deepEqual(check("account-a"), { verified: { requestId, bindingId: binding.bindingId, owner: "registered" } });
    assert.deepEqual(check("account-b"), { reason: "identity_mismatch" });
    assert.deepEqual(check(null), { reason: "identity_mismatch" });
    assert.deepEqual(check("account-a", [wrongRequestId]), { reason: "conflicting_evidence" });
  } finally {
    if (previousMode === undefined) delete process.env.TRAVEL_PROVIDER_MODE;
    else process.env.TRAVEL_PROVIDER_MODE = previousMode;
  }
  const row = [...rows.values()][0];
  assert.equal(row.normalizedResult.operationalSessionExpiresAtMs, +session.expiresAt);
  assert.equal(+row.expiresAt, binding.expiresAt);
  advance(25 * 60_000);
  assert.equal(await store.readResultEvidence(alternateRate), undefined, "proof cannot outlive the private rate binding");
});

test("later progressive rates retain their original binding for the bounded extra publication window", async () => {
  const { store, session, now, advance } = fixture();
  const binding: HandoffSearchBinding = { requestId, bindingId: randomUUID(), originProduct: "hotel",
    userId: null, sessionId: session.id, transport: "android", environment: "staging", expiresAt: now() + 60 * 60_000 };
  assert.equal(await store.remember(snapshot, requestId, session, null, binding, { progressive: true }), true);
  advance(31 * 60_000);
  assert.deepEqual(await store.readResultEvidence(result(snapshot, "late-page-rate")), { binding, expiresAt: now() + 4 * 60_000 });
  assert.equal(await store.resolve(snapshot, session, null), undefined);
  advance(4 * 60_000);
  assert.equal(await store.readResultEvidence(result(snapshot, "late-page-rate")), undefined);
});

test("actual redirect captures the selected hotel rate and binding before deferred recording", async (t) => {
  const source = readFileSync("src/app/api/redirect/route.ts", "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exported: { POST?: (request: Request) => Promise<Response> } = {};
  const tasks: Array<() => Promise<unknown>> = [];
  const records: AttributedHandoff[] = [];
  const prepared: Array<ReturnType<typeof prepareProviderHandoffEvidence>> = [];
  let analyticsEvents = 0;
  const identity = async () => ({ userId: "account-a", visitorId: null, applicationSource: "WEB" as const });
  const offer = { ...result(), bookingUrl: "https://provider.example/sandbox", location: "Test address", price: 100, currency: "USD" };
  const { store, session, rows, now } = fixture(Date.now());
  const binding: HandoffSearchBinding = { requestId, bindingId: randomUUID(), originProduct: "hotel",
    userId: "account-a", sessionId: session.id, transport: "web", environment: "staging", expiresAt: now() + 60 * 60_000 };
  const authorizationExpiresAt = now() + 30 * 60_000;
  const expiresAt = authorizationExpiresAt + 60_000;
  let routeTimes: number[] = [];
  class RouteClock extends Date {
    static override now() { return routeTimes.shift() ?? now(); }
  }
  const generation = { id: randomUUID() };
  let certified = false;
  let fallbackFailure = false;
  const readIds: string[] = [];
  const stubs: Record<string, unknown> = {
    "@/shared/search/diagnostics": { createSearchDiagnostics },
    "@/lib/search/diagnosticContext": { withSearchDiagnosticContext },
    "@/lib/search/diagnosticResponse": { diagnosticSearchResponse },
    "@/lib/productionSandboxPolicy": { productionSandboxHost: () => false },
    "@/lib/deals/nativePackageStagingHandoff": { allowsNativePackageStagingHandoff },
    "@/shared/presentation/sandboxInventory": { hasDisplayOnlyInventory },
    "@/services/travel/hotelInventorySource": { isProviderHotelResult: () => true },
    "next/server": { after: (task: () => Promise<unknown>) => tasks.push(task), NextResponse: { json: Response.json } },
    "@/lib/searchCache": { getHotelHandoffFromCache: () => null, getFlightHandoffFromCache: async () => null },
    "@/lib/hotels/hotelResultAvailability": { getHotelPriceDetails: () => ({ totalPrice: 100, currency: "USD" }) },
    "@/lib/stagingSafety": { isStagingEnvironment: () => true },
    "@/services/travel/flightRedirectHandoff": { revalidateFlightRedirectHandoff: () => { throw new Error("not a flight"); } },
    "@/services/travel/kayakSandboxPublic": { sandboxBookingUrl: (value: string) => value },
    "@/services/travel/providerResultCache": { getHotelHandoffResult: async (id: string) => id === offer.id
      ? { hotel: offer, expiresAt, generation, ...(certified ? { authorization: { binding, legacyExpiresAt: authorizationExpiresAt } } : {}) }
      : null },
    "@/services/providerHandoffActivity": {
      prepareProviderHandoffEvidence: (...[request, activity, evidence]: Parameters<typeof prepareProviderHandoffEvidence>) => {
        const captured = prepareProviderHandoffEvidence(request, activity, evidence, identity);
        prepared.push(captured);
        return captured;
      },
      recordProviderHandoffActivity: (...[request, activity, , evidence]: Parameters<typeof recordProviderHandoffActivity>) =>
        recordProviderHandoffActivity(request, activity, {
          identity,
          redirect: async (input) => { records.push(input); },
          event: async () => { analyticsEvents++; },
        }, evidence),
    },
    "@/services/providerHandoffStore": { handoffTrackingId },
    "@/services/travel/hotelOperationalBinding": {
      kayakHotelSnapshot,
      readHotelHandoffSearchEvidence: async (value: { id: string; provider: string }, at: number) => {
        readIds.push(value.id);
        if (fallbackFailure) {
          await new Promise(resolve => setTimeout(resolve, 25));
          throw new Error("synthetic bounded private lookup failure");
        }
        return store.readResultEvidence(value, at);
      },
    },
  };
  runInNewContext(compiled, { exports: exported, Request, Response, URL, Date: RouteClock, require: (name: string) => {
    if (!(name in stubs)) throw new Error("Unexpected import: " + name);
    return stubs[name];
  } });
  assert.ok(exported.POST);
  const previousMode = process.env.TRAVEL_PROVIDER_MODE;
  process.env.TRAVEL_PROVIDER_MODE = "staging";
  try {
    for (const scenario of ["valid", "conflict", "private-expiry"] as const) {
      const supplied = scenario === "conflict" ? wrongRequestId : undefined;
      routeTimes = scenario === "private-expiry"
        ? [authorizationExpiresAt - 1, authorizationExpiresAt] : [now(), now()];
      assert.equal(await store.remember(snapshot, requestId, session, "account-a", binding), true);
      const response = await exported.POST(new Request("https://fixture.example/api/redirect", {
        method: "POST", headers: { "sec-fetch-site": "same-origin" },
        body: JSON.stringify({ type: "hotel", id: offer.id, operationalRequestId: supplied, operationalHotelSnapshotId: otherSnapshot }),
      }));
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { url: offer.bookingUrl });
      assert.equal(readIds.length, records.length + 1, "the binding must be read before sending the URL");
      const evidence = prepared.at(-1)!;
      assert.equal(evidence.authorizationExpiresAt, authorizationExpiresAt);
      assert.equal(evidence.prepared?.provenance.selection.generation?.id, scenario === "private-expiry" ? undefined : generation.id);

      rows.clear();
      assert.equal(await store.readResultEvidence(offer), undefined);
      await tasks.shift()!();
      const recorded = records.at(-1)!;
      assert.equal(recorded.resultId, offer.id);
      assert.equal(recorded.operationalHotelSnapshotId, supplied ? undefined : snapshot);
      assert.equal(recorded.operationalRequestId, supplied ? undefined : requestId);
      assert.equal(recorded.correlationReason, supplied ? "conflicting_evidence" : undefined);
      const accepted = recorded.acceptedSearchResult;
      if (scenario !== "valid") {
        assert.equal(accepted, undefined);
      } else {
        assert.ok(accepted);
        assert.equal(accepted.requestId, requestId);
        assert.equal(accepted.bindingId, binding.bindingId);
        assert.equal(accepted.selection.resultId, offer.id);
        assert.equal(accepted.selection.expiresAt, expiresAt);
        assert.equal(accepted.selection.generation?.id, generation.id);
        assert.ok(accepted.acceptedAtMs >= accepted.requestedAtMs);
      }
    }
    assert.equal(records.length, 3);
    assert.deepEqual(readIds, [offer.id, offer.id, offer.id]);

    const keys = ["TRAVEL_RESULT_HANDOFF_AUTHORIZATION_MODE", "TRAVEL_RESULT_HANDOFF_AUTHORIZATION_SECRET"] as const;
    const previous = keys.map(key => process.env[key]);
    t.after(() => keys.forEach((key, index) => {
      if (previous[index] === undefined) delete process.env[key]; else process.env[key] = previous[index];
    }));
    process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_MODE = "issue";
    process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_SECRET = "synthetic-hotel-certified-result-grant-test";
    const headers = { "sec-fetch-site": "same-origin", [resultHandoffProtocolHeader]: resultHandoffProtocol };
    const makeRequest = (proof?: string) => new Request("https://fixture.example/api/redirect", {
      method: "POST", headers, body: JSON.stringify({ type: "hotel", id: offer.id, resultHandoffAuthorization: proof }),
    });
    const proof = issueResultHandoffAuthorization(binding, "search", expiresAt, makeRequest()).resultHandoffAuthorization;
    assert.ok(proof);
    // The legacy read is fault-injected. The modern miss must not pick up
    // customer identity or block the existing provider URL.
    fallbackFailure = true;
    const legacyStart = performance.now();
    const legacy = await exported.POST(makeRequest());
    const legacyMs = performance.now() - legacyStart;
    assert.equal(legacy.status, 200);
    assert.deepEqual(await legacy.json(), { url: offer.bookingUrl });
    await tasks.shift()!();
    assert.equal(records.at(-1)?.acceptedSearchResult, undefined);
    assert.equal(readIds.length, 4);

    certified = true;
    routeTimes = [authorizationExpiresAt + 1, authorizationExpiresAt + 1];
    const certifiedStart = performance.now();
    const modern = await exported.POST(makeRequest(proof));
    const certifiedMs = performance.now() - certifiedStart;
    assert.equal(modern.status, 200);
    assert.deepEqual(await modern.json(), { url: offer.bookingUrl });
    await tasks.shift()!();
    const receipt = records.at(-1)?.acceptedSearchResult;
    assert.equal(receipt?.selection.resultId, offer.id);
    assert.equal(receipt?.selection.generation?.id, generation.id);
    assert.equal(receipt?.authorization?.scope, "search");
    assert.equal(receipt?.authorization?.expiresAtMs, expiresAt);
    assert.equal(readIds.length, 4, "the certified route must skip the additional private read");
    assert.equal(analyticsEvents, 0);
    t.diagnostic(`Synthetic redirect with 25 ms private lookup delay: legacy ${legacyMs.toFixed(2)} ms, certified ${certifiedMs.toFixed(2)} ms`);
  } finally {
    if (previousMode === undefined) delete process.env.TRAVEL_PROVIDER_MODE;
    else process.env.TRAVEL_PROVIDER_MODE = previousMode;
  }
});

test("Android progressive route authorizes a later publication only for the original owner and cursor", async (t) => {
  const keys = ["TRAVEL_PROVIDER_MODE", "TRAVEL_RESULT_HANDOFF_AUTHORIZATION_MODE", "TRAVEL_RESULT_HANDOFF_AUTHORIZATION_SECRET"] as const;
  const previous = keys.map(key => process.env[key]);
  t.after(() => keys.forEach((key, index) => {
    if (previous[index] === undefined) delete process.env[key]; else process.env[key] = previous[index];
  }));
  process.env.TRAVEL_PROVIDER_MODE = "staging";
  process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_MODE = "issue";
  process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_SECRET = "synthetic-hotel-result-protocol-v2-authorization-test";
  const source = readFileSync("src/app/api/mobile/v1/hotels/progressive/route.ts", "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exported: { POST?: (request: Request) => Promise<Response> } = {};
  const { store, session, now, advance, rows } = fixture(Date.now());
  const tasks: Array<() => Promise<unknown>> = [];
  const histories: Array<{ requestId: string; query: Record<string, unknown> }> = [];
  let providerCalls = 0;
  const stubs: Record<string, unknown> = {
    "@/shared/search/diagnostics": { createSearchDiagnostics },
    "@/lib/search/diagnosticContext": { withSearchDiagnosticContext },
    "@/lib/search/diagnosticResponse": { diagnosticSearchResponse },
    "node:crypto": { createHmac, randomUUID, timingSafeEqual },
    "@/services/travel/hotelAggregator": {
      hotelSearchRequiresCanonicalResponse: () => false,
      searchHotelBatch: async (_search: unknown, _context: unknown, snapshotId: string, checkpoint: unknown, options: {
        bindSnapshot: (snapshot: string, progressive: boolean) => Promise<{ binding: HandoffSearchBinding; legacyExpiresAt: number } | undefined>;
      }) => {
        providerCalls++;
        const first = { ...result(snapshotId, "1:1"), propertyGroupId: "same-property" }, second = { ...result(snapshotId, "1:2"), propertyGroupId: "same-property" };
        const origin = await options.bindSnapshot(snapshotId, !checkpoint);
        assert.ok(origin, "the supplier publication needs the original bound snapshot");
        return { supported: true, results: checkpoint ? [second] : [first], cumulative: checkpoint ? [first, second] : [first],
          hotelHandoffPublication: { snapshot: snapshotId, ...origin, expiresAt: now() + 30 * 60_000 },
          batch: { providerRows: 2, checkpoint: checkpoint ? null : { nextPage: 1, total: 2, pageHashes: ["a".repeat(43)] } } };
      },
    },
    "@/lib/productionSandboxPolicy": { productionSandboxHost: () => false },
    "@/app/api/hotels/search/route": { POST: () => { throw new Error("unexpected canonical fallback"); } },
    "@/lib/searchNetworkObservation": { searchNetworkObservation: () => ({}) },
    "@/lib/operationalGuestDeviceObservation": { withOperationalGuestDevice },
    "next/server": { after: (task: () => Promise<unknown>) => tasks.push(task), NextResponse: { json: Response.json } },
    "@/lib/operationalSearchSession": {
      prepareOperationalSearchSession: (request: Request) => ({ reference: request.headers.get("x-fixture-session") === "changed"
        ? { ...session, id: "77777777-7777-4777-8777-777777777777" } : session }),
      operationalSessionMetadata: (reference: OperationalSessionReference) => ({ operationalSessionId: reference.id }),
      attachOperationalSearchSession: (response: Response) => response,
    },
    "@/services/requestActivityIdentity": { resolveRequestActivityIdentity: async (request: Request) => ({ userId: request.headers.get("x-fixture-actor") || null, visitorId: null, applicationSource: "ANDROID" }) },
    "@/services/operationalActivityService": {
      logProviderCall: async () => {},
      logSearchHistory: async (value: { requestId: string; query: Record<string, unknown> }) => { histories.push(value); },
    },
    "@/services/analyticsService": { trackAnalyticsEvent: () => { assert.fail("no Analytics consent"); } },
    "@/lib/validation": { hotelSearchSchema: { safeParse: (value: unknown) => ({ success: true, data: value }) } },
    "@/lib/rate-limit": { getClientIp: () => "fixture", checkRateLimit: () => ({ allowed: true }) },
    "@/lib/kayak-client-ip": { getKayakClientIp: () => "fixture" },
    "@/lib/feature-controls/service": { isFeatureEnabled: async () => true },
    "@/services/travel/kayakSandbox": { isKayakSandboxEnabled: () => true, KayakError: Error },
    "@/lib/searchCache": { toPublicHotel: (value: unknown) => value },
    "@/lib/travel/searchContract": { classifyHotels: (results: unknown[], _warnings: unknown[], requestId: string) => ({ results, requestId, status: "available" }) },
    "@/services/travel/hotelOperationalBinding": { rememberHotelOperationalBinding: store.remember,
      resolveProgressiveHotelOperationalBinding: store.resolveProgressive, returnedKayakHotelSnapshot,
      rememberHotelSnapshotHandoffOrigin: async (snapshot: string, binding: HandoffSearchBinding, reference: OperationalSessionReference, progressive: boolean) => {
        let legacyExpiresAt: number | undefined;
        const bound = await store.remember(snapshot, binding.requestId, reference, binding.userId, binding,
          { progressive, onRemembered: (expiresAt) => { legacyExpiresAt = expiresAt; } });
        return bound ? { binding, legacyExpiresAt } : undefined;
      },
    },
    "@/services/resultHandoffAuthorization": { issueResultHandoffAuthorization },
    "@/services/handoffSearchBinding": { createHandoffSearchBinding, handoffSearchHistoryMetadata,
      handoffSearchProof: (binding: HandoffSearchBinding | undefined) => binding ? { correlationProof: binding.bindingId } : {} },
    "@/lib/hotels/hotelResultAccounting": { countHotelInventory },
    "@/services/travel/hotelInventorySource": { isProviderHotelResult },
  };
  runInNewContext(compiled, { exports: exported, Request, Response, Headers, URL, Buffer, process: { env: { KAYAK_SANDBOX_API_KEY: "synthetic-cursor-key" } },
    require: (name: string) => {
      if (!(name in stubs)) throw new Error("Unexpected import: " + name);
      return stubs[name];
    } });
  assert.ok(exported.POST);
  const post = (body: unknown, actor = "account-a", sessionChange = "same", upgraded = true) => exported.POST!(new Request("https://fixture.example/api/mobile/v1/hotels/progressive", {
    method: "POST", headers: { "x-mobile-platform": "android", "x-fixture-actor": actor, "x-fixture-session": sessionChange,
      ...(upgraded ? { [resultHandoffProtocolHeader]: resultHandoffProtocol } : {}) }, body: JSON.stringify(body),
  }));
  const search = { destination: "Paris", checkIn: "2099-01-01", checkOut: "2099-01-02", guests: 1, rooms: 1 };
  const first = await post({ search });
  assert.equal(first.status, 200);
  const page = await first.json() as { nextCursor: string; requestId: string; correlationProof: string;
    resultHandoffAuthorization: string; resultHandoffAuthorizationExpiresAt: number };
  assert.ok(page.nextCursor);
  assert.ok(page.correlationProof);
  assert.match(page.resultHandoffAuthorization, /^v2\./);
  assert.equal(page.resultHandoffAuthorizationExpiresAt, now() + 30 * 60_000);
  assert.equal(first.headers.get("cache-control"), "private, no-store");
  await tasks.shift()!();
  assert.equal(providerCalls, 1);
  assert.equal(histories.length, 1);
  assert.equal(histories[0].requestId, page.requestId);
  assert.ok(histories[0].query.operationalHotelSnapshotId);
  assert.equal(histories[0].query.handoffBindingId, page.correlationProof);
  assert.deepEqual(readHotelResultAccounting(histories[0].query, 1), { version: 1, offerCount: 1, propertyCount: 1 });
  assert.equal((await post({ cursor: page.nextCursor }, "account-b")).status, 400);
  assert.equal((await post({ cursor: page.nextCursor }, "account-a", "changed")).status, 400);
  assert.equal(providerCalls, 1, "a replay must not change cached inventory");
  assert.equal(tasks.length, 0, "a replay must not write search history");
  const firstPrivateCutoff = [...rows.values()][0].expiresAt.getTime();
  advance(45_000);
  const final = await post({ cursor: page.nextCursor });
  assert.equal(final.status, 200);
  const lastPage = await final.json();
  assert.equal(lastPage.nextCursor, null);
  assert.equal(lastPage.correlationProof, page.correlationProof);
  assert.notEqual(lastPage.resultHandoffAuthorization, page.resultHandoffAuthorization);
  assert.equal(lastPage.resultHandoffAuthorizationExpiresAt, page.resultHandoffAuthorizationExpiresAt + 45_000);
  assert.equal([...rows.values()][0].expiresAt.getTime(), firstPrivateCutoff, "a continuation cannot extend v1 retention");
  const binding = (await store.resolveProgressive(String(histories[0].query.operationalHotelSnapshotId), session, "account-a"))?.handoffSearchBinding;
  assert.ok(binding);
  const reread = (proof: string) => verifyResultHandoffAuthorization({
    request: new Request("https://fixture.example/api/redirect", { headers: {
      "x-mobile-platform": "android", [resultHandoffProtocolHeader]: resultHandoffProtocol,
    } }),
    binding, scope: "search", proof, resultExpiresAt: lastPage.resultHandoffAuthorizationExpiresAt,
    userId: "account-a", session: null, references: [page.requestId], now: page.resultHandoffAuthorizationExpiresAt,
  });
  assert.deepEqual(reread(page.resultHandoffAuthorization), { reason: "expired_result_reference" });
  assert.deepEqual(reread(lastPage.resultHandoffAuthorization), {
    verified: { requestId: page.requestId, bindingId: binding.bindingId, owner: "registered" },
    authorizationExpiresAt: lastPage.resultHandoffAuthorizationExpiresAt,
  });
  await tasks.shift()!();
  assert.equal(histories.length, 2);
  assert.equal(histories[1].requestId, page.requestId);
  assert.equal(histories[1].query.operationalHotelSnapshotId, histories[0].query.operationalHotelSnapshotId);
  assert.equal(histories[1].query.handoffBindingId, histories[0].query.handoffBindingId);
  assert.deepEqual(readHotelResultAccounting(histories[1].query, 2), { version: 1, offerCount: 2, propertyCount: 1 });
  const guest = await post({ search }, "", "same", false);
  assert.equal(guest.status, 200);
  const legacyGuest = await guest.json();
  assert.ok(legacyGuest.correlationProof);
  assert.equal(legacyGuest.resultHandoffAuthorization, undefined);
  await tasks.shift()!();
  assert.deepEqual(histories.at(-1)?.query.guestAccess, { version: 1, platform: "android", deviceLabel: "Android device", browser: null, os: "Android" });
  assert.ok(histories.slice(0, 2).every(history => !Object.hasOwn(history.query, "guestAccess")), "registered history does not acquire anonymous device metadata");
});
