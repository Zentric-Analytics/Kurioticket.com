import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { dealsPackageModes, getIncludedProductList } from "@/lib/deals/dealsSearchParams";
import { createNetworkLocationObservation, createStoredNetworkLocationObservation, readNetworkLocationObservation } from "@/lib/networkLocationObservation";
import { withPackageStageLocation } from "@/lib/searchNetworkObservation";
import { createAdminOperationalReadService, __adminOperationalReadCoreTest } from "./adminOperationalReadCore";
import { handoffEvidenceDetailSql, handoffEvidenceListSql, handoffOperationalSessionId } from "./adminHandoffEvidence";
import { parseAdminSearchActivityQuery, type AdminHandoffScope } from "./adminOperationalReadContract";

test("authorization happens before query validation or storage", async () => {
  let databaseTouched = false;
  const service = createAdminOperationalReadService({
    authorize: async () => false,
    database: () => { databaseTouched = true; return null; },
    environment: () => "staging",
  });
  const result = await service.searches.list(new URLSearchParams("unknown=1"));
  assert.equal(result.status, "forbidden");
  assert.equal(databaseTouched, false);
});

test("safe provider domains remove URL details", () => {
  assert.equal(__adminOperationalReadCoreTest.safeDomain("https://provider.example/deal?secret=1#x"), "provider.example");
  assert.equal(__adminOperationalReadCoreTest.safeDomain("javascript:alert(1)"), null);
});

test("support source context only returns allowlisted bounded text", () => {
  const source = __adminOperationalReadCoreTest.safeSource({
    page: "mobile_support",
    platform: "ios",
    secret: "do-not-return",
    action: "ticket",
  } as never);
  assert.deepEqual(source, { page: "mobile_support", platform: "ios", action: "ticket" });
});

test("withdrawn or disabled visitors are not exposed as attributed identities", () => {
  assert.equal(
    __adminOperationalReadCoreTest.attributableVisitorId("visitor_123", { consentStatus: "GRANTED", trackingDisabledAt: null }),
    "visitor_123",
  );
  assert.equal(
    __adminOperationalReadCoreTest.attributableVisitorId("visitor_123", { consentStatus: "WITHDRAWN", trackingDisabledAt: new Date() }),
    null,
  );
  assert.equal(
    __adminOperationalReadCoreTest.attributableVisitorId("visitor_123", { consentStatus: "GRANTED", trackingDisabledAt: new Date() }),
    null,
  );
});

test("identity classification distinguishes registered, guest and unattributed records", () => {
  assert.equal(__adminOperationalReadCoreTest.identity("user_123", "visitor_123").kind, "registered");
  assert.equal(__adminOperationalReadCoreTest.identity(null, "visitor_123").kind, "guest");
  assert.equal(__adminOperationalReadCoreTest.identity(null, null).kind, "unattributed");
});

test("registered customer drilldowns include only their direct and exclusively linked consented guest records", () => {
  const { identityWhere } = __adminOperationalReadCoreTest;
  assert.deepEqual(identityWhere({ identity: "registered", userId: "user_123", visitorId: null }), {
    OR: [
      { userId: "user_123" },
      { userId: null, visitor: { is: {
        currentUserId: "user_123",
        consentStatus: "GRANTED",
        trackingDisabledAt: null,
        identityLinks: {
          some: { userId: "user_123" },
          none: { userId: { not: "user_123" } },
        },
      } } },
    ],
  });
  // A general registered-identity filter still shows only directly registered records.
  assert.deepEqual(identityWhere({ identity: "registered", userId: null, visitorId: null }),
    { userId: { not: null } });
  // Explicit visitor filters continue to require consent and that precise visitor.
  assert.deepEqual(identityWhere({ identity: "registered", userId: "user_123", visitorId: "visitor_123" }), {
    userId: "user_123",
    visitorId: "visitor_123",
    visitor: { is: { consentStatus: "GRANTED", trackingDisabledAt: null } },
  });
  assert.deepEqual(identityWhere({ identity: "guest", userId: null, visitorId: "visitor_123" }), {
    userId: null, visitorId: "visitor_123",
    visitor: { is: { consentStatus: "GRANTED", trackingDisabledAt: null } },
  });
});


test("search diagnostics keep zero results distinct from failure and never guess legacy provider causes", () => {
  const base = {
    id: "search_123",
    requestId: "request_123",
    userId: null,
    visitorId: null,
    type: "FLIGHT",
    origin: "LOS",
    destination: "LHR",
    checkIn: null,
    checkOut: null,
    query: {},
    resultCount: 0,
    latencyMs: 1200,
    status: "SUCCESS",
    createdAt: new Date("2026-10-23T08:00:00.000Z"),
    visitor: null,
    journeyEvents: [],
  } as never;
  assert.deepEqual(__adminOperationalReadCoreTest.fallbackSearchDiagnostic(base), {
    outcome: "ZERO_RESULTS",
    reasonCode: "NO_MATCHING_RESULTS",
    reason: "The search completed without a recorded provider failure but returned no matching results.",
    retryable: false,
    correlation: "legacy_fallback",
    providers: [],
  });

  const failed = {
    id: "search_123",
    requestId: "request_123",
    userId: null,
    visitorId: null,
    type: "FLIGHT",
    origin: "LOS",
    destination: "LHR",
    checkIn: null,
    checkOut: null,
    query: {},
    resultCount: 0,
    latencyMs: 1200,
    status: "FAILED",
    createdAt: new Date("2026-10-23T08:00:00.000Z"),
    visitor: null,
    journeyEvents: [],
  } as never;
  const diagnostic = __adminOperationalReadCoreTest.fallbackSearchDiagnostic(failed);
  assert.equal(diagnostic.reasonCode, "FAILURE_REASON_UNAVAILABLE");
  assert.equal(diagnostic.correlation, "legacy_fallback");
  assert.equal(diagnostic.retryable, null);
});

test("provider diagnostics expose safe reason categories instead of raw provider errors", () => {
  const timeout = __adminOperationalReadCoreTest.providerDiagnostic({
    provider: "Duffel",
    status: "FAILED",
    latencyMs: 12001,
    errorMessage: "provider_timeout secret=https://example.test/token",
    createdAt: new Date("2026-10-23T08:00:00.000Z"),
  });
  assert.equal(timeout.reasonCode, "PROVIDER_TIMEOUT");
  assert.equal(timeout.reason, "Provider timeout");
  assert.equal(timeout.retryable, true);
  assert.equal(JSON.stringify(timeout).includes("example.test"), false);

  const auth = __adminOperationalReadCoreTest.providerDiagnostic({
    provider: "KAYAK sandbox",
    status: "FAILED",
    latencyMs: 10,
    errorMessage: "401 invalid api key=secret",
    createdAt: new Date("2026-10-23T08:00:00.000Z"),
  });
  assert.equal(auth.reasonCode, "AUTH_OR_CONFIG");
  assert.equal(auth.retryable, false);
});

