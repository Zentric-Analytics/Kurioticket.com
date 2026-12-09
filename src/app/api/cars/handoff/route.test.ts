import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { readBoundedJsonBody } from "@/lib/bounded-json-body";
import { operationalSearchTransport, operationalSessionHeaderName, operationalSessionTtlSeconds, prepareOperationalSearchSession, readOperationalSearchSession } from "@/lib/operationalSearchSession";
import { isSameOriginRequest } from "@/lib/visitor-identity";
import { createHandoffSearchBinding, handoffSearchProof, readStoredHandoffSearchBinding } from "@/services/handoffSearchBinding";
import { recordProviderHandoffActivity } from "@/services/providerHandoffActivity";
import { handoffTrackingId, type AttributedHandoff } from "@/services/providerHandoffStore";
import { sandboxBookingUrl } from "@/services/travel/kayakSandboxPublic";
import { nativePackageProtocol, nativePackageProtocolHeader, resultHandoffProtocol, resultHandoffProtocolHeader } from "@/lib/resultHandoffAuthorizationWire";
import * as nativePackageStaging from "@/lib/deals/nativePackageStagingHandoff";
import { makeLegacyResultHandoffAuthorizationFixture, makeResultHandoffAuthorizationFixture } from "@/test-support/resultHandoffAuthorizationFixture";

const route = readFileSync(new URL("./route.ts", import.meta.url), "utf8");

