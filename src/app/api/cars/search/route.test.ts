import { withOperationalGuestDevice } from "@/lib/operationalGuestDeviceObservation";
import { withSearchDiagnosticContext } from "@/lib/search/diagnosticContext";
import { diagnosticSearchResponse } from "@/lib/search/diagnosticResponse";
import { withProductionSandboxRequest, captureFinalSearchHistory } from "@/lib/productionSandboxPolicy";
import { applicationMetadata } from "@/lib/application-source";
import { carUnsupportedCategory, carUnsupportedSearchMessage } from "@/shared/cars/carSearchFeedback";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import test, { type TestContext } from "node:test";
import ts from "typescript";
import { attachOperationalSearchSession, operationalSessionMetadata, type PreparedOperationalSession } from "@/lib/operationalSearchSession";
import * as handoffSearchBinding from "@/services/handoffSearchBinding";
import { resultHandoffProtocol, resultHandoffProtocolHeader } from "@/lib/resultHandoffAuthorizationWire";
import { makeResultHandoffAuthorizationFixture } from "@/test-support/resultHandoffAuthorizationFixture";

const requestId = "78e1de9e-6dfe-494f-9fdb-83726d83bf64";
const query = {
  pickupLocation: "London Heathrow", dropoffLocation: "London Heathrow",
  pickupDate: "2099-05-01", pickupTime: "10:00",
  dropoffDate: "2099-05-02", dropoffTime: "10:00", driverAge: "30",
};