test("exact search diagnostics explain partial provider failure without exposing raw error text", () => {
  const row = {
    id: "search_123",
    requestId: "request_123",
    userId: null,
    visitorId: null,
    type: "FLIGHT",
    origin: "LOS",
    destination: "LHR",
    checkIn: null,
    checkOut: null,
    query: {},
    resultCount: 4,
    latencyMs: 1200,
    status: "PARTIAL",
    createdAt: new Date("2026-10-23T08:00:00.000Z"),
    visitor: null,
    journeyEvents: [],
  } as never;
  const providers = [
    {
      provider: "Duffel",
      status: "FAILED" as const,
      reasonCode: "PROVIDER_TIMEOUT",
      reason: "Provider timeout",
      retryable: true,
      latencyMs: 12000,
      observedAt: "2026-10-23T08:00:00.000Z",
    },
    {
      provider: "KAYAK sandbox",
      status: "SUCCESS" as const,
      reasonCode: null,
      reason: "Provider completed successfully.",
      retryable: false,
      latencyMs: 400,
      observedAt: "2026-10-23T08:00:00.000Z",
    },
  ];
  const diagnostic = __adminOperationalReadCoreTest.exactSearchDiagnostic(row, providers);
  assert.equal(diagnostic.outcome, "PARTIAL");
  assert.equal(diagnostic.reasonCode, "PROVIDER_PARTIAL_FAILURE");
  assert.equal(diagnostic.retryable, true);
  assert.equal(diagnostic.correlation, "exact");
});


test("exact failed searches distinguish provider failure from internal processing failure", () => {
  const row = {
    id: "search_456",
    requestId: "request_456",
    userId: null,
    visitorId: null,
    type: "FLIGHT",
    origin: "LOS",
    destination: "JFK",
    checkIn: null,
    checkOut: null,
    query: {},
    resultCount: 0,
    latencyMs: 900,
    status: "FAILED",
    createdAt: new Date("2026-10-23T08:30:00.000Z"),
    visitor: null,
    journeyEvents: [],
  } as never;
  const providers = [
    {
      provider: "Duffel",
      status: "SUCCESS" as const,
      reasonCode: null,
      reason: "Provider completed successfully.",
      retryable: false,
      latencyMs: 500,
      observedAt: "2026-10-23T08:30:00.000Z",
    },
  ];
  const diagnostic = __adminOperationalReadCoreTest.exactSearchDiagnostic(row, providers);
  assert.equal(diagnostic.reasonCode, "SEARCH_PROCESSING_FAILURE");
  assert.equal(diagnostic.reason, "Providers responded, but the search could not complete during internal result processing.");
  assert.equal(diagnostic.retryable, true);
});


