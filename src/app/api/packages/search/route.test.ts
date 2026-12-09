import * as handoffBinding from "@/services/handoffSearchBinding";
import * as sandboxPolicy from "@/lib/productionSandboxPolicy";
import { verifyResultHandoffAuthorization } from "@/services/resultHandoffAuthorization";
import * as continuity from "@/lib/deals/packageContinuity";
import * as continuityWire from "@/lib/resultHandoffAuthorizationWire";
import * as nativeStagingHandoff from "@/lib/deals/nativePackageStagingHandoff";
import * as journeyOrder from "@/lib/deals/dealsGuidedJourneyOrder";
import * as tripPlan from "@/lib/deals/dealsTripPlan";
import { returnedKayakHotelSnapshot } from "@/services/travel/hotelOperationalBinding";
import { makeResultHandoffAuthorizationFixture } from "@/test-support/resultHandoffAuthorizationFixture";
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { createPackageSearchHandler } from "@/lib/deals/packageSearchHandler";
const POST = createPackageSearchHandler(async () => true);

test("package search rejects incomplete component context", async () => {
  const response = await POST(new Request("http://local/api/packages/search", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mode: "hotel-flight", sharedDestination: "London" }) }));
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.equal(body.error, "Package search needs more detail.");
  assert.ok(body.issues.flight);
  assert.ok(body.issues.hotel);
});

test("package search rejects malformed JSON", async () => {
  const response = await POST(new Request("http://local/api/packages/search", { method: "POST", body: "{" }));
  assert.equal(response.status, 400);
});