function fixture(t: TestContext, options: { rateAllowed?: boolean; status?: "available" | "unavailable"; consent?: boolean; registered?: true; failingLog?: boolean; failingProviderLog?: boolean; session?: boolean; applicationSource?: "WEB" | "IOS" | "ANDROID"; agent?: string; verifiedCrawler?: "GOOGLEBOT" | "BINGBOT"; unsupported?: "unsupported_search" | "unsupported_location"; updatedClient?: boolean; committedExpiry?: number; committedResultIds?: string[]; withAdditionalResult?: boolean; resultAuthorizationEnabled?: boolean } = {}) {
  const deferred: Array<() => Promise<unknown>> = [];
  const histories: Array<Record<string, unknown>> = [];
  const analytics: Array<Record<string, unknown>> = [];
  const providerLogs: Array<Record<string, unknown>> = [];
  const contractErrors: string[] = [];
  const check = (condition: boolean, message: string) => {
    if (!condition) contractErrors.push(message);
    assert.ok(condition, message);
  };
  // Production catches optional logging failures. Keep fixture-contract failures
  // visible outside those catches, including errors from deferred callbacks.
  t.after(() => assert.deepEqual(contractErrors, []));
  let identityCalls = 0;
  let searchCalls = 0;
  let rateCalls = 0;
  let reserveCalls = 0;
  let prepareCalls = 0;
  let attachCalls = 0;
  let providerLogCalls = 0;
  const request = new Request("https://staging.kurioticket.com/api/cars/search", {
    method: "POST", headers: { "content-type": "application/json", "x-search-request-id": requestId,
      ...(options.updatedClient ? { "x-mobile-platform": "ios", "x-kt-search-protocol": "v2",
        [resultHandoffProtocolHeader]: resultHandoffProtocol } : {}),
      ...(options.agent ? { "user-agent": options.agent } : {}), ...(options.verifiedCrawler ? { "user-agent": options.verifiedCrawler } : {}) },
    body: JSON.stringify(query),
  });
  const session: PreparedOperationalSession | null = options.session === false ? null : {
    reference: { id: "38d77b62-f43d-40d5-9597-a6ff76f02c28", expiresAt: new Date("2099-05-01"), environment: "staging" },
    credential: "fixture-session-credential", transport: "native", newCredential: true,
  };
  const provider = { provider: "fixture-provider", status: options.unsupported ? "skipped" : options.status === "unavailable" ? "failed" : "success", latencyMs: 12, ...(options.unsupported ? { errorReason: options.unsupported, error: "private provider diagnostic" } : {}) };
  const fakeSearch = {
    results: options.unsupported || options.status === "unavailable" ? [] : [
      { id: "car-offer" },
      ...(options.withAdditionalResult ? [{ id: "additional-car-offer" }] : []),
      ...(options.registered ? [{ id: "provider-only" }] : []),
    ],
    status: options.unsupported ? "unavailable" : options.status ?? "available", warnings: [], providerStatuses: [provider], unsupported: Boolean(options.unsupported),
    handoffAuthorizationExpiresAt: options.committedExpiry,
    handoffPublishedResultIds: options.committedExpiry === undefined ? undefined : new Set(options.committedResultIds ?? ["car-offer"]),
  };
  const dependencies: Record<string, unknown> = {
    "@/lib/search/diagnosticContext": { withSearchDiagnosticContext },
    "@/lib/search/diagnosticResponse": { diagnosticSearchResponse },
    "@/shared/cars/carSearchFeedback": { carUnsupportedCategory, carUnsupportedSearchMessage },
    "@/lib/productionSandboxPolicy": {withProductionSandboxRequest,captureFinalSearchHistory},
    "@/lib/searchNetworkObservation": { searchNetworkObservation: () => ({}) },
    "@/lib/operationalGuestDeviceObservation": { withOperationalGuestDevice },
    "@/lib/application-source": { applicationMetadata },
    "@/lib/botSecurity": { withBotSearch: async (_: Request, run: (value?: unknown) => unknown) =>
      run(options.verifiedCrawler ? { crawler: { name: options.verifiedCrawler, evidence: "VERIFIED_DNS" },
        requestId, reserve: async () => { reserveCalls++; return null; }, outcome: () => undefined } : undefined) },
    "@/lib/rate-limit": {
      getClientIp: (value: Request) => { check(value === request, "load control uses the actual request"); return "untrusted-test-hint"; },
      checkRateLimit: (key: string, limit: number, windowMs: number) => {
        rateCalls++;
        check(key === "car-search:untrusted-test-hint" && limit === 35 && windowMs === 60_000,
          "ordinary car policy matches flight/hotel policy in its own registered partition");
        return { allowed: options.rateAllowed !== false, resetAt: Date.now() + 15_000 };
      },
    },
    "@/lib/searchCrawlerGate": {
      searchCrawlerMetadata: (crawler: { name: string; evidence: string } | null) => crawler ? ({
        identifiedCrawler: crawler.name, crawlerEvidence: crawler.evidence,
        ...(crawler.evidence === "VERIFIED_DNS" ? { verifiedCrawler: crawler.name } : {}),
      }) : {},
    },
    "next/server": { after: (callback: () => Promise<unknown>) => { deferred.push(callback); } },
    "@/lib/operationalSearchSession": {
      operationalSessionMetadata,
      operationalSearchTransport: () => options.updatedClient ? "ios" : null,
      prepareOperationalSearchSession: (value: Request) => {
        check(value === request && ++prepareCalls === 1, "prepare exactly one session for the actual request");
        return session;
      },
      attachOperationalSearchSession: (response: Response, value: PreparedOperationalSession | null) => {
        check(value === (options.verifiedCrawler ? null : session) && ++attachCalls === 1, "attach the expected session exactly once");
        return attachOperationalSearchSession(response, value);
      },
    },
    "@/services/handoffSearchBinding": handoffSearchBinding,
    "@/services/resultHandoffAuthorization": makeResultHandoffAuthorizationFixture(() => options.resultAuthorizationEnabled === true),
    "@/lib/search-journey": { resolveSearchRequestId: (value: string | null) => {
      check(value === requestId, "use the incoming request ID");
      return requestId;
    } },
    "@/services/requestActivityIdentity": { resolveRequestActivityIdentity: async (value: Request) => {
      check(value === request && identityCalls === 0, "resolve identity once for the actual request");
      identityCalls++;
      return options.consent === false ? { userId: null, visitorId: null, applicationSource: options.applicationSource ?? "UNKNOWN" } : { userId: options.registered ? "account-a" : null, visitorId: "consented-visitor", applicationSource: "WEB" };
    } },
    "@/services/operationalActivityService": {
      logSearchHistory: async (value: Record<string, unknown>) => {
        if (options.failingLog) throw new Error("database unavailable");
        histories.push(value);
      },
      logProviderCall: async (value: Record<string, unknown>) => {
        check(++providerLogCalls === 1 && value.provider === provider.provider && value.service === "car-search", "log the actual provider exactly once");
        if (options.failingProviderLog) throw new Error("provider diagnostics unavailable");
        providerLogs.push(value);
      },
    },
    "@/services/analyticsService": { trackAnalyticsEvent: async (value: Record<string, unknown>) => { analytics.push(value); } },
    "@/lib/cars/carsSearchUtils": { validateCarsForm: () => ({}) },
    "@/services/travel/carAggregator": { searchCars: async (search: unknown, context: { requestId: string; kayak: { signal: AbortSignal; clientIp: unknown } }) => {
      check(++searchCalls === 1 && JSON.stringify(search) === JSON.stringify(query), "search exactly once with the submitted rental criteria");
      check(context.requestId === requestId && context.kayak.signal === request.signal && context.kayak.clientIp === null, "preserve request ID and provider request context");
      return fakeSearch;
    } },
    "@/lib/travel/searchContract": { classifyCars: (results: unknown, search: unknown, id: string, warnings: unknown) => {
      check(results === fakeSearch.results && warnings === fakeSearch.warnings && id === requestId && JSON.stringify(search) === JSON.stringify(query), "classify the actual provider result and request");
      return { results: options.registered ? [{ id: "car-offer" }, { id: "display-only", sandboxDisplayOnly: true }] : fakeSearch.results, requestId };
    } },
    "@/lib/feature-controls/service": { isFeatureEnabled: async (name: string) => {
      check(name === "CAR_SEARCH_ENABLED", "check the Cars feature flag");
      return true;
    } },
    "@/lib/kayak-client-ip": { getKayakClientIp: (value: Request) => {
      check(value === request, "derive provider IP from the actual request");
      return null;
    } },
    "@/lib/locations/searchTargetSchema": { searchLocationSchema: { safeParse: () => ({ success: false }) } },
  };
  const compiled = ts.transpileModule(readFileSync(new URL("./route.ts", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exported: { POST?: (request: Request) => Promise<Response> } = {};
  runInNewContext(compiled, {
    exports: exported,
    require: (name: string) => {
      check(Object.hasOwn(dependencies, name), "unexpected dependency: " + name);
      return dependencies[name];
    },
    Response, Request, URL, Date, crypto, performance,
  });
  return {
    histories, analytics, providerLogs, deferred, session, calls: () => identityCalls,
    admissionCalls: () => ({ rateCalls, reserveCalls, searchCalls, prepareCalls, identityCalls }),
    post: () => exported.POST!(request),
    flush: async () => {
      assert.equal(deferred.length, 2, "history/analytics and provider diagnostics remain separate post-response tasks");
      for (const callback of deferred) await callback();
      assert.equal(searchCalls, 1);
      assert.equal(prepareCalls, options.verifiedCrawler ? 0 : 1);
      assert.equal(attachCalls, 1);
      assert.equal(providerLogCalls, 1);
    },
  };
}

test("Car search issues result authorization only for enabled clients and committed exact inventory", async t => {
  const config = { TRAVEL_PROVIDER_MODE: "staging", AUTH_SECRET: "synthetic-car-signing-key-used-only-in-fixture" };
  const keys = Object.keys(config);
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  t.after(() => { for (const key of keys) if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key]; });
  Object.assign(process.env, config);
  const committedExpiry = Date.now() + 60_000;

  const disabled = await fixture(t, { updatedClient: true, committedExpiry, consent: false }).post();
  const disabledBody = await disabled.json();
  assert.equal(disabled.status, 200);
  assert.equal(disabledBody.resultHandoffAuthorization, undefined);
  assert.equal(typeof disabledBody.correlationProof, "string");

  const noCommit = await fixture(t, { updatedClient: true, consent: false, resultAuthorizationEnabled: true }).post();
  const noCommitBody = await noCommit.json();
  assert.equal(noCommit.status, 200);
  assert.equal(noCommitBody.resultHandoffAuthorization, undefined);
  assert.equal(typeof noCommitBody.correlationProof, "string");

  for (const committedResultIds of [[], ["car-offer"]]) {
    const partial = await fixture(t, { updatedClient: true, committedExpiry, committedResultIds, withAdditionalResult: true,
      consent: false, resultAuthorizationEnabled: true }).post();
    assert.equal(partial.status, 200);
    const partialBody = await partial.json();
    assert.deepEqual(partialBody.results, [{ id: "car-offer" }, { id: "additional-car-offer" }]);
    assert.equal(partialBody.resultHandoffAuthorization, undefined);
    assert.equal(partialBody.resultHandoffAuthorizationExpiresAt, undefined);
    assert.equal(typeof partialBody.correlationProof, "string");
  }

  const enabled = await fixture(t, { updatedClient: true, committedExpiry, consent: false, resultAuthorizationEnabled: true }).post();
  const enabledBody = await enabled.json();
  assert.equal(enabled.status, 200);
  assert.match(enabledBody.resultHandoffAuthorization, /^v2\./);
  assert.equal(enabledBody.resultHandoffAuthorizationExpiresAt, committedExpiry);
  assert.equal(typeof enabledBody.correlationProof, "string");
  assert.deepEqual(enabledBody.results, [{ id: "car-offer" }]);
  assert.equal(enabledBody.handoffAuthorizationExpiresAt, undefined);
  assert.equal(enabledBody.handoffPublishedResultIds, undefined);
});

test("ordinary car admission denial returns retry guidance before preparation or provider dispatch", async (t) => {
  const f = fixture(t, { rateAllowed: false });
  const response = await f.post();
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.ok(Number(response.headers.get("Retry-After")) >= 1 && Number(response.headers.get("Retry-After")) <= 15);
  assert.deepEqual(await response.json(), { error: "Too many searches. Please pause for a moment.", requestId });
  assert.deepEqual(f.admissionCalls(), { rateCalls: 1, reserveCalls: 0, searchCalls: 0, prepareCalls: 0, identityCalls: 0 });
  assert.deepEqual([f.deferred.length, f.histories.length, f.analytics.length, f.providerLogs.length], [0, 0, 0, 0]);
});

test("recognized car crawler preserves its separate reservation despite ordinary policy exhaustion", async (t) => {
  const f = fixture(t, { rateAllowed: false, verifiedCrawler: "BINGBOT" });
  assert.equal((await f.post()).status, 200);
  assert.deepEqual(f.admissionCalls(), { rateCalls: 0, reserveCalls: 1, searchCalls: 1, prepareCalls: 0, identityCalls: 0 });
  await f.flush();
});

test("car search records a consented history after returning provider results", async (t) => {
  const f = fixture(t);
  const response = await f.post();
  assert.equal(response.status, 200);
  assert.equal(f.calls(), 0);
  assert.equal(f.histories.length, 0);
  assert.equal(f.analytics.length, 0);
  assert.equal(f.providerLogs.length, 0);
  assert.equal(response.headers.get("X-Kt-Search-Session"), f.session!.credential);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  assert.match(response.headers.get("Vary") ?? "", /X-Kt-Search-Session/);
  assert.deepEqual(await response.json(), { results: [{ id: "car-offer" }], requestId });
  await f.flush();
  assert.equal(f.histories.length, 1);
  assert.equal(f.histories[0].type, "CAR");
  assert.equal(f.histories[0].visitorId, "consented-visitor");
  assert.equal(f.histories[0].savedResultPublication, undefined);
  assert.equal(f.histories[0].requestId, requestId);
  assert.equal(f.histories[0].resultCount, 1);
  assert.equal(f.histories[0].status, "SUCCESS");
  assert.equal((f.histories[0].query as Record<string, unknown>).operationalSessionId, f.session!.reference.id);
  assert.equal((f.histories[0].query as Record<string, unknown>).operationalSessionExpiresAtMs, f.session!.reference.expiresAt.getTime());
  assert.equal(f.analytics[0].name, "car_search");
  assert.equal(f.histories[0].applicationSource, "WEB");
  assert.equal(f.analytics[0].applicationSource, "WEB");
  assert.equal((f.providerLogs[0].metadata as Record<string, unknown>).applicationSource, "WEB");
  assert.equal(f.providerLogs[0].status, "SUCCESS");
  assert.equal((f.providerLogs[0].metadata as Record<string, unknown>).requestId, requestId);
  assert.ok(!JSON.stringify([f.histories, f.analytics, f.providerLogs]).includes(f.session!.credential), "never persist a session credential in diagnostics");
});

test("deferred registered Car history captures only the eligible results actually returned", async (t) => {
  const f = fixture(t, { registered: true });
  const before = new Date();
  const response = await f.post();
  assert.deepEqual((await response.json()).results.map((result: { id: string }) => result.id), ["car-offer", "display-only"]);
  assert.equal(f.histories.length, 0);
  await f.flush();
  const publication = f.histories[0].savedResultPublication as { results: { id: string }[]; publishedAt: Date };
  assert.deepEqual(Array.from(publication.results, result => result.id), ["car-offer"]);
  assert.ok(publication.publishedAt >= before);
});

test("unconsented car searches never invent a visitor identity", async (t) => {
  const f = fixture(t, { consent: false, session: false });
  const response = await f.post();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("X-Kt-Search-Session"), null);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.equal(f.calls(), 0);
  await f.flush();
  assert.equal(f.histories[0].visitorId, null);
  assert.equal(f.histories[0].userId, null);
  assert.deepEqual(f.analytics, [], "no optional analytics call without consent");
  assert.ok(!Object.hasOwn(f.histories[0].query as object, "operationalSessionId"));
});

test("new non-consented car search has a recorded session without granting visitor consent", async (t) => {
  const f = fixture(t, { consent: false, session: true });
  const response = await f.post();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("X-Kt-Search-Session"), f.session!.credential);
  await f.flush();
  assert.equal(f.histories.length, 1);
  assert.equal(f.histories[0].userId, null);
  assert.equal(f.histories[0].visitorId, null);
  assert.equal((f.histories[0].query as Record<string, unknown>).operationalSessionId, f.session!.reference.id);
  assert.equal((f.histories[0].query as Record<string, unknown>).operationalSessionExpiresAtMs, f.session!.reference.expiresAt.getTime());
  assert.ok(!JSON.stringify(f.histories).includes(f.session!.credential));
  assert.deepEqual(f.analytics, [], "operational search credentials never grant analytics consent");
});