test("flight, hotel, and car provider logs carry exact request correlation for future diagnostics", () => {
  const flightRoute = readFileSync("src/app/api/flights/search/handler.ts", "utf8");
  const hotelRoute = readFileSync("src/app/api/hotels/search/route.ts", "utf8");
  const carRoute = readFileSync("src/app/api/cars/search/route.ts", "utf8");
  assert.match(flightRoute, /service: "flight-search"[\s\S]*?metadata: \{ \.\.\.application, requestId,/);
  assert.match(hotelRoute, /service: "hotel-search"[\s\S]*?metadata: \{ \.\.\.application, requestId \}/);
  assert.match(carRoute, /service: "car-search"[\s\S]*?metadata: \{ \.\.\.application, requestId \}/);
});

test("crawler detail reads only recorded bot evidence, including legacy verifiedCrawler", () => {
  const crawler = __adminOperationalReadCoreTest.recordedSearchCrawler;
  assert.deepEqual(crawler({
    applicationSource: "BOT", identifiedCrawler: "GOOGLEBOT",
    verifiedCrawler: "GOOGLEBOT", crawlerEvidence: "VERIFIED_DNS",
  }), { name: "GOOGLEBOT", evidence: "VERIFIED_DNS" });
  assert.deepEqual(crawler({ applicationSource: "BOT", verifiedCrawler: "BINGBOT" }),
    { name: "BINGBOT", evidence: "VERIFIED_DNS" }, "legacy verified crawler remains identifiable");
  assert.deepEqual(crawler({
    applicationSource: "BOT", identifiedCrawler: "PERPLEXITYBOT", crawlerEvidence: "DECLARED_USER_AGENT",
  }), { name: "PERPLEXITYBOT", evidence: "DECLARED_USER_AGENT" });
  assert.deepEqual(crawler({
    applicationSource: "BOT", identifiedCrawler: "META_EXTERNALAGENT", crawlerEvidence: "DECLARED_USER_AGENT",
  }), { name: "META_EXTERNALAGENT", evidence: "DECLARED_USER_AGENT" });
  assert.deepEqual(crawler({ applicationSource: "BOT" }), { name: null, evidence: null });
  assert.deepEqual(crawler({ applicationSource: "BOT", identifiedCrawler: "GOOGLEBOT" }),
    { name: "GOOGLEBOT", evidence: null }, "a name alone is not verification");
  assert.deepEqual(crawler({
    applicationSource: "BOT", identifiedCrawler: "GOOGLEBOT",
    verifiedCrawler: "BINGBOT", crawlerEvidence: "VERIFIED_DNS",
  }), { name: "GOOGLEBOT", evidence: null }, "conflicting metadata must never be verified");
  assert.deepEqual(crawler({
    applicationSource: "BOT", identifiedCrawler: "<script>alert(1)</script>", crawlerEvidence: "VERIFIED_DNS",
  }), { name: null, evidence: null }, "reject unsanitized names");
  assert.equal(crawler({ applicationSource: "WEB", verifiedCrawler: "GOOGLEBOT" }), null);
  assert.equal(crawler({ applicationSource: "UNKNOWN", identifiedCrawler: "PERPLEXITYBOT" }), null);
});

test("authorized search detail returns crawler name and verification without inventing customer identity", async () => {
  const row = {
    id: "bot-search-123", requestId: null, userId: null, visitorId: null,
    type: "HOTEL", origin: null, destination: "Bangkok",
    checkIn: null, checkOut: null,
    query: { environment: "staging", applicationSource: "BOT", verifiedCrawler: "GOOGLEBOT",
      searchNetwork: { countryCode: "NG", ipAddress: "2606:4700:4700::1111" } },
    resultCount: 0, latencyMs: 420, status: "FAILED",
    createdAt: new Date("2026-11-23T16:07:58.632Z"),
    visitor: null, journeyEvents: [],
  };
  const service = createAdminOperationalReadService({
    authorize: async () => true,
    environment: () => "staging",
    database: () => ({
      searchHistory: {
        async findFirst(input: { where: { id: string; query: unknown } }) {
          assert.equal(input.where.id, "bot-search-123");
          return row;
        },
      },
      apiProviderLog: { async findMany() { return []; } },
      user: { async findUnique() { return null; } },
      visitor: { async findFirst() { return null; } },
    }) as never,
  });

  const result = await service.searches.detail("bot-search-123", new URLSearchParams("environment=staging"));
  assert.equal(result.status, "ok");
  if (result.status !== "ok") return;
  assert.equal(result.data.applicationSource, "BOT");
  assert.deepEqual(result.data.crawler, { name: "GOOGLEBOT", evidence: "VERIFIED_DNS" });
  assert.equal(result.data.identity.kind, "unattributed");
  assert.equal(result.data.searcher.activity, null);
  assert.deepEqual(result.data.network, { observation: null, countryCode: "NG",
    ipReference: { kind: "search", id: row.id, environment: "staging", observedAt: null } });
  assert.ok(!JSON.stringify(result).includes("2606:4700:4700::1111"));

  const activity = await service.searchActivity.detail("bot-search-123", new URLSearchParams("environment=staging"));
  assert.equal(activity.status, "ok");
  if (activity.status !== "ok") return;
  assert.deepEqual(activity.data.identity, { kind: "bot", userId: null, visitorId: null });
  assert.deepEqual(activity.data.crawler, result.data.crawler);
  assert.deepEqual(activity.data.network, result.data.network);
  assert.equal(activity.data.searcher.activity, null);
});

test("search detail renders the reorganized read-only diagnostics without the visible admin header", () => {
  const page = readFileSync("src/app/admin/searches/[id]/page.tsx", "utf8");
  assert.match(page, /<AdminPageShell title="Search detail" hideHeader>/);
  assert.match(page, /Search overview/);
  assert.match(page, /Search information/);
  assert.doesNotMatch(page, /<Field label="Bot name"/);
  assert.match(page, /<Field label="Verification" value=\{searchDetailCrawlerEvidenceLabel/);
  assert.match(page, /isBot \? searchDetailCrawlerName\(search\.crawler\?\.name\)/);
  assert.match(page, /!isBot \? <AdminRecordedIdentity identity=\{search\.identity\}/);
  assert.match(page, /Provider outcomes/);
  assert.doesNotMatch(page, /What happened/);
  assert.match(page, /What to check/);
  assert.doesNotMatch(page, /<Field label="Product"|<Field label="Origin"|<Field label="Destination"|<Field label="Pickup location"|<Field label="Drop-off location"/);
  assert.match(page, /Searched <AdminLocalTimestamp value=\{search\.createdAt\}/);
  assert.match(page, /import \{ AdminLocalTimestamp \}/);
  assert.match(page, /Stay dates/);
  assert.doesNotMatch(page, /<p className="mt-0\.5 text-\[10px\] text-\[#9CA3AF\]">\{formatDateTime\(new Date\(provider\.observedAt\)\)\}/);
  assert.match(page, /Search diagnosis/);
  assert.match(page, /Technical details/);
  assert.match(page, /StatusDot/);
  assert.match(page, /<table className=/);
  assert.doesNotMatch(page, /AdminSectionCard|AdminStatusBadge|rounded-xl bg-slate-50/);
  assert.match(page, /Reason code/);
  assert.match(page, /Retryable/);
  assert.doesNotMatch(page, /Safe operational search record|Raw search JSON is intentionally excluded|<form|fetch\(|method:\s*["'](?:POST|PATCH|DELETE)/);
});

test("all guided Package modes use an exact component's geography when its parent stage has no observation", async () => {
  const observedAt = "2026-11-23T16:06:00.000Z";
  const parentLocation = createNetworkLocationObservation({ countryCode: "GB", city: "London", observedAt, source: "edge" });
  const stageCapture = createStoredNetworkLocationObservation({ observedAt, publicIp: "8.8.4.4", ingress: "verified-render",
    countryCode: null, source: null, resolvedAt: null })!;
  const childCountry = createStoredNetworkLocationObservation({ ...stageCapture, countryCode: "NG",
    source: "ipinfo-lite", resolvedAt: "2026-11-23T16:06:00.100Z" })!;
  const differentIp = createStoredNetworkLocationObservation({ ...childCountry, publicIp: "1.1.1.1" })!;
  for (const mode of dealsPackageModes) {
    const products = getIncludedProductList(mode);
    const stage = products[0];
    const row = {
      id: "package-search-123", requestId: "package-request-123", userId: null, visitorId: null as string | null,
      type: "PACKAGE", origin: null, destination: "Travel destination", checkIn: null, checkOut: null,
      query: { environment: "staging", mode, packageScope: "staged", networkLocation: parentLocation,
        packageComponents: Object.fromEntries(products.map((product, index) => [product, index === 0
          ? { outcome: "success", requestId: "component-request-123", observedAtMs: Date.parse(observedAt), resultCount: 1 }
          : index === 1 ? { outcome: "empty", requestId: "unlocated-component-123", resultCount: 0 } : { outcome: "not_run" }])) } as Record<string, unknown>,
      resultCount: 1, latencyMs: 420, status: "PARTIAL", createdAt: new Date(observedAt), visitor: null, journeyEvents: [],
    };
    let childQuery: Record<string, unknown> = { searchNetwork: { countryCode: "NG", ipAddress: "8.8.4.4" } };
    let childVisitorId: string | null = null;
    const childId = "component-search-123";
    const childRequestId = "component-request-123";
    const service = createAdminOperationalReadService({
      authorize: async () => true, environment: () => "staging", database: () => ({
        searchHistory: { async findFirst({ where }: { where: { id: string } }) {
          return where.id === row.id ? row : { ...row, id: childId, requestId: childRequestId,
            type: stage.toUpperCase(), visitorId: childVisitorId, query: childQuery };
        } },
        apiProviderLog: { async findMany() { return []; } },
        async $queryRaw() { return [{ id: childId, requestId: childRequestId, product: stage.toUpperCase(), visitorId: childVisitorId, query: childQuery }]; },
      }) as never,
    });
    const result = await service.searchActivity.detail(row.id, new URLSearchParams("environment=staging"));
    assert.equal(result.status, "ok");
    if (result.status !== "ok") continue;
    assert.deepEqual(result.data.network, { observation: readNetworkLocationObservation(parentLocation), countryCode: "GB" });
    assert.deepEqual(result.data.packageStageLocations, { [stage]: { observation: null, countryCode: "NG", ipReference: {
      kind: "search", id: "component-search-123", environment: "staging", observedAt: null,
    } } });
    assert.deepEqual(result.data.packageComponentRecordIds, { "component-request-123": "component-search-123" });
    assert.doesNotMatch(JSON.stringify(result), /8\.8\.4\.4|searchNetwork/);

    childVisitorId = "current-visitor";
    childQuery = { environment: "staging", networkLocation: childCountry };
    for (const parentVisitorId of [null, "original-visitor"]) {
      row.visitorId = parentVisitorId;
      const differentOwner = await service.searchActivity.detail(row.id, new URLSearchParams("environment=staging"));
      assert.ok(differentOwner.status === "ok");
      assert.equal(differentOwner.data.packageStageLocations, undefined);
      assert.deepEqual(differentOwner.data.packageComponentRecordIds, { [childRequestId]: childId });
    }
    const directChild = await service.searchActivity.detail(childId, new URLSearchParams("environment=staging"));
    assert.ok(directChild.status === "ok");
    assert.deepEqual(directChild.data.network, { observation: readNetworkLocationObservation(childCountry), countryCode: "NG",
      ipReference: { kind: "search", id: childId, environment: "staging", observedAt } });
    assert.doesNotMatch(JSON.stringify(directChild), /8\.8\.4\.4/);

    const stageCountry = { ...childCountry, countryCode: "CA" };
    row.query = withPackageStageLocation(row.query, { product: stage, captureId: "stage-capture" },
      { publicIp: stageCountry.publicIp, observation: stageCountry, observedAt, ingress: "verified-render" });
    const parentStage = await service.searchActivity.detail(row.id, new URLSearchParams("environment=staging"));
    assert.ok(parentStage.status === "ok");
    assert.equal(parentStage.data.packageStageLocations?.[stage]?.countryCode, "CA");
    assert.equal(parentStage.data.packageStageLocations?.[stage]?.observation?.observedAt, observedAt);
    assert.equal(parentStage.data.packageStageLocations?.[stage]?.ipReference, undefined);

    row.visitorId = childVisitorId;
    row.query = withPackageStageLocation(row.query, { product: stage, captureId: "stage-capture" },
      { publicIp: stageCapture.publicIp, observation: stageCapture, observedAt, ingress: "verified-render" }, true);
    childQuery = { networkLocation: childCountry };
    const enriched = await service.searchActivity.detail(row.id, new URLSearchParams("environment=staging"));
    assert.equal(enriched.status, "ok");
    if (enriched.status === "ok") {
      assert.deepEqual(enriched.data.packageStageLocations?.[stage]?.observation, readNetworkLocationObservation(childCountry));
      assert.equal(enriched.data.packageStageLocations?.[stage]?.ipReference?.id, "component-search-123");
      assert.doesNotMatch(JSON.stringify(enriched), /8\.8\.4\.4/);
    }
    childQuery = { networkLocation: differentIp };
    const conflicting = await service.searchActivity.detail(row.id, new URLSearchParams("environment=staging"));
    assert.equal(conflicting.status, "ok");
    if (conflicting.status === "ok") {
      assert.deepEqual(conflicting.data.packageStageLocations?.[stage]?.observation, readNetworkLocationObservation(stageCapture));
      assert.deepEqual(conflicting.data.packageStageLocations?.[stage]?.ipReference,
        { kind: "package-stage", id: row.id, stage, observedAt, environment: "staging" });
      assert.doesNotMatch(JSON.stringify(conflicting), /8\.8\.4\.4|1\.1\.1\.1/);
    }
    row.query.packageScope = "all";
    const grouped = await service.searchActivity.detail(row.id, new URLSearchParams("environment=staging"));
    assert.equal(grouped.status, "ok");
    if (grouped.status === "ok") {
      assert.deepEqual(grouped.data.network, { observation: readNetworkLocationObservation(parentLocation), countryCode: "GB" });
      assert.equal(grouped.data.packageStageLocations, undefined);
      assert.equal(grouped.data.packageComponentRecordIds, undefined);
    }
  }
});


test("partial searches with zero results do not claim that another provider returned results", () => {
  const row = {
    id: "search_partial_zero",
    requestId: "request_partial_zero",
    userId: null,
    visitorId: null,
    type: "HOTEL",
    origin: null,
    destination: "London",
    checkIn: new Date("2026-11-01T00:00:00.000Z"),
    checkOut: new Date("2026-11-03T00:00:00.000Z"),
    query: {},
    resultCount: 0,
    latencyMs: 1500,
    status: "PARTIAL",
    createdAt: new Date("2026-10-23T09:00:00.000Z"),
    visitor: null,
    journeyEvents: [],
  } as never;
  const providers = [
    {
      provider: "KAYAK sandbox",
      status: "FAILED" as const,
      reasonCode: "UPSTREAM_UNAVAILABLE",
      reason: "Upstream unavailable",
      retryable: true,
      latencyMs: 1400,
      observedAt: "2026-10-23T09:00:00.000Z",
    },
  ];
  const diagnostic = __adminOperationalReadCoreTest.exactSearchDiagnostic(row, providers);
  assert.equal(diagnostic.reason.includes("another provider returned results"), false);
  assert.match(diagnostic.reason, /returned no matching results/);
});

test("failed searches with a successful provider do not claim all providers failed", () => {
  const row = {
    id: "search_mixed_failure",
    requestId: "request_mixed_failure",
    userId: null,
    visitorId: null,
    type: "FLIGHT",
    origin: "LOS",
    destination: "LHR",
    checkIn: null,
    checkOut: null,
    query: {},
    resultCount: 0,
    latencyMs: 1300,
    status: "FAILED",
    createdAt: new Date("2026-10-23T09:05:00.000Z"),
    visitor: null,
    journeyEvents: [],
  } as never;
  const providers = [
    {
      provider: "Duffel",
      status: "SUCCESS" as const,
      reasonCode: null,
      reason: "Provider completed successfully.",
      retryable: false,
      latencyMs: 300,
      observedAt: "2026-10-23T09:05:00.000Z",
    },
    {
      provider: "KAYAK sandbox",
      status: "FAILED" as const,
      reasonCode: "PROVIDER_TIMEOUT",
      reason: "Provider timeout",
      retryable: true,
      latencyMs: 1200,
      observedAt: "2026-10-23T09:05:00.000Z",
    },
  ];
  const diagnostic = __adminOperationalReadCoreTest.exactSearchDiagnostic(row, providers);
  assert.equal(diagnostic.reasonCode, "PROVIDER_FAILURE_NO_USABLE_RESULTS");
  assert.equal(diagnostic.reason.includes("All available providers failed"), false);
});

test("disabled unsupported searches preserve the safe unsupported reason", () => {
  const diagnostic = __adminOperationalReadCoreTest.providerDiagnostic({
    provider: "KAYAK sandbox",
    status: "DISABLED",
    latencyMs: 5,
    errorMessage: "unsupported_destination",
    createdAt: new Date("2026-10-23T09:10:00.000Z"),
  });
  assert.equal(diagnostic.reasonCode, "UNSUPPORTED_SEARCH");
  assert.equal(diagnostic.reason, "Unsupported search / provider coverage");
  assert.equal(diagnostic.retryable, false);
});


test("structured car provider errors map to safe diagnostic categories", () => {
  const auth = __adminOperationalReadCoreTest.providerDiagnostic({
    provider: "KAYAK sandbox",
    status: "FAILED",
    latencyMs: 20,
    errorMessage: "provider_auth_error",
    createdAt: new Date("2026-10-23T09:20:00.000Z"),
  });
  assert.equal(auth.reasonCode, "AUTH_OR_CONFIG");
  assert.equal(auth.reason, "Authentication / configuration");
  assert.equal(auth.retryable, false);

  for (const code of ["provider_network_error", "provider_server_error", "provider_invalid_response"]) {
    const diagnostic = __adminOperationalReadCoreTest.providerDiagnostic({
      provider: "KAYAK sandbox",
      status: "FAILED",
      latencyMs: 30,
      errorMessage: code,
      createdAt: new Date("2026-10-23T09:21:00.000Z"),
    });
    assert.equal(diagnostic.reasonCode, "UPSTREAM_UNAVAILABLE");
    assert.equal(diagnostic.reason, "Upstream unavailable");
    assert.equal(diagnostic.retryable, true);
  }
});


test("disabled car provider diagnostics distinguish invalid pickup time from unsupported coverage", () => {
  const invalid = __adminOperationalReadCoreTest.providerDiagnostic({
    provider: "KAYAK sandbox",
    status: "DISABLED",
    latencyMs: 5,
    errorMessage: "pickup_time_past",
    createdAt: new Date("2026-10-23T09:30:00.000Z"),
  });
  assert.equal(invalid.reasonCode, "INVALID_SEARCH");
  assert.equal(invalid.reason, "Invalid search");
  assert.equal(invalid.retryable, false);

  const unsupported = __adminOperationalReadCoreTest.providerDiagnostic({
    provider: "KAYAK sandbox",
    status: "DISABLED",
    latencyMs: 5,
    errorMessage: "unsupported_location",
    createdAt: new Date("2026-10-23T09:31:00.000Z"),
  });
  assert.equal(unsupported.reasonCode, "UNSUPPORTED_SEARCH");
  assert.equal(unsupported.reason, "Unsupported search / provider coverage");
  assert.equal(unsupported.retryable, false);
});


test("single-provider partial car results do not invent another successful provider", () => {
  const row = {
    id: "search_car_partial",
    requestId: "request_car_partial",
    userId: null,
    visitorId: null,
    type: "CAR",
    origin: "LHR",
    destination: "LHR",
    checkIn: null,
    checkOut: null,
    query: {},
    resultCount: 3,
    latencyMs: 1400,
    status: "PARTIAL",
    createdAt: new Date("2026-10-23T09:40:00.000Z"),
    visitor: null,
    journeyEvents: [],
  } as never;
  const providers = [{
    provider: "KAYAK sandbox",
    status: "FAILED" as const,
    reasonCode: "UPSTREAM_UNAVAILABLE",
    reason: "Upstream unavailable",
    retryable: true,
    latencyMs: 1300,
    observedAt: "2026-10-23T09:40:00.000Z",
  }];

  const diagnostic = __adminOperationalReadCoreTest.exactSearchDiagnostic(row, providers);
  assert.equal(diagnostic.outcome, "PARTIAL");
  assert.equal(diagnostic.reasonCode, "PROVIDER_PARTIAL_FAILURE");
  assert.equal(diagnostic.reason, "KAYAK sandbox did not complete successfully, but partial results were returned.");
  assert.equal(diagnostic.reason.includes("another provider"), false);
});

test("provider count is based only on exact execution evidence, deduplicated by provider", () => {
  const { exactProviderSummary } = __adminOperationalReadCoreTest;
  assert.equal(exactProviderSummary([]), null);
  assert.deepEqual(exactProviderSummary([
    { provider: "Duffel", status: "SUCCESS" },
    { provider: "duffel", status: "FAILED" },
    { provider: "KAYAK sandbox", status: "DISABLED" },
  ]), { total: 2, successful: 0, failed: 1, degraded: 0, disabled: 1 });
});

test("provider log mapping rejects other services, environments and request IDs", () => {
  const { correlatedProviderLogs } = __adminOperationalReadCoreTest;
  const timestamp = new Date("2026-10-23T10:00:00.000Z");
  const rows = [{ requestId: "request-A", type: "FLIGHT", createdAt: timestamp }] as never;
  const candidate = (requestId: string, service: string, environment: string, at = timestamp) => ({
    provider: "Duffel", status: "SUCCESS" as const, service,
    metadata: { requestId, environment }, createdAt: at,
  });
  const mapped = correlatedProviderLogs(rows, [
    candidate("request-A", "flight-search", "staging"),
    candidate("request-B", "flight-search", "staging"),
    candidate("request-A", "hotel-search", "staging"),
    candidate("request-A", "flight-search", "production"),
  ], "staging");
  assert.equal(mapped.get("request-A")?.length, 1);
  assert.equal(mapped.get("request-B"), undefined);
});

test("progressive hotel telemetry uses trackId only with progressive flag and matching environment", () => {
  const { correlatedProviderLogs } = __adminOperationalReadCoreTest;
  const rows = [{ requestId: "track-1", type: "HOTEL", createdAt: new Date("2026-10-23T10:00:00Z") }] as never;
  const log = (metadata: Record<string, string | boolean>, service = "hotel-search") => ({
    provider: "KAYAK sandbox", status: "SUCCESS" as const, service, metadata, createdAt: new Date("2026-10-23T10:01:00Z"),
  });
  const result = correlatedProviderLogs(rows, [
    log({ trackId: "track-1", progressive: true, environment: "staging" }),
    log({ trackId: "track-1", environment: "staging" }),
    log({ trackId: "track-1", progressive: true, environment: "production" }),
    log({ requestId: "track-1", environment: "staging" }, "flight-search"),
  ], "staging");
  assert.equal(result.get("track-1")?.length, 1);
  assert.equal(result.get("track-1")?.[0].provider, "KAYAK sandbox");
});

test("provider filter SQL uses exact correlated request IDs before cursor and summary", () => {
  const scope = {
    environment: "staging", provider: "Duffel", identity: "all",
    userId: null, visitorId: null, status: null, product: null,
    from: null, to: null,
  } as never;
  const sql = __adminOperationalReadCoreTest.exactProviderFilteredSearchSql(scope);
  assert.match(sql.sql, /EXISTS/);
  assert.match(sql.sql, /"countAsSearch" = TRUE/, "provider-filtered totals exclude historical nearby-date children");
  assert.match(sql.sql, /"requestId"/);
  assert.match(sql.sql, /'trackId'/);
  assert.match(sql.sql, /lower/);
  assert.equal(sql.values.includes("Duffel"), true);
  const page = __adminOperationalReadCoreTest.exactProviderFilteredSearchSql(scope, { at: "2026-10-23T10:00:00Z", id: "search-1" });
  assert.match(page.sql, /"createdAt"/);
  assert.equal(page.values.includes("search-1"), true);
});

test("search monitor provider lookup uses bounded set-based SQL instead of many JSON OR predicates", () => {
  const sql = __adminOperationalReadCoreTest.providerLogsForPageSql(
    ["request-1", "request-2", "request-1"], ["flight-search", "hotel-search"], "staging",
  );
  assert.match(sql.sql, /"ApiProviderLog"/);
  assert.match(sql.sql, /'requestId'/);
  assert.match(sql.sql, /'trackId'/);
  assert.match(sql.sql, /LIMIT 2001/);
  assert.equal(sql.values.filter(value => value === "request-1").length, 2);
  assert.equal(sql.values.includes("staging"), true);
});

test("hotel display currency changes cannot restart inventory searches", () => {
  const client = readFileSync("src/components/results/HotelResultsClient.tsx", "utf8");
  assert.match(client, /const displayCurrencyRef = useRef\(selectedOption\.currency\)/);
  assert.match(client, /displayCurrencyRef\.current = selectedOption\.currency/);
  assert.match(client, /body: JSON\.stringify\(\{ \.\.\.body, currency: displayCurrencyRef\.current \}\)/);
  assert.doesNotMatch(client, /\[searchInput, selectedOption\.currency\]/);
  assert.match(client, /sort: searchInput\.sort \|\| "cheapest",\s*\}\),\s*\[searchInput\]/);
});

test("search detail identifies the searcher without guessing from guest IDs", () => {
  const page = readFileSync("src/app/admin/searches/[id]/page.tsx", "utf8");
  assert.match(page, /Searched by[\s\S]*?<AdminRecordedIdentity identity=\{search\.identity\}/);
  assert.match(page, /searchActivityIdentityLabels\[identityKind\]/);
  assert.doesNotMatch(page, /Unidentified visitor|Unattributed/);
  assert.doesNotMatch(page, /label="Operational session ID"/);
});

const operationalSession = "38d77b62-f43d-40d5-9597-a6ff76f02c28";
const originalSearchRequest = "6dd45e11-7e92-4381-a4ac-a681541808da";

test("Search Activity links only an exact guest session with no other attached identity", async () => {
  const base = {
    id: "guest-search-123", requestId: null, userId: null,
    type: "HOTEL", origin: null, destination: "Bangkok",
    checkIn: null, checkOut: null, resultCount: 1, latencyMs: 420, status: "SUCCESS",
    createdAt: new Date("2026-11-23T16:07:58.632Z"), journeyEvents: [],
  };
  const fixtures = [
    { visitorId: null, visitor: null, environment: "staging", session: operationalSession, linked: true },
    { visitorId: null, visitor: null, environment: "staging", session: " " + operationalSession, linked: false },
    { visitorId: null, visitor: null, environment: "production", session: operationalSession, linked: false },
    {
      visitorId: "withdrawn-visitor",
      visitor: { consentStatus: "WITHDRAWN", trackingDisabledAt: null },
      environment: "staging", session: operationalSession, linked: false,
    },
  ];
  for (const { visitorId, visitor, environment, session, linked } of fixtures) {
    const row = { ...base, visitorId, visitor, query: { environment, operationalSessionId: session } };
    const service = createAdminOperationalReadService({
      authorize: async () => true,
      environment: () => "staging",
      database: () => ({ searchHistory: { findFirst: async () => row } }) as never,
    });
    const result = await service.searchActivity.detail(row.id, new URLSearchParams({ environment }));
    assert.equal(result.status, "ok");
    if (result.status !== "ok") return;
    assert.deepEqual(result.data.identity, { kind: "guest", userId: null, visitorId: null,
      ...(session === operationalSession && visitorId === null ? { guestId: operationalSession } : {}),
      ...(linked ? { activity: { kind: "guest", id: operationalSession } } : {}),
    });
    assert.deepEqual(result.data.searcher.activity, linked ? { kind: "operationalGuest", id: operationalSession } : null);
  }
});

test("Search Activity preserves original guest identity and links only an exclusively owned account", async () => {
  const userId = "user_owner";
  const visitorId = "visitor_owner";
  const base = {
    id: "historic-search", visitorId, requestId: null, type: "CAR", origin: "LAX", destination: null,
    checkIn: null, checkOut: null, resultCount: 1, latencyMs: 420, status: "SUCCESS",
    query: { environment: "staging", operationalSessionId: operationalSession },
    createdAt: new Date("2026-11-23T16:07:58.632Z"), journeyEvents: [],
  };
  const eligible = { consentStatus: "GRANTED", trackingDisabledAt: null };
  const userActivity = { kind: "user", id: userId };
  for (const fixture of [
    { userId: null, visitor: { ...eligible, currentUserId: null, identityLinks: [] }, expectedVisitor: visitorId, activity: { kind: "guest", id: visitorId } },
    { userId: null, visitor: { ...eligible, currentUserId: userId, identityLinks: [{ userId }] }, expectedVisitor: visitorId, activity: userActivity },
    { userId: null, visitor: { ...eligible, currentUserId: userId, identityLinks: [{ userId }, { userId: "other_user" }] }, expectedVisitor: visitorId, activity: undefined },
    { userId, visitor: { ...eligible, currentUserId: "other_user", identityLinks: [{ userId: "other_user" }] }, expectedVisitor: null, activity: userActivity },
    { userId, visitor: { ...eligible, currentUserId: userId, identityLinks: [{ userId }] }, expectedVisitor: visitorId, activity: userActivity },
    { userId, visitor: { ...eligible, trackingDisabledAt: new Date(), currentUserId: userId, identityLinks: [{ userId }] }, expectedVisitor: null, activity: userActivity },
  ]) {
    const row = { ...base, userId: fixture.userId, visitor: fixture.visitor };
    const service = createAdminOperationalReadService({
      authorize: async () => true, environment: () => "staging",
      database: () => ({
        searchHistory: { findFirst: async () => row },
        user: { findUnique: async () => ({ id: userId, name: "Recorded owner", email: "owner@example.invalid" }) },
      }) as never,
    });
    const result = await service.searchActivity.detail(row.id, new URLSearchParams());
    assert.equal(result.status, "ok");
    if (result.status !== "ok") continue;
    assert.deepEqual(result.data.identity, {
      kind: fixture.userId ? "registered" : "guest", userId: fixture.userId, visitorId: fixture.expectedVisitor,
      ...(fixture.activity ? { activity: fixture.activity } : {}),
    });
    assert.equal(result.data.searcher.name, fixture.userId ? "Recorded owner" : null);
  }
});

test("operational guest evidence is a valid server-issued session ID, not arbitrary metadata", () => {
  assert.equal(handoffOperationalSessionId({ operationalSessionId: operationalSession }), operationalSession);
  for (const value of [null, {}, [], { operationalSessionId: "" }, { operationalSessionId: "guest" },
    { operationalSessionId: "aaaaaaaa-aaaa-1aaa-8aaa-aaaaaaaaaaaa" }, { operationalSessionId: 123 },
    { operationalSessionId: operationalSession.toUpperCase() }]) {
    assert.equal(handoffOperationalSessionId(value as never), null);
  }
});

test("handoff SQL uses identical source, identity and verified search evidence before keyset pagination", () => {
  const scope: AdminHandoffScope = {
    environment: "staging", identity: "guest", userId: null, visitorId: null,
    product: "FLIGHT", provider: "KAYAK sandbox", correlation: "exact",
    sourcePage: "/flight_details", from: "2026-11-16T00:00:00.000Z", to: "2026-11-18T00:00:00.000Z",
  };
  const page = handoffEvidenceListSql(scope, { at: "2026-11-17T00:00:00.000Z", id: "redirect_00001" }, 50);
  assert.match(page.sql, /FROM "RedirectLog" r/);
  assert.match(page.sql, /"SearchHistory" s/);
  assert.match(page.sql, /"JourneyEvent" e/);
  assert.match(page.sql, /s\."requestId" = r\."metadata"->>'requestId'/);
  assert.match(page.sql, /s\."query"->>'environment' = r\."metadata"->>'environment'/);
  assert.match(page.sql, /s\."type"::text = r\."type"::text/);
  assert.match(page.sql, /s\."userId" IS NOT DISTINCT FROM r\."userId"/);
  assert.match(page.sql, /s\."visitorId" IS NOT DISTINCT FROM r\."visitorId"/);
  assert.match(page.sql, /s\."query"->>'operationalSessionId' = r\."metadata"->>'operationalSessionId'/);
  assert.match(page.sql, /"consentStatus"::text = 'GRANTED'/);
  assert.match(page.sql, /correlation\."searchHistoryId" IS NOT NULL/);
  assert.match(page.sql, /ORDER BY r\."createdAt" DESC, r\."id" DESC/);
  assert.match(page.sql, /LIMIT/);
  for (const value of ["staging", "FLIGHT", "KAYAK sandbox", "/flight_details", "redirect_00001", 51]) {
    assert.ok(page.values.includes(value), "scope value is always parameterized");
  }
  assert.match(handoffEvidenceDetailSql("redirect_00001", "staging").sql, /correlation\."searchHistoryId"/);

  const guest = handoffEvidenceListSql({ ...scope, correlation: null, product: null }, null, 50);
  assert.match(guest.sql, /r\."userId" IS NULL AND/);
  assert.match(guest.sql, /r\."metadata"->>'operationalSessionId' ~/);
  const unknown = handoffEvidenceListSql({ ...scope, identity: "unattributed", correlation: "unavailable" }, null, 50);
  assert.match(unknown.sql, /AND NOT/);
  assert.match(unknown.sql, /COALESCE\(/, "missing operational IDs count as Unattributed, not SQL NULL");
  assert.match(unknown.sql, /correlation\."searchHistoryId" IS NULL/);
  const registered = handoffEvidenceListSql({ ...scope, identity: "registered", userId: "user_123", correlation: null }, null, 50);
  assert.match(registered.sql, /"VisitorIdentityLink"/);
  assert.ok(registered.values.includes("user_123"));
  const explicitVisitor = handoffEvidenceListSql({ ...scope, identity: "guest", visitorId: "visitor_123" }, null, 50);
  assert.ok(explicitVisitor.values.includes("visitor_123"));
});

test("Provider Handoffs list and details agree on consent-independent guest identity and exact search", async () => {
  const redirectId = "redirect_00001";
  const searchId = "search_000001";
  const createdAt = new Date("2026-11-17T19:40:00.000Z");
  const handoffLocation = createStoredNetworkLocationObservation({ publicIp: "9.9.9.11", countryCode: "NG", ingress: "verified-render",
    observedAt: createdAt.toISOString(), resolvedAt: "2026-11-17T19:40:00.100Z", source: "ipinfo-lite" });
  const handoff = {
    id: redirectId, userId: null, visitorId: null, visitor: null,
    type: "FLIGHT", provider: "KAYAK sandbox", route: "ABV-JNB",
    price: null, currency: "USD", sourcePage: "/flight_details",
    destinationUrl: "https://affiliates.kayak.com/private?token=secret",
    metadata: { environment: "staging", operationalSessionId: operationalSession, requestId: originalSearchRequest,
      networkLocation: handoffLocation },
    createdAt, journeyEvents: [{ searchHistoryId: "contradictory-raw-search" }],
  };
  let listQuery: { sql: string; values: unknown[] } | undefined;
  let detailQuery: { sql: string; values: unknown[] } | undefined;
  const service = createAdminOperationalReadService({
    authorize: async () => true,
    environment: () => "staging",
    database: () => ({
      $queryRaw: async (query: { sql: string; values: unknown[] }) => {
        if (query.sql.includes('SELECT r."id"')) {
          listQuery = query;
          return [
            { id: redirectId, createdAt, searchHistoryId: searchId, conflictingEvidence: false, verifiedGuest: false },
            { id: "redirect_00000", createdAt: new Date(+createdAt - 1000), searchHistoryId: null, conflictingEvidence: false, verifiedGuest: false },
          ];
        }
        detailQuery = query;
        return [{ searchHistoryId: searchId, conflictingEvidence: false, verifiedGuest: false }];
      },
      redirectLog: {
        findMany: async (options: { where: { id: { in: string[] }; metadata: unknown }; select: object }) => {
          assert.deepEqual(options.where.id.in, [redirectId], "only the current page is materialized");
          assert.equal(Object.hasOwn(options.select, "journeyEvents"), false);
          return [handoff];
        },
        findFirst: async ({ select }: { select: object }) => {
          assert.equal(Object.hasOwn(select, "journeyEvents"), false);
          return handoff;
        },
      },
      searchHistory: {
        findFirst: async ({ where }: { where: { id: string; query: unknown } }) => {
          assert.equal(where.id, searchId);
          assert.deepEqual(where.query, { path: ["environment"], equals: "staging" });
          return { id: searchId, query: { searchNetwork: { countryCode: "CA", ipAddress: "2606:4700:4700::1111" } } };
        },
      },
    }) as never,
  });
  const list = await service.handoffs.list(new URLSearchParams("limit=1&identity=guest&correlation=exact"));
  assert.equal(list.status, "ok");
  if (list.status !== "ok") return;
  assert.equal(list.data.items.length, 1);
  assert.ok(list.data.nextCursor, "keyset pagination retains more eligible rows");
  const item = list.data.items[0];
  assert.equal(item.identity.kind, "guest");
  assert.equal(item.identity.userId, null);
  assert.equal(item.identity.visitorId, null);
  assert.deepEqual(item.searchCorrelation, { kind: "exact", searchHistoryId: searchId });
  assert.equal(item.destinationDomain, "affiliates.kayak.com");
  assert.equal(item.sourcePage, "/flight_details");
  assert.equal(item.identity.guestId, operationalSession);
  assert.ok(!Object.hasOwn(item, "location"));
  assert.ok(!Object.hasOwn(item, "associatedSearchLocation"));
  assert.deepEqual(item.identity.activity, { kind: "guest", id: operationalSession });
  assert.ok(!JSON.stringify(item).includes(originalSearchRequest), "handoff request IDs are not displayed");
  assert.ok(!JSON.stringify(item).includes("token=secret"), "the referral URL is redacted");
  assert.ok(listQuery?.sql.includes('correlation."searchHistoryId" IS NOT NULL'));

  const detail = await service.handoffs.detail(redirectId, new URLSearchParams("environment=staging"));
  assert.equal(detail.status, "ok");
  if (detail.status !== "ok") return;
  assert.deepEqual(detail.data.identity, item.identity);
  assert.deepEqual(detail.data.searchCorrelation, item.searchCorrelation);
  assert.deepEqual(detail.data.location, readNetworkLocationObservation(handoffLocation));
  assert.deepEqual(detail.data.ipReference, { kind: "handoff", id: redirectId, environment: "staging", observedAt: createdAt.toISOString() });
  assert.deepEqual(detail.data.associatedSearchLocation, { countryCode: "CA", observation: null,
    ipReference: { kind: "search", id: searchId, environment: "staging", observedAt: null } });
  assert.doesNotMatch(JSON.stringify(detail), /2606:4700:4700::1111|9\.9\.9\.11/);
  assert.ok(detailQuery?.values.includes(redirectId));
  assert.ok(detailQuery?.values.includes("staging"));
});

test("unverified and withdrawn handoff visitors never gain fabricated identities or search links", () => {
  const row = {
    id: "redirect_00002", userId: null, visitorId: null, visitor: null,
    type: "HOTEL", provider: "KAYAK sandbox", route: "10 Canal",
    price: null, currency: "USD", sourcePage: "/hotel_details",
    destinationUrl: "https://affiliates.kayak.com/book?secret=1",
    metadata: { environment: "staging", operationalSessionId: "not-a-verified-session" },
    createdAt: new Date("2026-11-17T19:40:00.000Z"),
    journeyEvents: [{ searchHistoryId: "rejected-raw-search" }],
  };
  const { handoffDto } = __adminOperationalReadCoreTest;
  const unknown = handoffDto(row as never, "staging", undefined);
  assert.equal(unknown.identity.kind, "unattributed");
  assert.deepEqual(unknown.searchCorrelation, { kind: "unavailable", searchHistoryId: null, reason: "missing_search_reference" });
  assert.equal(unknown.sourcePage, "/hotel_details");
  const realGuest = handoffDto({
    ...row, metadata: { environment: "staging", operationalSessionId: operationalSession },
  } as never, "staging", undefined);
  assert.equal(realGuest.identity.kind, "guest");
  assert.equal(realGuest.searchCorrelation.kind, "unavailable", "identity alone cannot prove a search link");
  const withdrawn = handoffDto({
    ...row, visitorId: "former-visitor", visitor: { consentStatus: "WITHDRAWN", trackingDisabledAt: new Date() },
  } as never, "staging", undefined);
  assert.equal(withdrawn.identity.kind, "unattributed");
  assert.equal(withdrawn.identity.visitorId, null);
  const registered = handoffDto({ ...row, userId: "registered-account", sourcePage: "/hotels/details/private-reference?token=secret#account" } as never,
    "staging", { searchHistoryId: "search-verified", conflictingEvidence: false, verifiedGuest: false });
  assert.equal(registered.identity.kind, "registered");
  assert.equal(registered.sourcePage, "/hotels/details");
  assert.deepEqual(registered.searchCorrelation, { kind: "exact", searchHistoryId: "search-verified" });
  const redacted = handoffDto({ ...row, sourcePage: "/account/private-reference" } as never, "staging",
    { searchHistoryId: "search-verified", conflictingEvidence: false, verifiedGuest: false });
  assert.equal(redacted.sourcePage, null);
  assert.deepEqual(redacted.searchCorrelation, registered.searchCorrelation);
});

test("handoff read uses verified guest origin and the actual web device observation", () => {
  const { handoffDto } = __adminOperationalReadCoreTest;
  const replacementId = "21a45356-3118-4851-9bba-6f740cbda000";
  const row = {
    id: "redirect-origin", userId: null, visitorId: null, visitor: null,
    type: "HOTEL", provider: "Example provider", route: null, price: null, currency: "USD", sourcePage: "/hotel_details",
    destinationUrl: "https://partner.example?token=private-url", createdAt: new Date("2026-12-05T19:40:00.000Z"),
    metadata: { environment: "staging", applicationSource: "WEB", operationalSessionId: replacementId,
      handoffDevice: { version: 1, platform: "mobile" } },
  };
  const evidence = { searchHistoryId: "verified-search", conflictingEvidence: false, verifiedGuest: true,
    originatingGuestSessionId: operationalSession };
  const handoff = handoffDto(row as never, "staging", evidence, true);
  assert.equal(handoff.identity.guestId, operationalSession);
  assert.deepEqual(handoff.identity.activity, { kind: "guest", id: operationalSession });
  assert.equal(handoff.webPlatform, "mobile");
  assert.doesNotMatch(JSON.stringify(handoff), /6f740cbda000|private-url/);
  const withVisitor = { ...row, visitorId: "observed-visitor", visitor: { consentStatus: "GRANTED", trackingDisabledAt: null, currentUserId: null, identityLinks: [] } };
  assert.deepEqual(handoffDto(withVisitor as never, "staging", evidence, true).identity, handoff.identity);
  const pending = handoffDto(withVisitor as never, "staging", { searchHistoryId: null, conflictingEvidence: false, verifiedGuest: false,
    suppressObservedGuest: true }, true);
  assert.deepEqual(pending.identity, { kind: "unattributed", userId: null, visitorId: null });
  const retained = handoffDto(withVisitor as never, "staging", { ...evidence, originatingGuestSessionId: null }, true);
  assert.deepEqual(retained.identity.activity, { kind: "guest", id: "observed-visitor" });
  assert.equal(handoffDto(row as never, "staging", evidence).identity.activity, undefined);
  const conflicting = handoffDto(row as never, "staging", { ...evidence, searchHistoryId: null, conflictingEvidence: true,
    verifiedGuest: false, suppressObservedGuest: true }, true);
  assert.deepEqual(conflicting.identity, { kind: "unattributed", userId: null, visitorId: null });
  assert.deepEqual(conflicting.searchCorrelation, { kind: "unavailable", searchHistoryId: null, reason: "conflicting_evidence" });
  const generic = handoffDto({ ...row, metadata: { ...row.metadata, handoffDevice: { version: "1", platform: "mobile" } } } as never,
    "staging", evidence, true);
  assert.equal(generic.webPlatform, undefined);
});

test("handoff diagnostics expose only evidence-backed reasons and suppress them when verified", () => {
  const { handoffDto } = __adminOperationalReadCoreTest;
  const row = {
    id: "redirect-diagnostic", userId: null, visitorId: null, visitor: null,
    type: "FLIGHT", provider: "Example provider", route: null, price: null, currency: "USD", sourcePage: "unknown",
    destinationUrl: "https://partner.example?token=private-url", createdAt: new Date("2026-11-30T19:40:00.000Z"),
  };
  for (const [metadata, conflictingEvidence, reason] of [
    [{ environment: "staging", correlationReason: "identity_mismatch" }, false, "identity_mismatch"],
    [{ environment: "staging", correlationReason: "expired_result_reference" }, false, "expired_result_reference"],
    [{ environment: "staging", correlationReason: "search_persistence_pending" }, false, "search_record_unavailable"],
    [{ environment: "staging", correlationReason: "raw DB error private-data", requestId: "unrecognized" }, false, "unknown"],
    [{ environment: "staging", verifiedSearchResult: { value: "private-data" }, correlationReason: "search_persistence_pending" }, true, "conflicting_evidence"],
  ] as const) {
    const result = handoffDto({ ...row, metadata } as never, "staging", { searchHistoryId: null, conflictingEvidence, verifiedGuest: false });
    assert.deepEqual(result.searchCorrelation, { kind: "unavailable", searchHistoryId: null, reason });
    assert.doesNotMatch(JSON.stringify(result), /private-data|private-url|unrecognized/);
  }
  const recent = handoffDto({ ...row, createdAt: new Date(), metadata: { correlationReason: "search_persistence_pending" } } as never,
    "staging", { searchHistoryId: null, conflictingEvidence: false, verifiedGuest: false });
  assert.deepEqual(recent.searchCorrelation, { kind: "unavailable", searchHistoryId: null, reason: "search_persistence_pending" });
  const linked = handoffDto({ ...row, metadata: { correlationReason: "search_persistence_pending" } } as never,
    "staging", { searchHistoryId: "verified-after-search-write", conflictingEvidence: false, verifiedGuest: false });
  assert.deepEqual(linked.searchCorrelation, { kind: "exact", searchHistoryId: "verified-after-search-write" });
});

test("unfiltered Search Activity lists and totals exclude reconciled nearby-date child rows", () => {
  const where = __adminOperationalReadCoreTest.searchWhere({
    environment: "staging", identity: "all", product: null, status: null,
    applicationSource: null, provider: null, userId: null, visitorId: null,
    from: null, to: null,
  } as never);
  assert.equal(where.countAsSearch, true);
});

test("package component filters are accepted only in the Packages scope", () => {
  const params = new URLSearchParams("product=PACKAGE&packageMode=hotel-car&packageComponent=hotel&packageOutcome=empty");
  const result = parseAdminSearchActivityQuery(params, "staging");
  assert.equal(result.status, "ok");
  if (result.status !== "ok") return;
  assert.equal(result.data.scope.packageMode, "hotel-car");
  assert.equal(result.data.scope.packageComponent, "hotel");
  assert.equal(result.data.scope.packageOutcome, "empty");
  params.set("product", "HOTEL");
  assert.equal(parseAdminSearchActivityQuery(params, "staging").status, "invalid");
  params.set("product", "PACKAGE");
  params.set("packageOutcome", "invented");
  assert.equal(parseAdminSearchActivityQuery(params, "staging").status, "invalid");
});

test("package insights count parent searches and limit provider evidence to the requested provider", async () => {
  const queries: Array<{ sql: string; values: unknown[] }> = [];
  const service = createAdminOperationalReadService({
    authorize: async () => true,
    environment: () => "staging",
    database: () => ({
      $queryRaw: async (query: (typeof queries)[number]) => {
        queries.push(query);
        if (query.sql.includes("package_counts")) return [{ mode: "hotel-car", outcome: "empty", count: BigInt(1) }];
        return [];
      },
    }) as never,
  });
  const result = await service.packageInsights(new URLSearchParams("product=PACKAGE&packageOutcome=empty&provider=KAYAK"));
  assert.equal(result.status, "ok");
  if (result.status !== "ok") return;
  assert.deepEqual(result.data.packages, [{ mode: "hotel-car", outcome: "empty", count: 1 }]);
  assert.equal(queries.length, 3);
  for (const query of queries) {
    assert.match(query.sql, /"countAsSearch" = TRUE/);
    assert.ok(query.values.includes("PACKAGE"));
    assert.ok(query.values.includes("empty"));
    assert.ok(query.values.includes("staging"));
  }
  assert.match(queries[1].sql, /lower\(evidence->>'provider'\)/);
  assert.match(queries[2].sql, /GROUP BY s\."id"/);
});
