import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import type { Prisma } from "@/generated/prisma/client";
import {
  operationalSessionHeaderName,
  operationalSessionTtlSeconds,
  prepareOperationalSearchSession,
  readOperationalSearchSession,
} from "@/lib/operationalSearchSession";
import type { NormalizedFlightResult } from "@/lib/types";
import { resultHandoffProtocol, resultHandoffProtocolHeader } from "@/lib/resultHandoffAuthorizationWire";
import { createHandoffSearchBinding, handoffSearchHistoryMetadata, handoffSearchProof } from "@/services/handoffSearchBinding";
import { prepareProviderHandoffEvidence, recordProviderHandoffActivity } from "@/services/providerHandoffActivity";
import { createProviderHandoffStore, handoffTrackingId, type AttributedHandoff, type HandoffReceipt } from "@/services/providerHandoffStore";
import { issueResultHandoffAuthorization } from "@/services/resultHandoffAuthorization";
import { revalidateFlightRedirectHandoff } from "@/services/travel/flightRedirectHandoff";

const searchAt = Date.parse("2026-12-01T12:45:19.739Z");
const sessionExpiresAt = searchAt + 12_295;
const handoffAt = sessionExpiresAt + 4_696;
const acceptedAt = handoffAt + 5;
const cacheExpiresAt = handoffAt + 60_000;
const account = "test-registered-account";
const searchHistoryId = "test-original-flight-search";
const selectedResult = "kayak-sandbox:scoped-snapshot:selected-flight";
const destinationUrl = "https://affiliates.kayak.com/sandbox-clickout";
const headers = {
  "x-mobile-platform": "ios",
  "x-kt-search-protocol": "v2",
  authorization: "Bearer synthetic-test-session",
  "content-type": "application/json",
};