test("unavailable car provider records a failed search without affecting the response", async (t) => {
  const f = fixture(t, { status: "unavailable" });
  const response = await f.post();
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("X-Kt-Search-Session"), f.session!.credential);
  assert.deepEqual(await response.json(), { results: [], requestId, error: "Car search is temporarily unavailable." });
  assert.equal(f.histories.length, 0);
  assert.equal(f.providerLogs.length, 0);
  await f.flush();
  assert.equal(f.histories[0].status, "FAILED");
  assert.equal(f.histories[0].resultCount, 0);
  assert.equal(f.providerLogs[0].status, "FAILED");
});

test("optional analytics failures do not interrupt a valid car search", async (t) => {
  const f = fixture(t, { failingLog: true });
  const result = await f.post();
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { results: [{ id: "car-offer" }], requestId });
  await assert.doesNotReject(f.flush());
  assert.equal(f.histories.length, 0);
  assert.equal(f.providerLogs.length, 1);
});

test("optional provider diagnostics failures do not interrupt search history or the response", async (t) => {
  const f = fixture(t, { failingProviderLog: true });
  const response = await f.post();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { results: [{ id: "car-offer" }], requestId });
  await assert.doesNotReject(f.flush());
  assert.equal(f.histories.length, 1);
  assert.equal(f.histories[0].status, "SUCCESS");
  assert.equal(f.providerLogs.length, 0);
});