test("Car handoff checks browser origin or native request transport before cache and writes", () => {
  const browserGuard = route.indexOf('origin && isSameOriginRequest(request)');
  const fetchSiteGuard = route.indexOf('request.headers.get("sec-fetch-site") === "same-origin"');
  const nativeGuard = route.indexOf('const transport = operationalSearchTransport(request)');
  const cacheRead = route.indexOf('await getProviderResultWithContext<NormalizedCarResult>("car", body.resultId)');
  const persist = route.indexOf("await recordProviderHandoffActivity(request,");
  assert.ok(nativeGuard > 0 && browserGuard > nativeGuard && fetchSiteGuard > browserGuard);
  assert.ok(cacheRead > fetchSiteGuard && persist > cacheRead);
  assert.match(route, /!request.headers.has\("authorization"\) && !request.headers.has\("x-mobile-platform"\)/);
  assert.match(route, /if \(!browser && !native\) \{/);
});

test("Car handoff rate limits and bounds requests before provider lookup", () => {
  assert.match(route, /checkRateLimit\(\x60car-handoff:ip:/);
  assert.match(route, /checkRateLimit\("car-handoff:global"/);
  assert.match(route, /status: 429/);
  assert.match(route, /readBoundedJsonBody\(request, 2048\)/);
  assert.match(route, /handoffTrackingId\(body\.handoffId\)/);
  assert.ok(route.indexOf('readBoundedJsonBody(request, 2048)') < route.indexOf('await getProviderResultWithContext<NormalizedCarResult>("car", body.resultId)'));
});

test("Car handoff correlation uses validated UUID and server-owned offer", () => {
  assert.match(route, /handoffTrackingId\(body\.requestId\)/);
  assert.match(route, /const operationalRequestId = native \? handoffTrackingId\(body\.operationalRequestId\)/);
  assert.match(route, /handoffTrackingId\(body\.requestId\) === operationalRequestId/);
  assert.match(route, /car\.offers\.find\(item => item\.id === body\.offerId\)/);
  assert.match(route, /recordProviderHandoffActivity\(request,/);
});

test("native cars require the exact server-cached result, native session and search request", () => {
  const search = readFileSync(new URL("../search/route.ts", import.meta.url), "utf8");
  assert.match(search, /reference\?\.nativePlatform[\s\S]*?nativeHandoffSearch: \{ requestId, sessionId: reference\.id, environment: reference\.environment \}/);
  assert.match(route, /await getProviderResultWithContext<NormalizedCarResult>\("car", body\.resultId\)/);
  assert.match(route, /provenance\.requestId !== operationalRequestId \|\| provenance\.sessionId !== nativeSession\?\.id[\s\S]*?provenance\.environment !== nativeSession\?\.environment/);
  assert.match(route, /car\.id !== body\.resultId/);
});

const firstResultId = "kayak-sandbox:00000000-0000-4000-8000-000000000001:car";
const secondResultId = "kayak-sandbox:00000000-0000-4000-8000-000000000002:car";
const offerId = "exact-provider-offer";
const alternativeOfferId = "alternate-provider-offer";
const requestId = "00000000-0000-4000-8000-000000000011";
const secondRequestId = "00000000-0000-4000-8000-000000000012";
const handoffId = "00000000-0000-4000-8000-000000000021";

function endpointFixture({ now = Date.now, afterCacheRead, beforeWrite, durable }: {
  now?: () => number; afterCacheRead?: () => void; beforeWrite?: () => void; durable?: "linked" | "pending" | "rejected" | "failed";
} = {}) {
  const cached = new Map<string, { result: unknown; searchContext: unknown; expiresAt: Date }>();
  const memoryOnly = new Set<string>();
  const recorded: AttributedHandoff[] = [];
  let analytics = 0;
  const json = ts.transpileModule(route, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports: { POST?: (request: Request) => Promise<Response> } = {};
  const record = (...args: Parameters<typeof recordProviderHandoffActivity>) => recordProviderHandoffActivity(args[0], args[1], {
    identity: async request => ({
      userId: request.headers.get("authorization")?.replace("Bearer ", "") ?? null,
      visitorId: null,
      applicationSource: "UNKNOWN",
    }),
    redirect: async input => {
      beforeWrite?.(); recorded.push(input);
      if (durable === "failed") return null;
      return durable ? { id: "saved-handoff", correlation: durable, created: true, visitorId: null, userId: input.userId } : "saved-handoff";
    },
    event: async () => { analytics++; },
  }, args[3]);
  const live = (id: string) => {
    const row = cached.get(id);
    return row && row.expiresAt.getTime() > now() ? row : null;
  };
  const get = async (_product: string, id: string) => {
    const row = memoryOnly.has(id) ? null : live(id);
    afterCacheRead?.();
    return row;
  };
  const modules: Record<string, unknown> = {
    "next/server": { NextResponse: Response },
    "@/lib/productionSandboxPolicy": { productionSandboxHost: () => false },
    "@/lib/deals/nativePackageStagingHandoff": nativePackageStaging,
    "@/lib/bounded-json-body": { readBoundedJsonBody },
    "@/lib/rate-limit": { getClientIp: () => "192.0.2.20", checkRateLimit: () => ({ allowed: true }) },
    "@/lib/visitor-identity": { isSameOriginRequest },
    "@/lib/operationalSearchSession": { operationalSearchTransport, readOperationalSearchSession },
    "@/services/travel/providerResultCache": {
      getProviderResultWithContext: get,
      getProviderResult: async (_product: string, id: string) => live(id)?.result ?? null,
    },
    "@/services/travel/kayakSandboxPublic": { sandboxBookingUrl },
    "@/services/providerHandoffStore": { handoffTrackingId },
    "@/services/providerHandoffActivity": { recordProviderHandoffActivity: record },
    "@/services/handoffSearchBinding": { readStoredHandoffSearchBinding },
  };
  runInNewContext(json, { exports, URL, Date: { now }, require: (name: string) => {
    assert.ok(name in modules, name);
    return modules[name];
  } });
  function publish(resultId: string, searchContext: unknown, inMemoryOnly = false, expiresAt = new Date(now() + 60_000)) {
    if (inMemoryOnly) memoryOnly.add(resultId);
    cached.set(resultId, { searchContext, expiresAt, result: {
      id: resultId, pickupLocation: "Example airport", inventorySource: "kayak-sandbox", offers: [{
        id: offerId, bookingUrl: "https://affiliates.kayak.com/sandbox-clickout",
        totalPrice: 80, currency: "USD", bookingProviderName: "Example supplier",
      }, {
        id: alternativeOfferId, bookingUrl: "https://affiliates.kayak.com/sandbox-clickout",
        totalPrice: 90, currency: "USD", bookingProviderName: "Example supplier",
      }],
    } });
  }
  return { publish, recorded, analytics: () => analytics, post: exports.POST! };
}

function nativeSearch(platform: "ios" | "android", owner: string | null = null, issuedAt = Date.now()) {
  const request = new Request("https://staging.kurioticket.com/api/cars/search", { method: "POST", headers: {
    "x-mobile-platform": platform, "x-kt-search-protocol": "v2", [resultHandoffProtocolHeader]: resultHandoffProtocol,
    ...(owner ? { authorization: `Bearer ${owner}` } : {}),
  } });
  const session = prepareOperationalSearchSession(request, issuedAt);
  assert.ok(session);
  return { request, session };
}

function click(platform: "ios" | "android", options: {
  owner?: string; credential?: string; resultId?: string; reference?: string; proof?: string; selectedOffer?: string;
  authorization?: string; packageStaging?: boolean; optedIn?: boolean;
} = {}) {
  return new Request("https://staging.kurioticket.com/api/cars/handoff", { method: "POST", headers: {
    "content-type": "application/json", "x-mobile-platform": platform,
    ...(options.owner ? { authorization: `Bearer ${options.owner}` } : {}),
    ...(options.credential ? { [operationalSessionHeaderName]: options.credential } : {}),
    ...(options.authorization !== undefined ? { [resultHandoffProtocolHeader]: resultHandoffProtocol } : {}),
    ...(options.optedIn ? { [nativePackageProtocolHeader]: nativePackageProtocol } : {}),
  }, body: JSON.stringify({
    resultId: options.resultId ?? firstResultId, offerId: options.selectedOffer ?? offerId, handoffId,
    operationalRequestId: options.reference, correlationProof: options.proof,
    resultHandoffAuthorization: options.authorization,
    ...(options.packageStaging ? { nativePackageStaging: true } : {}),
  }) });
}

test("native Package Car returns the sandbox URL only for the opted-in exact rate with durable ownership", async t => {
  stagingFixture(t);
  for (const platform of ["ios", "android"] as const) {
    const { request, session } = nativeSearch(platform);
    const binding = createHandoffSearchBinding({ requestId, originProduct: "car", identity: { userId: null }, session, request,
      packageComponent: { parentRequestId: secondRequestId, stage: "car" } });
    assert.ok(binding);
    const context = { handoffSearchBinding: binding };
    const clickOptions = { credential: session.credential, reference: requestId, proof: handoffSearchProof(binding).correlationProof,
      packageStaging: true, optedIn: true };
    for (const durable of ["linked", "pending", "rejected", "failed"] as const) {
      const { publish, post, recorded } = endpointFixture({ durable });
      publish(firstResultId, context);
      publish(secondResultId, context, true);
      assert.equal((await post(click(platform, { ...clickOptions, optedIn: false }))).status, 403);
      assert.equal((await post(click(platform, { ...clickOptions, resultId: secondResultId }))).status, 403);
      assert.equal((await post(click(platform, { ...clickOptions, selectedOffer: alternativeOfferId }))).status, 409);
      assert.equal((await post(click(platform, { ...clickOptions, reference: secondRequestId }))).status, 409);
      assert.equal(recorded.length, 0);
      const response = await post(click(platform, clickOptions));
      const accepted = durable === "linked" || durable === "pending";
      assert.equal(response.status, accepted ? 200 : 409);
      assert.equal((await response.json()).url, accepted ? "https://affiliates.kayak.com/sandbox-clickout" : undefined);
      assert.equal(recorded[0]?.verifiedSearch?.requestId, requestId);
    }
  }
});

const settings = {
  TRAVEL_PROVIDER_MODE: "staging",
  NEXT_PUBLIC_APP_URL: "https://staging.kurioticket.com",
  NEXTAUTH_URL: "https://staging.kurioticket.com",
  AUTH_SECRET: "synthetic-car-handoff-signing-key-for-fixtures",
};
function stagingFixture(t: TestContext, fixtureSettings: Record<string, string> = settings) {
  const before = Object.fromEntries(Object.keys(fixtureSettings).map(key => [key, process.env[key]]));
  Object.assign(process.env, fixtureSettings);
  t.after(() => {
    for (const [key, previous] of Object.entries(before)) {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    }
  });
}

test("native Car handoff links the selected cached search after operational session expiry", async t => {
  stagingFixture(t);
  for (const platform of ["ios", "android"] as const) {
    const { publish, post, recorded, analytics } = endpointFixture();
    const { request, session } = nativeSearch(platform, "original-account", Date.now() - (operationalSessionTtlSeconds + 5) * 1000);
    const binding = createHandoffSearchBinding({ requestId, originProduct: "car", identity: { userId: "original-account" }, session, request,
      now: session.reference.expiresAt.getTime() - 5_000 });
    assert.ok(binding);
    publish(firstResultId, { handoffSearchBinding: binding });
    const original = click(platform, { owner: "original-account", credential: session.credential });
    assert.equal(readOperationalSearchSession(original), null);
    const response = await post(original);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { accepted: true });
    assert.deepEqual(recorded[0].verifiedSearch, { requestId, bindingId: binding.bindingId, owner: "registered" });
    assert.equal(recorded[0].operationalSessionId, undefined);
    assert.equal(recorded[0].requestId, undefined);
    assert.equal(recorded[0].destinationUrl, "https://affiliates.kayak.com/sandbox-clickout");
    assert.equal((await post(click(platform, { owner: "other-account", credential: session.credential }))).status, 409);
    assert.equal(recorded.length, 1);
    assert.equal(analytics(), 0);
  }
});

test("Car handoff proof cannot be reused for an unrelated result or a different selected rate", async t => {
  stagingFixture(t);
  const { publish, post, recorded, analytics } = endpointFixture();
  const { request, session } = nativeSearch("android");
  const first = createHandoffSearchBinding({ requestId, originProduct: "car", identity: { userId: null }, session, request });
  const second = createHandoffSearchBinding({ requestId: secondRequestId, originProduct: "car", identity: { userId: null }, session, request });
  assert.ok(first && second);
  publish(firstResultId, { handoffSearchBinding: first });
  publish(secondResultId, { handoffSearchBinding: second });
  const { correlationProof: proof } = handoffSearchProof(first);
  assert.ok(proof);
  assert.equal((await post(click("android", { proof, resultId: secondResultId }))).status, 409);
  assert.equal((await post(click("android", { proof, selectedOffer: "other-rate" }))).status, 409);
  assert.equal((await post(click("android", { proof, reference: secondRequestId }))).status, 409);
  assert.equal(recorded.length, 0);
  assert.equal((await post(click("android", { proof, reference: requestId }))).status, 200);
  assert.deepEqual(recorded[0].verifiedSearch, { requestId, bindingId: first.bindingId, owner: "guest" });
  assert.equal(analytics(), 0);
});

test("installed native Car clients can still use only their exact live legacy search binding", async t => {
  stagingFixture(t);
  const { publish, post, recorded } = endpointFixture();
  const { session } = nativeSearch("android");
  publish(firstResultId, { nativeHandoffSearch: { requestId, sessionId: session.reference.id, environment: "staging" } });
  publish(secondResultId, { nativeHandoffSearch: { requestId, sessionId: session.reference.id, environment: "production" } });
  assert.equal((await post(click("android", { reference: requestId }))).status, 403);
  assert.equal((await post(click("android", { credential: session.credential, reference: secondRequestId }))).status, 409);
  assert.equal((await post(click("android", { credential: session.credential, reference: requestId, resultId: secondResultId }))).status, 409);
  assert.equal((await post(click("ios", { credential: session.credential, reference: requestId }))).status, 403);
  assert.equal(recorded.length, 0);
  assert.equal((await post(click("android", { credential: session.credential, reference: requestId }))).status, 200);
  assert.equal(recorded[0].operationalRequestId, requestId);
  assert.equal(recorded[0].operationalSessionId, session.reference.id);
});

test("Car handoff captures the selected sibling rate and exact cache deadline before recording", async t => {
  stagingFixture(t);
  const enteredAt = Date.now();
  const expiresAt = enteredAt + 50;
  let serverTime = enteredAt;
  const { publish, post, recorded } = endpointFixture({
    now: () => serverTime,
    afterCacheRead: () => { serverTime = enteredAt + 10; },
    beforeWrite: () => { serverTime = expiresAt + 10; },
  });
  const { request, session } = nativeSearch("ios", null, enteredAt);
  const binding = createHandoffSearchBinding({ requestId, originProduct: "car", identity: { userId: null }, session, request, now: enteredAt });
  assert.ok(binding);
  const { correlationProof: proof } = handoffSearchProof(binding);
  assert.ok(proof);
  publish(firstResultId, { handoffSearchBinding: binding }, false, new Date(expiresAt));

  const response = await post(click("ios", { proof, reference: requestId, selectedOffer: alternativeOfferId }));
  assert.equal(response.status, 200);
  assert.equal(recorded[0].price, 90);
  assert.equal(recorded[0].verifiedSearch?.bindingId, binding.bindingId);
  assert.equal(serverTime, expiresAt + 10);
  assert.equal(recorded[0].requestedAt, enteredAt);
  assert.deepEqual(recorded[0].acceptedSearchResult, {
    version: 2, requestId, bindingId: binding.bindingId, product: "car", environment: "staging", transport: "ios",
    owner: "guest", requestedAtMs: enteredAt, acceptedAtMs: enteredAt + 10,
    selection: { resultId: firstResultId, rateId: alternativeOfferId, expiresAt,
      generation: { id: "00000000-0000-4000-8000-000000000001" } },
  });
});

test("a Car rate that expires before acceptance only retains legacy recording behavior", async t => {
  stagingFixture(t);
  const enteredAt = Date.now();
  const expiresAt = enteredAt + 5;
  let serverTime = enteredAt;
  const { publish, post, recorded } = endpointFixture({
    now: () => serverTime,
    afterCacheRead: () => { serverTime = expiresAt; },
  });
  const { request, session } = nativeSearch("android", "original-account", enteredAt);
  const binding = createHandoffSearchBinding({ requestId, originProduct: "car", identity: { userId: "original-account" }, session, request, now: enteredAt });
  assert.ok(binding);
  publish(firstResultId, { handoffSearchBinding: binding }, false, new Date(expiresAt));

  assert.equal((await post(click("android", { owner: "original-account", reference: requestId }))).status, 200);
  assert.equal(recorded[0].verifiedSearch?.bindingId, binding.bindingId);
  assert.equal(recorded[0].acceptedSearchResult, undefined);
});

test("result-bound Car authorization verifies exact live rates for activated iOS and existing Android grants", async t => {
  const legacyKey = "synthetic-previous-car-v2-signing-key-used-only-in-fixtures";
  stagingFixture(t, { ...settings, TRAVEL_RESULT_HANDOFF_AUTHORIZATION_SECRET: legacyKey });
  const authorizationFixture = makeResultHandoffAuthorizationFixture(() => true);
  for (const platform of ["ios", "android"] as const) {
    const enteredAt = Date.now();
    const expiresAt = enteredAt + 30_000;
    let serverTime = enteredAt;
    const { publish, post, recorded, analytics } = endpointFixture({
      now: () => serverTime, beforeWrite: () => { serverTime = expiresAt; },
    });
    const { request, session } = nativeSearch(platform, null, enteredAt - (operationalSessionTtlSeconds + 5) * 1000);
    const binding = createHandoffSearchBinding({ requestId, originProduct: "car", identity: { userId: null },
      session, request, now: enteredAt - 10_000 });
    const unrelated = createHandoffSearchBinding({ requestId: secondRequestId, originProduct: "car", identity: { userId: null },
      session, request, now: enteredAt - 10_000 });
    assert.ok(binding && unrelated);
    const { resultHandoffAuthorization: issued } = await authorizationFixture.issueResultHandoffAuthorization(binding, "search", expiresAt, request);
    if (platform === "android") assert.equal(issued, undefined);
    const authorization = platform === "ios" ? issued : makeLegacyResultHandoffAuthorizationFixture(binding, "search", expiresAt, legacyKey);
    assert.ok(authorization);
    const { correlationProof: legacy } = handoffSearchProof(binding);
    assert.ok(legacy);
    publish(firstResultId, { handoffSearchBinding: binding }, false, new Date(expiresAt));
    publish(secondResultId, { handoffSearchBinding: unrelated }, false, new Date(expiresAt));

    assert.equal((await post(click(platform, { authorization, resultId: secondResultId }))).status, 409);
    assert.equal((await post(click(platform, { authorization, selectedOffer: "not-a-cached-rate" }))).status, 409);
    assert.equal((await post(click(platform, { authorization: `${authorization}!`, proof: legacy }))).status, 409);
    assert.equal(recorded.length, 0);

    const requestWithProof = click(platform, { authorization, selectedOffer: alternativeOfferId, reference: requestId });
    assert.equal(readOperationalSearchSession(requestWithProof), null);
    assert.equal((await post(requestWithProof)).status, 200);
    assert.equal(recorded[0].operationalRequestId, requestId);
    assert.equal(recorded[0].acceptedSearchResult?.selection.rateId, alternativeOfferId);
    assert.equal(recorded[0].acceptedSearchResult?.selection.expiresAt, expiresAt);
    assert.equal(recorded[0].acceptedSearchResult?.bindingId, binding.bindingId);
    assert.deepEqual(recorded[0].acceptedSearchResult?.authorization, { scope: "search", expiresAtMs: expiresAt });
    assert.equal(recorded[0].acceptedSearchResult?.acceptedAtMs, enteredAt);
    assert.equal(analytics(), 0);

    assert.equal(serverTime, expiresAt);
    assert.equal((await post(click(platform, { authorization }))).status, 403);
    assert.equal(recorded.length, 1);
  }
});

test("browser Car clicks retain the existing live offer fallback without inventing a search binding", async t => {
  stagingFixture(t);
  const { publish, post, recorded, analytics } = endpointFixture();
  publish(firstResultId, null, true);
  const request = new Request("https://staging.kurioticket.com/api/cars/handoff", { method: "POST", headers: {
    origin: "https://staging.kurioticket.com", "sec-fetch-site": "same-origin", "content-type": "application/json",
  }, body: JSON.stringify({ resultId: firstResultId, offerId, handoffId, operationalRequestId: requestId }) });
  assert.equal((await post(request)).status, 204);
  assert.equal(recorded[0].resultId, firstResultId);
  assert.equal(recorded[0].verifiedSearch, undefined);
  assert.equal(recorded[0].operationalRequestId, undefined);
  assert.equal(recorded[0].acceptedSearchResult, undefined);
  assert.equal(analytics(), 0);
});