test("package search rejects unknown journey scopes and hotel-first flight-car requests", async () => {
  for (const body of [{ mode: "hotel-flight", journey: "everything" }, { mode: "flight-car", journey: "staged" }]) {
    const response = await POST(new Request("http://local/api/packages/search", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
    assert.equal(response.status, 400);
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
});

import * as searchParams from "@/lib/deals/dealsSearchParams";
import * as operational from "@/lib/operationalSearchSession";
import * as packageRecord from "@/lib/deals/packageSearchRecord";
import { resolveRequestActivityIdentity } from "@/services/requestActivityIdentity";
import { resolveSearchRequestId } from "@/lib/search-journey";

const date = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const query = {
  flightOriginCode: "JFK", flightDestinationCode: "LHR", flightDestinationText: "London",
  sharedDestination: "London", sharedTravelStartDate: date(3), sharedTravelEndDate: date(8),
  flightDepartureDate: date(3), flightReturnDate: date(8),
  hotelDestination: "London", hotelCheckIn: date(4), hotelCheckOut: date(7),
  carPickupLocation: "Heathrow", carPickupDate: date(5), carReturnDate: date(8),
  stayDestinationLinked: false, stayDatesLinked: false, carPickupLinked: false, carDatesLinked: false,
};

function packageRouteFixture(options: { bot?: boolean; registered?: boolean; sandbox?: "enabled" | "revoked"; rejectParent?: boolean; availableStage?: "hotel" | "car"; authorizationExpiresAt?: number; rejectInvitation?: boolean; nativeStaging?: boolean; resultAuthorizationEnabled?: boolean } = {}) {
  const deferred: Array<() => Promise<unknown>> = [];
  const recorded: Array<import("@/services/searchJourneyService").SearchHistoryInput> = [];
  const observedDevices: string[] = [];
  const logs: Array<Record<string, unknown>> = [];
  const publications = new Map<string, handoffBinding.HandoffSearchBinding>();
  let reservations = 0;
  let policyReads = 0;
  const modules: Record<string, unknown> = {
    "@/lib/productionSandboxPolicy": {
      ...sandboxPolicy,
      withProductionSandboxRequest: (request: Request, task: () => Promise<Response>) =>
        sandboxPolicy.withProductionSandboxRequest(request, task, async () => ({
          enabled: options.sandbox === "enabled" || ++policyReads === 1,
          revision: "fixture-revision", available: true,
        })),
    },
    "@/services/handoffSearchBinding": handoffBinding,
    "@/services/resultHandoffAuthorization": makeResultHandoffAuthorizationFixture(() => options.resultAuthorizationEnabled === true),
    "@/services/travel/hotelOperationalBinding": { returnedKayakHotelSnapshot, rememberHotelOperationalBinding: async () => true },

    "@/lib/deals/dealsSearchParams": searchParams,
    "./packageSearchRecord": packageRecord,
    "./packageContinuity": continuity,
    "@/lib/resultHandoffAuthorizationWire": continuityWire,
    "./nativePackageStagingHandoff": nativeStagingHandoff,
    "./dealsGuidedJourneyOrder": journeyOrder,
    "./dealsTripPlan": tripPlan,
    "@/lib/operationalSearchSession": {
      ...operational, prepareOperationalSearchSession: (request: Request) => operational.prepareOperationalSearchSession(request, Date.now(), "staging"),
    },
    "@/lib/operationalGuestDeviceObservation": { withOperationalGuestDevice: (_: unknown, input: typeof recorded[number]) => {
      observedDevices.push(input.type);
      return input;
    } },
    "@/lib/kayak-client-ip": { getKayakClientIp: () => "203.0.113.1" },
    "@/lib/searchNetworkObservation": { searchNetworkObservation: (request: Request, observedAt: Date) => {
      const countryCode = request.headers.get("x-fixture-network-country");
      return countryCode ? { searchNetworkEvidence: {
        observedAt: observedAt.toISOString(), publicIp: "8.8.4.4",
        observation: { countryCode, observedAt: observedAt.toISOString(), source: "edge" },
      } } : {};
    } },
    "@/services/travel/packageOrchestrator": {
      searchPackage: async (search: searchParams.DealsSearch, id: string, _: unknown, scope: string,
        observe: (product: searchParams.DealsProduct, providers: packageRecord.PackageProviderEvidence[]) => void, _failure: unknown, _kayak: unknown, binding?: handoffBinding.HandoffSearchBinding,
        handoff?: { published: (product: searchParams.DealsProduct, expiresAt: number, snapshot?: string) => void; nativeStaging?: boolean }) => {
        const components = Object.fromEntries(searchParams.dealsProductOrder.filter(product =>
          searchParams.getIncludedProducts(search.mode)[product] && (scope === "all" || scope === product)).map(product => {
          observe(product, [{ provider: product === "flight" ? "Duffel" : "KAYAK", status: product === "car" ? "failed" : "success",
            latencyMs: 20, ...(product === "car" ? { errorReason: "provider_timeout" } : {}) }]);
          const flightResults = options.sandbox ? [{ sandboxDisplayOnly: true, sandboxRevision: "fixture-revision" }] : [{ id: "flight-1" }, { id: "flight-2" }];
          const snapshot = crypto.randomUUID();
          const stagedResults = product === options.availableStage ? [{ id: `kayak-sandbox:${snapshot}:rate`, provider: "KAYAK sandbox" }] : [];
          const results = product === "flight" ? flightResults : stagedResults;
          if (results.length && options.authorizationExpiresAt && product === binding?.originProduct) {
            publications.set(binding.requestId, binding);
            handoff?.published(product, options.authorizationExpiresAt, product === "hotel" ? snapshot : undefined);
          }
          const nativeStagingHandoffs = options.nativeStaging && handoff?.nativeStaging
            ? results.flatMap(row => "id" in row ? [{ resultId: row.id }] : []) : [];
          return [product, { status: results.length ? "success" : product === "hotel" ? "empty" : "unavailable", results,
            ...(nativeStagingHandoffs.length ? { nativeStagingHandoffs } : {}),
            requestId: binding?.originProduct === product ? binding.requestId : id + ":" + product }];
        }));
        return { status: components.car ? "partial" : "success", mode: search.mode, query: search, components, packageOffers: [] };
      },
    },
    "@/lib/feature-controls/service": { isFeatureEnabled: async () => true },
    "@/lib/rate-limit": { checkRateLimit: () => ({ allowed: true }), getClientIp: () => "203.0.113.1" },
    "@/lib/botSecurity": { withBotSearch: async (_: Request, run: (value: unknown) => unknown) => run(options.bot ? {
      crawler: { name: "GOOGLEBOT", evidence: "VERIFIED_DNS" }, requestId: crypto.randomUUID(),
      reserve: async () => { reservations++; return null; }, outcome: () => undefined,
    } : null) },
    "@/lib/searchCrawlerGate": { searchCrawlerMetadata: (crawler: { name: string } | null) => crawler ? { identifiedCrawler: crawler.name } : {} },
    "@/lib/search-journey": { resolveSearchRequestId },
    "@/services/requestActivityIdentity": { resolveRequestActivityIdentity: (request: Request, _: unknown, session: operational.PreparedOperationalSession | null) =>
      resolveRequestActivityIdentity(request, {
        web: async () => options.registered ? { userId: "account" } : null,
        mobile: async () => options.registered && request.headers.get("authorization") === "Bearer fixture-account" ? {
          user: { id: "account", status: "ACTIVE" }, platform: request.headers.get("x-mobile-platform"),
        } : null,
        visitor: async () => null,
      }, session) },
    "next/server": { after: (callback: () => Promise<unknown>) => deferred.push(callback) },
    "@/services/operationalActivityService": {
      logSearchHistory: async (value: typeof recorded[number]) => {
        recorded.push(value);
        return value.type === "PACKAGE" && options.rejectParent ? null : { id: `history-${recorded.length}`,
          ...(value.packageContinuity?.verified === false && !options.rejectInvitation ? { continuityIssued: true } : {}),
        };
      },
      logProviderCall: async (value: Record<string, unknown>) => { logs.push(value); },
    },
  };
  const compiled = ts.transpileModule(readFileSync("src/lib/deals/packageSearchHandler.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports: { POST?: (request: Request) => Promise<Response> } = {};
  runInNewContext(compiled, {
    exports, Response, URLSearchParams, performance, crypto, require: (name: string) => {
      assert.ok(name in modules, name);
      return modules[name];
    },
  });
  return { recorded, observedDevices, logs, publications, reservations: () => reservations, async run(
    mode: searchParams.DealsPackageMode, headers: Record<string, string> = {}, stage?: string,
  ) {
    const id = headers["x-search-request-id"] ?? crypto.randomUUID();
    const response = await exports.POST!(new Request("https://staging.kurioticket.com/api/packages/search", {
      method: "POST", headers: { "x-search-request-id": id, ...headers },
      body: JSON.stringify({ ...query, mode, ...(stage ? { journey: "staged", stage } : {}) }),
    }));
    const payload = await response.json();
    assert.equal(response.status, 200, JSON.stringify(payload));
    const issuedContinuity = options.authorizationExpiresAt && (response.headers.has(continuityWire.packageContinuityHeader) || options.rejectInvitation);
    const nativeAdmission = options.nativeStaging && headers[continuityWire.nativePackageProtocolHeader] && stage;
    assert.equal(recorded.length, issuedContinuity || nativeAdmission ? 1 : 0,
      "a continuation invitation or native staging admission commits its counted parent before publication");
    await Promise.all(deferred.map(run => run()));
    return { response, payload, id };
  } };
}

test("all four Package modes carry private network evidence for grouped and actually executed guided stages", async () => {
  for (const mode of searchParams.dealsPackageModes) {
    const grouped = packageRouteFixture();
    const { payload } = await grouped.run(mode, { "x-fixture-network-country": "NG" });
    assert.equal(grouped.recorded.length, 1);
    assert.equal(grouped.recorded[0].searchNetworkEvidence?.observation?.countryCode, "NG");
    assert.equal(grouped.recorded[0].packageStageLocation, undefined);
    assert.doesNotMatch(JSON.stringify(payload), /8\.8\.4\.4|searchNetworkEvidence/);

    for (const stage of searchParams.getIncludedProductList(mode)) {
      const guided = packageRouteFixture();
      await guided.run(mode, { "x-fixture-network-country": "US" }, stage);
      const parent = guided.recorded[0];
      assert.equal(parent.searchNetworkEvidence?.observation?.countryCode, "US");
      assert.equal(parent.packageStageLocation?.product, stage);
      const executed = packageRecord.readPackageComponents(parent.query.packageComponents).filter(part => part.outcome !== "not_run");
      assert.deepEqual(executed.map(part => part.product), [stage]);
      assert.equal(guided.recorded.length, 1, "the stage did not generate a duplicate search for its location");
    }
  }
});

test("every guided package stage returns the requested component only", async () => {
  for (const mode of searchParams.dealsPackageModes) {
    for (const stage of searchParams.getIncludedProductList(mode)) {
      const fixture = packageRouteFixture();
      const { payload } = await fixture.run(mode, { "sec-fetch-site": "same-origin" }, stage);
      assert.deepEqual(Object.keys(payload.components), [stage], `${mode}: ${stage}`);
    }
  }
});

for (const mode of searchParams.dealsPackageModes) {
  test(`records one parent for ${mode} with exact component responses`, async () => {
    const fixture = packageRouteFixture();
    const { payload, id } = await fixture.run(mode, { "sec-fetch-site": "same-origin" });
    assert.equal(fixture.recorded.length, 1);
    const [row] = fixture.recorded;
    assert.equal(payload.requestId, id);
    assert.equal(row.requestId, id);
    assert.equal(row.type, "PACKAGE");
    assert.equal(row.applicationSource, "WEB");
    assert.equal(row.destination, "London");
    const parts = packageRecord.readPackageComponents(row.query.packageComponents);
    assert.equal(parts.length, mode.split("-").length);
    assert.equal(row.resultCount, parts.reduce((sum, part) => sum + (part.resultCount ?? 0), 0));
    if (mode.includes("car")) {
      assert.equal(row.status, "PARTIAL");
      const car = parts.find(part => part.product === "car")!;
      assert.equal(car.outcome, "unavailable");
      assert.equal(car.requestId, id + ":car");
      assert.equal(car.providers[0].errorReason, "provider_timeout");
      assert.equal(car.start, query.carPickupDate);
    }
    if (mode.includes("hotel")) assert.equal(parts.find(part => part.product === "hotel")?.outcome, "empty");
  });
}

for (const platform of ["ios", "android"]) {
  test(`signed operational transport records a native ${platform} guest without visitor consent`, async () => {
    const previous = process.env.AUTH_SECRET;
    process.env.AUTH_SECRET = "local-package-test-signing-secret-for-operational-sessions";
    try {
      const fixture = packageRouteFixture();
      const { response } = await fixture.run("hotel-flight", {
        "x-mobile-platform": platform, "x-kt-search-protocol": "v2",
      });
      assert.match(response.headers.get("x-kt-search-session") ?? "", new RegExp("\\." + platform + "\\."));
      const [row] = fixture.recorded;
      assert.equal(row.applicationSource, platform.toUpperCase());
      assert.equal(row.userId, null);
      assert.equal(row.visitorId, null);
      assert.equal(typeof row.query.operationalSessionId, "string");
    } finally {
      if (previous === undefined) delete process.env.AUTH_SECRET;
      else process.env.AUTH_SECRET = previous;
    }
  });
}

test("registered and staged searches preserve ownership and stages waiting to run", async () => {
  const fixture = packageRouteFixture({ registered: true });
  await fixture.run("hotel-flight-car", { "sec-fetch-site": "same-origin" }, "hotel");
  const [row] = fixture.recorded;
  assert.equal(row.userId, "account");
  assert.equal(row.visitorId, null);
  assert.equal(row.status, "PARTIAL");
  const parts = packageRecord.readPackageComponents(row.query.packageComponents);
  assert.equal(parts.find(part => part.product === "hotel")?.outcome, "empty");
  assert.equal(parts.find(part => part.product === "flight")?.outcome, "not_run");
  assert.equal(parts.find(part => part.product === "car")?.resultCount, null);
});

test("verified bot search preserves the reservation and writes a single bot parent", async () => {
  const fixture = packageRouteFixture({ bot: true });
  await fixture.run("hotel-flight");
  assert.equal(fixture.reservations(), 1);
  assert.equal(fixture.recorded.length, 1);
  assert.equal(fixture.recorded[0].applicationSource, "BOT");
  assert.equal(fixture.logs.length, 2);
  assert.deepEqual(fixture.logs.map(log => log.service).sort(), ["package-flight-search", "package-hotel-search"]);
});

test("guided sandbox stages use final admission for the response and counted history", async () => {
  const previous = process.env.NEXT_PUBLIC_APP_URL;
  process.env.NEXT_PUBLIC_APP_URL = "https://kurioticket.com";
  try {
    for (const state of ["enabled", "revoked"] as const) {
      const fixture = packageRouteFixture({ sandbox: state });
      const { payload } = await fixture.run("hotel-flight", { "x-sandbox-results-policy": "1" }, "flight");
      assert.equal(payload.components.flight.results.length, state === "enabled" ? 1 : 0);
      assert.equal(fixture.recorded[0].resultCount, state === "enabled" ? 1 : 0);
      assert.equal(payload.status, state === "enabled" ? "success" : "unavailable");
    }
  } finally {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = previous;
  }
});

test("guided handoff evidence uses an uncounted component record and leaves the parent counted", async () => {
  const previous = process.env.AUTH_SECRET;
  process.env.AUTH_SECRET = "package-route-test-handoff-secret-at-least-32-characters";
  try {
    const fixture = packageRouteFixture({ registered: true });
    const { payload, id } = await fixture.run("hotel-flight", { "sec-fetch-site": "same-origin", "x-fixture-network-country": "NG" }, "flight");
    assert.equal(fixture.recorded.length, 2);
    assert.equal(fixture.recorded[0].requestId, id);
    assert.equal(fixture.recorded[0].countAsSearch, undefined);
    const component = fixture.recorded[1];
    assert.equal(component.countAsSearch, false);
    assert.equal(component.type, "FLIGHT");
    assert.deepEqual(fixture.observedDevices, ["PACKAGE", "FLIGHT"]);
    assert.equal(component.searchNetworkEvidence, fixture.recorded[0].searchNetworkEvidence);
    assert.equal(component.searchNetworkEvidence?.observation?.countryCode, "NG");
    assert.notEqual(component.requestId, id);
    assert.equal(component.requestId, payload.components.flight.requestId);
    assert.match(payload.components.flight.correlationProof, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(typeof component.query.handoffBindingId, "string");
    assert.equal(component.packageComponent?.parentRequestId, id);
    assert.equal(component.packageComponent?.parentSearchHistoryId, "history-1");
    assert.equal(component.packageComponent?.stage, "flight");
    assert.equal("packageComponent" in payload.components.flight, false);

    for (const stage of ["hotel", "car"] as const) {
      const stageFixture = packageRouteFixture({ registered: true, availableStage: stage });
      const stageSearch = await stageFixture.run("hotel-car", { "sec-fetch-site": "same-origin" }, stage);
      const child = stageFixture.recorded[1];
      assert.equal(child.type, stage.toUpperCase());
      assert.equal(child.countAsSearch, false);
      assert.equal(child.packageComponent?.parentRequestId, stageSearch.id);
      assert.equal(child.packageComponent?.stage, stage);
      assert.equal(child.requestId, stageSearch.payload.components[stage].requestId);
      assert.match(stageSearch.payload.components[stage].correlationProof, /^[A-Za-z0-9_-]{43}$/);
      assert.equal("packageComponent" in stageSearch.payload.components[stage], false);
    }

    const rejected = packageRouteFixture({ registered: true, rejectParent: true });
    const attempt = await rejected.run("hotel-flight", { "sec-fetch-site": "same-origin" }, "flight");
    assert.match(attempt.payload.components.flight.correlationProof, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(rejected.recorded[1].countAsSearch, false);
    assert.equal(rejected.recorded[1].packageComponent, undefined, "the requested parent ID cannot substitute for a verified receipt");
  } finally {
    if (previous === undefined) delete process.env.AUTH_SECRET;
    else process.env.AUTH_SECRET = previous;
  }
});

function packageAuthorizationEnvironment() {
  const settings = {
    AUTH_SECRET: "test-package-search-signing-secret-isolated",
    NEXT_PUBLIC_APP_URL: "https://staging.kurioticket.com",
    TRAVEL_PROVIDER_MODE: "staging",
  };
  const previous = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
  Object.assign(process.env, settings);
  return () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
}

const packageSurfaces: Record<string, Record<string, string>> = {
  "Desktop web": { "sec-fetch-site": "same-origin", "user-agent": "Mozilla/5.0 (X11; Linux x86_64) Gecko/20100101 Firefox/145.0" },
  "Mobile web": { "sec-fetch-site": "same-origin", "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 Version/18.6 Mobile/15E148 Safari/604.1" },
  iOS: { "x-mobile-platform": "ios", "x-kt-search-protocol": "v2", [continuityWire.nativePackageProtocolHeader]: continuityWire.nativePackageProtocol },
};

function assertAuthorizedPackageComponent(
  fixture: ReturnType<typeof packageRouteFixture>,
  component: { requestId: string; resultHandoffAuthorization: string; resultHandoffAuthorizationExpiresAt: number },
  headers: Record<string, string>,
  stage: searchParams.DealsProduct,
  account: string | null,
  expiresAt: number,
) {
  assert.equal(component.resultHandoffAuthorizationExpiresAt, expiresAt);
  assert.match(component.resultHandoffAuthorization, /^v2\./);
  const binding = fixture.publications.get(component.requestId);
  assert.ok(binding);
  const evidence = {
    request: new Request("https://staging.kurioticket.com/api/redirect", { headers }),
    scope: "search", binding, proof: component.resultHandoffAuthorization, product: stage,
    resultExpiresAt: expiresAt, userId: account, session: null, references: [component.requestId],
  };
  assert.deepEqual(verifyResultHandoffAuthorization({ ...evidence, now: expiresAt - 1 }), {
    verified: { requestId: component.requestId, bindingId: binding.bindingId, owner: account ? "registered" : "guest" },
    authorizationExpiresAt: expiresAt,
  });
  assert.deepEqual(verifyResultHandoffAuthorization({ ...evidence, now: expiresAt }), { reason: "expired_result_reference" });
}

for (const [surface, surfaceHeaders] of Object.entries(packageSurfaces)) {
  for (const registered of [false, true]) {
    test(`all four Package modes retain exact V2 grants and rollover ownership for ${registered ? "Registered" : "Guest"} on ${surface}`, async t => {
      t.after(packageAuthorizationEnvironment());
      const nativeStaging = surface === "iOS";
      const headers: Record<string, string> = { ...surfaceHeaders, [continuityWire.resultHandoffProtocolHeader]: continuityWire.resultHandoffProtocol,
        ...(nativeStaging && registered ? { authorization: "Bearer fixture-account" } : {}) };
      const searchTime = Date.now();
      const sessionLength = operational.operationalSessionTtlSeconds * 1_000;
      const expiry = searchTime + 30 * 60_000;
      let clock = searchTime;
      t.mock.method(Date, "now", () => clock);
      const account = registered ? "account" : null;
      const fixtureOptions = { resultAuthorizationEnabled: true, nativeStaging, registered };
      for (const mode of searchParams.dealsPackageModes) {
        const [firstStage, ...laterStages] = journeyOrder.getGuidedDealsProductOrder(mode);
        clock = searchTime;
        // The first Package search starts one second before the current session expires.
        const url = "https://staging.kurioticket.com/api/packages/search";
        const original = operational.prepareOperationalSearchSession(new Request(url, { headers }), searchTime - sessionLength + 1_000);
        assert.ok(original);
        const searchHeaders = { ...headers, ...(nativeStaging ? { [operational.operationalSessionHeaderName]: original.credential }
          : { cookie: `${operational.operationalSessionCookieName}=${original.credential}` }) };
        const fixture = packageRouteFixture({ ...fixtureOptions, availableStage: firstStage === "flight" ? undefined : firstStage, authorizationExpiresAt: expiry });
        const first = await fixture.run(mode, searchHeaders, firstStage);
        const component = first.payload.components[firstStage];
        assertAuthorizedPackageComponent(fixture, component, headers, firstStage, account, expiry);
        assert.ok(component.correlationProofExpiresAt > expiry);
        const credential = first.response.headers.get(continuityWire.packageContinuityHeader);
        assert.ok(credential);
        const rollover: Record<string, string> = { ...headers, "x-search-request-id": first.id, [continuityWire.packageContinuityHeader]: credential };
        if (nativeStaging) {
          rollover[continuityWire.nativePackageOriginalSessionHeader] = original.credential;
          assert.equal(first.response.headers.get("set-cookie"), null);
        } else {
          const cookie = first.response.headers.getSetCookie().find(value => value.startsWith(`kt_pkg_${first.id}=`));
          assert.ok(cookie);
          rollover.cookie = cookie.split(";")[0];
        }
        assert.ok(fixture.recorded[0].packageContinuity);
        assert.equal(fixture.recorded[0].userId, account);
        assert.equal(fixture.recorded[0].visitorId, null);
        assert.equal(fixture.recorded[0].query.operationalSessionId, original.reference.id);
        assert.equal(fixture.recorded[1].countAsSearch, false);
        assert.equal(fixture.recorded[1].requestId, component.requestId);
        assert.doesNotMatch(JSON.stringify(first.payload), /"(?:packageContinuity|handoffAuthorizationExpiresAt|handoffPublication)"/);

        clock = searchTime + 2_000;
        assert.equal(operational.readOperationalSearchSession(new Request(url, { headers: searchHeaders })), null);
        for (const [index, stage] of laterStages.entries()) {
          const stageExpiry = expiry + 4_000 * (index + 1);
          const later = packageRouteFixture({ ...fixtureOptions, availableStage: stage === "flight" ? undefined : stage, authorizationExpiresAt: stageExpiry });
          const next = await later.run(mode, rollover, stage);
          const nextComponent = next.payload.components[stage];
          assert.equal(next.response.headers.has(continuityWire.packageContinuityHeader), false);
          assertAuthorizedPackageComponent(later, nextComponent, headers, stage, account, stageExpiry);
          assert.notEqual(nextComponent.resultHandoffAuthorization, component.resultHandoffAuthorization);
          assert.equal(later.recorded[0].packageContinuity?.verified, true);
          assert.equal(later.recorded[0].userId, account);
          assert.equal(later.recorded[0].visitorId, null);
          assert.notEqual(later.recorded[0].query.operationalSessionId, fixture.recorded[0].query.operationalSessionId);
          assert.equal(later.recorded[1].countAsSearch, false);
          assert.equal(later.recorded[1].requestId, nextComponent.requestId);
          assert.equal(later.recorded[1].packageComponent?.parentRequestId, first.id);
        }
      }
    });
  }
}

test("only an accepted first Package parent issues rollover continuity", async t => {
  t.after(packageAuthorizationEnvironment());
  const headers = { "sec-fetch-site": "same-origin", "x-kt-result-handoff-protocol": "v2" };
  const expiry = Date.now() + 60_000;
  const conflict = packageRouteFixture({ authorizationExpiresAt: expiry, rejectInvitation: true, resultAuthorizationEnabled: true });
  const competing = await conflict.run("flight-car", headers, "flight");
  assert.equal(competing.response.headers.has(continuityWire.packageContinuityHeader), false);
  assert.equal(competing.response.headers.getSetCookie().some(value => value.startsWith("kt_pkg_")), false);
  assert.match(competing.payload.components.flight.correlationProof, /^[A-Za-z0-9_-]{43}$/);

  const native = packageRouteFixture({ authorizationExpiresAt: expiry, resultAuthorizationEnabled: true });
  const grouped = await native.run("hotel-flight-car", { "x-mobile-platform": "ios", "x-kt-search-protocol": "v2", "x-kt-result-handoff-protocol": "v2" });
  assert.equal(grouped.response.headers.has(continuityWire.packageContinuityHeader), false);
  assert.equal(grouped.payload.components.flight.resultHandoffAuthorization, undefined);
  assert.deepEqual(grouped.payload.packageOffers, []);
});

test("native staged admission publishes only after parent acceptance, with rollover independently gated", async t => {
  t.after(packageAuthorizationEnvironment());
  for (const platform of ["ios", "android"] as const) {
    const headers = { "x-mobile-platform": platform, "x-kt-search-protocol": "v2", "x-kt-result-handoff-protocol": "v2",
      [continuityWire.nativePackageProtocolHeader]: continuityWire.nativePackageProtocol };
    const expiration = Date.now() + 60_000;
    const initialOptions = { nativeStaging: true, authorizationExpiresAt: expiration };
    const fixture = packageRouteFixture(initialOptions);
    const first = await fixture.run("hotel-flight", headers, "flight");
    assert.equal(first.response.headers.get(continuityWire.packageContinuityHeader), null);
    assert.equal(first.payload.components.flight.resultHandoffAuthorization, undefined);
    assert.ok(first.payload.components.flight.correlationProof);
    assert.deepEqual(first.payload.components.flight.nativeStagingHandoffs, [{ resultId: "flight-1" }, { resultId: "flight-2" }]);
    assert.equal(fixture.recorded[0].applicationSource, platform === "ios" ? "IOS" : "ANDROID");
    assert.equal(fixture.recorded[1].packageComponent?.parentRequestId, first.id);

    const rejected = await packageRouteFixture({ ...initialOptions, rejectParent: true }).run("hotel-flight", headers, "flight");
    assert.equal(rejected.payload.components.flight.results.length, 2);
    assert.equal(rejected.payload.components.flight.nativeStagingHandoffs, undefined);
    assert.equal(rejected.payload.components.flight.correlationProof, undefined);
    assert.equal(rejected.payload.components.flight.resultHandoffAuthorization, undefined);

    const accepted = await packageRouteFixture({ ...initialOptions, resultAuthorizationEnabled: true }).run("hotel-flight", headers, "flight");
    const credential = accepted.response.headers.get(continuityWire.packageContinuityHeader);
    const original = accepted.response.headers.get(operational.operationalSessionHeaderName);
    if (platform === "android") {
      assert.equal(credential, null);
      assert.equal(accepted.payload.components.flight.resultHandoffAuthorization, undefined);
      assert.match(accepted.payload.components.flight.correlationProof, /^[A-Za-z0-9_-]{43}$/);
      assert.deepEqual(accepted.payload.components.flight.nativeStagingHandoffs, first.payload.components.flight.nativeStagingHandoffs);
      continue;
    }
    assert.ok(credential && original);
    assert.equal(accepted.response.headers.get("set-cookie"), null);
    assert.match(accepted.payload.components.flight.resultHandoffAuthorization, /^v2\./);
    assert.equal(JSON.stringify(accepted.payload).includes(credential), false);
    const following = packageRouteFixture({ ...initialOptions, availableStage: "hotel", resultAuthorizationEnabled: true });
    const later = await following.run("hotel-flight", { ...headers, "x-search-request-id": accepted.id,
      [continuityWire.packageContinuityHeader]: credential, [continuityWire.nativePackageOriginalSessionHeader]: original }, "hotel");
    assert.ok(later.payload.components.hotel.nativeStagingHandoffs.length);
    assert.equal(following.recorded[0].packageContinuity?.verified, true);
    assert.notEqual(following.recorded[0].query.operationalSessionId, original.split(".")[1]);
    assert.equal(following.recorded[1].packageComponent?.parentRequestId, accepted.id);
  }
});