test("verified bot makes a real car search counted once under BOT, with no guest session", async (t) => {
  const f = fixture(t, { verifiedCrawler: "GOOGLEBOT" });
  const response = await f.post();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("X-Kt-Search-Session"), null);
  await f.flush();
  assert.equal(f.calls(), 0);
  assert.equal(f.histories.length, 1);
  assert.equal(f.histories[0].applicationSource, "BOT");
  assert.equal(f.histories[0].userId, null);
  assert.equal(f.histories[0].visitorId, null);
  assert.equal((f.histories[0].query as Record<string, unknown>).verifiedCrawler, "GOOGLEBOT");
  assert.equal((f.histories[0].query as Record<string, unknown>).operationalSessionId, undefined);
  assert.deepEqual(f.analytics, []);
  assert.equal(f.providerLogs.length, 1);
  assert.equal((f.providerLogs[0].metadata as Record<string, unknown>).applicationSource, "BOT");
});

for (const category of ["unsupported_search", "unsupported_location"] as const) {
  test("car API distinguishes " + category + " without new tracking or raw provider text", async (t) => {
    const f = fixture(t, { unsupported: category, consent: false });
    const response = await f.post();
    assert.equal(response.status, 422);
    assert.equal(response.headers.get("X-Kt-Search-Session"), f.session!.credential);
    const data = await response.json();
    assert.equal(data.code, "SEARCH_UNSUPPORTED");
    assert.equal(data.warningCategory, category);
    assert.equal(data.error, carUnsupportedSearchMessage(category));
    assert.deepEqual(data.results, []);
    assert.doesNotMatch(JSON.stringify(data), /private provider diagnostic/);
    await f.flush();
    assert.equal(f.histories.length, 1);
    assert.equal(f.histories[0].status, "FAILED");
    assert.equal(f.histories[0].resultCount, 0);
    assert.equal((f.histories[0].query as Record<string, unknown>).driverAge, "30");
    assert.deepEqual(f.analytics, []);
    assert.equal(f.providerLogs[0].errorMessage, category);
  });
}

test("guest car history stores the observed browser after attribution and keeps optional analytics off", async (t) => {
  const previous = process.env.TRAVEL_PROVIDER_MODE;
  process.env.TRAVEL_PROVIDER_MODE = "staging";
  try {
    const f = fixture(t, { consent: false, applicationSource: "WEB", agent: "Mozilla/5.0 (Windows NT 10.0) Chrome/140.0.0.0" });
    assert.equal((await f.post()).status, 200);
    assert.equal(f.histories.length, 0);
    await f.flush();
    const query = f.histories[0].query as Record<string, unknown>;
    assert.deepEqual(query.guestAccess, { version: 1, platform: "desktop", deviceLabel: "Windows computer", browser: "Chrome 140", os: "Windows" });
    assert.equal(query.operationalSessionId, f.session!.reference.id);
    assert.deepEqual(f.analytics, []);
  } finally {
    if (previous === undefined) delete process.env.TRAVEL_PROVIDER_MODE; else process.env.TRAVEL_PROVIDER_MODE = previous;
  }
});