function loadRoute(
  offer: NormalizedFlightResult,
  binding: NonNullable<ReturnType<typeof createHandoffSearchBinding>>,
  record: typeof recordProviderHandoffActivity,
  fixture: { requestedAt?: number; acceptedAt?: number; expiresAt?: number; authorizationScope?: string; guest?: boolean } = {},
) {
  const source = readFileSync(new URL("./route.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const deferred: Array<() => Promise<unknown>> = [];
  const entry = fixture.requestedAt ?? handoffAt;
  let clock = entry;
  const dependencies: Record<string, unknown> = {
    "next/server": { after: (callback: () => Promise<unknown>) => deferred.push(callback), NextResponse: { json: Response.json } },
    "@/lib/productionSandboxPolicy": { productionSandboxHost: () => false },
    "@/lib/searchCache": {
      getFlightHandoffFromCache: async (id: string) => id === offer.id ? {
        flight: offer, binding, expiresAt: fixture.expiresAt ?? cacheExpiresAt,
        generation: { id: "flight-generation" }, authorizationScope: fixture.authorizationScope,
      } : null,
      getHotelHandoffFromCache: () => null,
    },
    "@/lib/hotels/hotelResultAvailability": {},
    "@/lib/stagingSafety": { isStagingEnvironment: () => true },
    "@/services/travel/hotelInventorySource": {},
    "@/services/travel/kayakSandboxPublic": {},
    "@/services/travel/providerResultCache": {},
    "@/services/travel/hotelOperationalBinding": {},
    "@/services/travel/flightRedirectHandoff": {
      revalidateFlightRedirectHandoff: ({ cachedOffer }: { cachedOffer: NormalizedFlightResult }) => {
        clock = fixture.acceptedAt ?? acceptedAt;
        return revalidateFlightRedirectHandoff({ cachedOffer, now: entry });
      },
    },
    "@/services/providerHandoffActivity": {
      prepareProviderHandoffEvidence: (...args: Parameters<typeof prepareProviderHandoffEvidence>) =>
        prepareProviderHandoffEvidence(args[0], args[1], args[2], async () => ({ userId: fixture.guest ? null : account, visitorId: null, applicationSource: "IOS" })),
      recordProviderHandoffActivity: record,
    },
    "@/services/providerHandoffStore": { handoffTrackingId },
  };
  const exported = {} as { POST(request: Request): Promise<Response> };
  runInNewContext(compiled, {
    exports: exported,
    require: (name: string) => {
      assert.ok(name in dependencies, `unexpected dependency ${name}`);
      return dependencies[name];
    },
    URL,
    Date: class extends Date { static now() { return clock; } },
  });
  return { post: exported.POST, deferred };
}

for (const installedBuild of [true, false]) {
  test(`registered iOS ${installedBuild ? "installed" : "updated"} client links a valid flight 4.696 seconds after the operational session expired with Analytics disabled`, async t => {
    let clock = handoffAt;
    t.mock.method(Date, "now", () => clock);
    const originalSecret = process.env.AUTH_SECRET;
    const originalMode = process.env.TRAVEL_PROVIDER_MODE;
    process.env.AUTH_SECRET = "synthetic-test-secret-for-search-correlation-only";
    process.env.TRAVEL_PROVIDER_MODE = "staging";
    t.after(() => {
      if (originalSecret === undefined) delete process.env.AUTH_SECRET;
      else process.env.AUTH_SECRET = originalSecret;
      if (originalMode === undefined) delete process.env.TRAVEL_PROVIDER_MODE;
      else process.env.TRAVEL_PROVIDER_MODE = originalMode;
    });

    const searchUrl = "https://staging.kurioticket.com/api/flights/search";
    const initialSession = prepareOperationalSearchSession(new Request(searchUrl, { headers }),
      sessionExpiresAt - operationalSessionTtlSeconds * 1000);
    assert.ok(initialSession);
    const searchRequest = new Request(searchUrl, {
      headers: { ...headers, [operationalSessionHeaderName]: initialSession.credential },
    });
    const sessionAtSearch = prepareOperationalSearchSession(searchRequest, searchAt);
    assert.equal(sessionAtSearch?.reference.expiresAt.getTime(), sessionExpiresAt);
    const requestId = randomUUID();
    const binding = createHandoffSearchBinding({
      requestId, originProduct: "flight", identity: { userId: account }, session: sessionAtSearch, request: searchRequest, now: searchAt,
    });
    assert.ok(binding);
    const bookingEndpoint = "https://staging.kurioticket.com/api/redirect";
    assert.equal(readOperationalSearchSession(new Request(bookingEndpoint, {
      headers: { ...headers, [operationalSessionHeaderName]: initialSession.credential },
    }), handoffAt), null, "the expired credential cannot authenticate continuity");

    const deferredReceipt: HandoffReceipt[] = [];
    const redirects: Array<{ id: string } & Prisma.RedirectLogUncheckedCreateInput> = [];
    const optionalEvents: unknown[] = [];
    let historyAvailable = installedBuild;
    const search = { id: searchHistoryId, userId: account, visitorId: null, type: "FLIGHT", resultCount: 582,
      query: { environment: "staging", ...handoffSearchHistoryMetadata(binding) } };
    const tx = {
      $executeRaw: async () => 1,
      searchHistory: {
        findUnique: async ({ where }: { where: { requestId: string } }) =>
          historyAvailable && where.requestId === requestId ? search : null,
      },
      redirectLog: {
        findUnique: async ({ where }: { where: { id?: string; handoffKey?: string } }) =>
          redirects.find(redirect => where.id ? redirect.id === where.id : redirect.handoffKey === where.handoffKey) ?? null,
        create: async ({ data }: { data: Prisma.RedirectLogUncheckedCreateInput }) => {
          const row = { ...data, id: randomUUID() };
          redirects.push(row);
          return { id: row.id };
        },
      },
    };
    type FakeDatabase = NonNullable<ReturnType<Parameters<typeof createProviderHandoffStore>[0]>>;
    const fakeDatabase = { $transaction: (callback: (database: typeof tx) => unknown) => callback(tx) } as unknown as FakeDatabase;
    const store = createProviderHandoffStore(() => fakeDatabase, async () => { historyAvailable = true; });
    const offer = {
      id: selectedResult, provider: "KAYAK sandbox", providerExpiresAt: handoffAt + 600_000,
      partnerRedirectUrl: destinationUrl, bookingUrl: "", originAirport: "LOS", destinationAirport: "LHR",
      price: 308, currency: "USD",
    } as NormalizedFlightResult;
    const route = loadRoute(offer, binding, (request, input, _default, evidence) =>
      recordProviderHandoffActivity(request, input, {
        identity: async () => ({ userId: account, visitorId: null, applicationSource: "IOS" }),
        redirect: async data => {
          const receipt = await store.recordRedirect(data);
          assert.ok(receipt);
          deferredReceipt.push(receipt);
          return receipt;
        },
        event: async input => { optionalEvents.push(input); },
        journey: async input => { optionalEvents.push(input); return null; },
      }, evidence));
    const { correlationProof } = handoffSearchProof(binding);
    assert.ok(correlationProof);
    const body = { id: selectedResult, type: "flight", handoffId: randomUUID(),
      ...(installedBuild ? {} : { correlationProof, operationalRequestId: requestId }) };
    const response = await route.post(new Request(bookingEndpoint, { method: "POST", headers, body: JSON.stringify(body) }));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { url: destinationUrl });
    assert.equal(redirects.length, 0, "provider navigation does not wait for operational storage");
    assert.equal(route.deferred.length, 1);
    clock = cacheExpiresAt + 1000;
    await route.deferred[0]();
    assert.equal(redirects.length, 1);
    assert.equal(redirects[0].price, 308);
    assert.equal(redirects[0].userId, account);
    assert.equal(redirects[0].visitorId, null);
    const metadata = redirects[0].metadata as Record<string, unknown>;
    assert.equal(metadata.operationalRequestId, requestId);
    assert.equal(metadata.requestId, undefined);
    assert.equal(metadata.operationalSessionId, undefined);
    assert.deepEqual(metadata.verifiedSearchResult, {
      version: 1, bindingId: binding.bindingId, owner: "registered", acceptedAtMs: handoffAt,
    });
    assert.deepEqual(metadata.acceptedSearchResult, {
      version: 2, requestId, bindingId: binding.bindingId, product: "flight", environment: "staging", transport: "ios",
      selection: { resultId: selectedResult, expiresAt: cacheExpiresAt, generation: { id: "flight-generation" } },
      owner: "registered", requestedAtMs: handoffAt, acceptedAtMs: acceptedAt,
    });
    assert.equal(metadata.correlationReason, installedBuild ? undefined : "search_persistence_pending");
    assert.doesNotMatch(JSON.stringify(redirects[0]), new RegExp(correlationProof));
    assert.equal(deferredReceipt[0]?.correlation, "linked");
    assert.equal(deferredReceipt[0]?.searchHistoryId, searchHistoryId);
    assert.equal(search.resultCount, 582);
    assert.deepEqual(optionalEvents, []);
  });
}

test("a negotiated guest Flight handoff uses a refreshed generation after v1 expiry and records after cache expiry", async t => {
  const previous = {
    AUTH_SECRET: process.env.AUTH_SECRET,
    TRAVEL_PROVIDER_MODE: process.env.TRAVEL_PROVIDER_MODE,
    TRAVEL_RESULT_HANDOFF_AUTHORIZATION_MODE: process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_MODE,
    TRAVEL_RESULT_HANDOFF_AUTHORIZATION_SECRET: process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_SECRET,
  };
  t.after(() => {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  process.env.AUTH_SECRET = "synthetic-test-secret-for-search-correlation-only";
  process.env.TRAVEL_PROVIDER_MODE = "staging";
  process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_MODE = "issue";
  process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_SECRET = "synthetic-result-redirect-fixture-key";

  const guestHeaders = new Headers(headers);
  guestHeaders.delete("authorization");
  guestHeaders.set(resultHandoffProtocolHeader, resultHandoffProtocol);
  const searchRequest = new Request("https://staging.kurioticket.com/api/flights/search", { headers: guestHeaders });
  const session = prepareOperationalSearchSession(searchRequest, searchAt);
  assert.ok(session);
  const requestId = randomUUID();
  const binding = createHandoffSearchBinding({ requestId, originProduct: "flight", identity: { userId: null },
    session, request: searchRequest, now: searchAt });
  assert.ok(binding);
  const requested = binding.expiresAt + 5_000;
  const accepted = requested + 10;
  const expiresAt = requested + 30_000;
  const scope = "flight-refresh:flight-generation";
  let now = binding.expiresAt - 15_000;
  t.mock.method(Date, "now", () => now);
  // This route fixture represents a descendant already published by an authorized refresh.
  const { resultHandoffAuthorization } = issueResultHandoffAuthorization(binding, scope, expiresAt, searchRequest);
  assert.ok(resultHandoffAuthorization);
  delete process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_MODE;
  now = requested;
  const offer = {
    id: selectedResult, provider: "KAYAK sandbox", providerExpiresAt: expiresAt,
    partnerRedirectUrl: destinationUrl, bookingUrl: "", originAirport: "LOS", destinationAirport: "LHR",
    price: 308, currency: "USD",
  } as NormalizedFlightResult;
  const writes: AttributedHandoff[] = [];
  const route = loadRoute(offer, binding, (request, input, _default, evidence) =>
    recordProviderHandoffActivity(request, input, {
      identity: async () => ({ userId: null, visitorId: null, applicationSource: "IOS" }),
      redirect: async data => { writes.push(data); return null; },
      event: async () => assert.fail("Essential verification cannot produce optional Analytics"),
    }, evidence), { requestedAt: requested, acceptedAt: accepted, expiresAt, authorizationScope: scope, guest: true });
  const response = await route.post(new Request("https://staging.kurioticket.com/api/redirect", {
    method: "POST", headers: guestHeaders, body: JSON.stringify({ id: selectedResult, type: "flight",
      operationalRequestId: requestId, handoffId: randomUUID(), resultHandoffAuthorization }),
  }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { url: destinationUrl });
  assert.equal(writes.length, 0);
  now = expiresAt + 100;
  await route.deferred[0]();
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].verifiedSearch, { requestId, bindingId: binding.bindingId, owner: "guest" });
  assert.equal(writes[0].acceptedSearchResult?.requestedAtMs, requested);
  assert.equal(writes[0].acceptedSearchResult?.acceptedAtMs, accepted);
  assert.equal(writes[0].acceptedSearchResult?.selection.expiresAt, expiresAt);
  assert.equal(JSON.stringify(writes).includes(resultHandoffAuthorization), false);
});
