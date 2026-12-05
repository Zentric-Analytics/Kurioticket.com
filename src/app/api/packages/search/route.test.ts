import * as handoffBinding from "@/services/handoffSearchBinding";
import * as sandboxPolicy from "@/lib/productionSandboxPolicy";
import { returnedKayakHotelSnapshot } from "@/services/travel/hotelOperationalBinding";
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

function packageRouteFixture(options: { bot?: boolean; registered?: boolean; sandbox?: "enabled" | "revoked"; rejectParent?: boolean; availableStage?: "hotel" | "car" } = {}) {
  const deferred: Array<() => Promise<unknown>> = [];
  const recorded: Array<import("@/services/searchJourneyService").SearchHistoryInput> = [];
  const logs: Array<Record<string, unknown>> = [];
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
    "@/services/travel/hotelOperationalBinding": { returnedKayakHotelSnapshot, rememberHotelOperationalBinding: async () => true },

    "@/lib/deals/dealsSearchParams": searchParams,
    "./packageSearchRecord": packageRecord,
    "@/lib/operationalSearchSession": {
      ...operational, prepareOperationalSearchSession: (request: Request) => operational.prepareOperationalSearchSession(request, Date.now(), "staging"),
    },
    "@/lib/operationalGuestDeviceObservation": { withOperationalGuestDevice: (_: unknown, input: unknown) => input },
    "@/lib/kayak-client-ip": { getKayakClientIp: () => "203.0.113.1" },
    "@/lib/searchNetworkObservation": { searchNetworkObservation: () => ({}) },
    "@/services/travel/packageOrchestrator": {
      searchPackage: async (search: searchParams.DealsSearch, id: string, _: unknown, scope: string,
        observe: (product: searchParams.DealsProduct, providers: packageRecord.PackageProviderEvidence[]) => void, _failure: unknown, _kayak: unknown, binding?: handoffBinding.HandoffSearchBinding) => {
        const components = Object.fromEntries(searchParams.dealsProductOrder.filter(product =>
          searchParams.getIncludedProducts(search.mode)[product] && (scope === "all" || scope === product)).map(product => {
          observe(product, [{ provider: product === "flight" ? "Duffel" : "KAYAK", status: product === "car" ? "failed" : "success",
            latencyMs: 20, ...(product === "car" ? { errorReason: "provider_timeout" } : {}) }]);
          const flightResults = options.sandbox ? [{ sandboxDisplayOnly: true, sandboxRevision: "fixture-revision" }] : [1, 2];
          const stagedResults = product === options.availableStage ? [{ id: `kayak-sandbox:${crypto.randomUUID()}:rate`, provider: "KAYAK sandbox" }] : [];
          const results = product === "flight" ? flightResults : stagedResults;
          return [product, { status: results.length ? "success" : product === "hotel" ? "empty" : "unavailable", results,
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
        mobile: async () => null,
        visitor: async () => null,
      }, session) },
    "next/server": { after: (callback: () => Promise<unknown>) => deferred.push(callback) },
    "@/services/operationalActivityService": {
      logSearchHistory: async (value: typeof recorded[number]) => {
        recorded.push(value);
        return value.type === "PACKAGE" && options.rejectParent ? null : { id: `history-${recorded.length}` };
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
  return { recorded, logs, reservations: () => reservations, async run(
    mode: searchParams.DealsPackageMode, headers: Record<string, string> = {}, stage?: string,
  ) {
    const id = headers["x-search-request-id"] ?? crypto.randomUUID();
    const response = await exports.POST!(new Request("https://staging.kurioticket.com/api/packages/search", {
      method: "POST", headers: { "x-search-request-id": id, ...headers },
      body: JSON.stringify({ ...query, mode, ...(stage ? { journey: "staged", stage } : {}) }),
    }));
    const payload = await response.json();
    assert.equal(response.status, 200, JSON.stringify(payload));
    assert.equal(recorded.length, 0, "history is deferred until after the response");
    await Promise.all(deferred.map(run => run()));
    return { response, payload, id };
  } };
}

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
    const { payload, id } = await fixture.run("hotel-flight", { "sec-fetch-site": "same-origin" }, "flight");
    assert.equal(fixture.recorded.length, 2);
    assert.equal(fixture.recorded[0].requestId, id);
    assert.equal(fixture.recorded[0].countAsSearch, undefined);
    const component = fixture.recorded[1];
    assert.equal(component.countAsSearch, false);
    assert.equal(component.type, "FLIGHT");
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
