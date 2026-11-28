import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { createPackageSearchHandler } from "@/lib/deals/packageSearchHandler";
import { attachOperationalSearchSession, operationalSessionMetadata, prepareOperationalSearchSession, type PreparedOperationalSession } from "@/lib/operationalSearchSession";
import { withOperationalGuestDevice } from "@/lib/operationalGuestDeviceObservation";
import { resolveSearchRequestId } from "@/lib/search-journey";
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

function fixture({ bot = false, visitorId = null, userId = null }: { bot?: boolean; visitorId?: string | null; userId?: string | null } = {}) {
  const deferred: Array<() => Promise<unknown>> = [];
  const recorded: Array<Record<string, unknown>> = [];
  let providerCalls = 0, verificationCalls = 0, rateCalls = 0;
  const modules: Record<string, unknown> = {
    "@/lib/deals/dealsSearchParams": {
      getIncludedProducts: () => ({ hotel: true, flight: true }),
      parseDealsSearchParams: (params: URLSearchParams) => ({
        mode: "hotel-flight", flightOriginCode: "LOS", flightDestinationCode: "LHR", sharedDestination: params.get("sharedDestination"),
      }),
      validateDealsSearch: () => ({}),
    },
    "@/services/travel/packageOrchestrator": {
      searchPackage: async () => {
        providerCalls++;
        return {
          status: "success", mode: "hotel-flight", query: { mode: "hotel-flight" },
          components: { flight: { status: "success", results: [1, 2] },
            hotel: { status: "success", results: [3] } },
          packageOffers: [],
        };
      },
    },
    "@/lib/feature-controls/service": { isFeatureEnabled: async () => true },
    "@/lib/rate-limit": {
      checkRateLimit: () => { rateCalls++; return { allowed: true }; },
      getClientIp: () => "203.0.113.1",
    },
    "@/lib/botSecurity": { withBotSearch: async (_: Request, run: (value: unknown) => unknown) => {
      verificationCalls++;
      return run(bot ? { crawler: { name: "GOOGLEBOT", evidence: "VERIFIED_DNS" }, requestId: "bot-package",
        reserve: async () => null, outcome: () => undefined } : undefined);
    } },
    "@/lib/searchCrawlerGate": {
      searchCrawlerMetadata: (crawler: { name: string; evidence: string } | null) => crawler ? ({
        identifiedCrawler: crawler.name, crawlerEvidence: crawler.evidence,
        ...(crawler.evidence === "VERIFIED_DNS" ? { verifiedCrawler: crawler.name } : {}),
      }) : {},
    },
    "next/server": { after: (callback: () => Promise<unknown>) => deferred.push(callback) },
    "@/lib/operationalSearchSession": {
      attachOperationalSearchSession, operationalSessionMetadata,
      prepareOperationalSearchSession: (request: Request) => prepareOperationalSearchSession(request, Date.now(), "staging"),
    },
    "@/lib/operationalGuestDeviceObservation": { withOperationalGuestDevice },
    "@/lib/search-journey": { resolveSearchRequestId },
    "@/services/requestActivityIdentity": {
      resolveRequestActivityIdentity: async (_: Request, _dependencies: unknown, session?: PreparedOperationalSession) => {
        assert.ok(!bot, "bots are never resolved as a customer");
        const applicationSource = session?.transport === "web" ? "WEB" : session?.reference.nativePlatform?.toUpperCase() ?? "UNKNOWN";
        return { userId, visitorId, applicationSource };
      },
    },
    "@/services/operationalActivityService": { logSearchHistory: async (value: Record<string, unknown>) => {
      recorded.push(value);
    } },
  };
  const compiled = ts.transpileModule(readFileSync("src/lib/deals/packageSearchHandler.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports: { POST?: (request: Request) => Promise<Response> } = {};
  runInNewContext(compiled, {
    exports, Response, URL, URLSearchParams, crypto, performance, require: (name: string) => {
      assert.ok(name in modules, name);
      return modules[name];
    },
  });
  return { post: exports.POST!, deferred, recorded, counts: () => ({ providerCalls, verificationCalls, rateCalls }) };
}

test("verified bot package search executes and records one BOT parent search", async () => {
  const {post, deferred, recorded, counts} = fixture({bot: true});
  const response = await post(new Request("https://staging.kurioticket.com/api/packages/search", {
    method: "POST", headers: { "user-agent": "Googlebot/2.1" },
    body: JSON.stringify({ mode: "hotel-flight" }),
  }));
  assert.equal(response.status, 200);
  assert.deepEqual(counts(), {providerCalls: 1, verificationCalls: 1, rateCalls: 0});
  assert.equal(recorded.length, 0, "history is deferred until after the response");
  assert.equal(deferred.length, 1);
  await deferred[0]();
  assert.equal(recorded.length, 1, "one package search, not component count");
  assert.equal(recorded[0].applicationSource, "BOT");
  assert.equal(recorded[0].type, "PACKAGE");
  assert.equal(recorded[0].resultCount, 3);
  assert.deepEqual(JSON.parse(JSON.stringify(recorded[0].query)), {
    mode: "hotel-flight", identifiedCrawler: "GOOGLEBOT", crawlerEvidence: "VERIFIED_DNS", verifiedCrawler: "GOOGLEBOT", searchPurpose: "package",
  });
});

test("package search preserves one operational parent and verified registered or consented ownership across transports", async () => {
  const origin = "https://staging.kurioticket.com";
  const previousSecret = process.env.AUTH_SECRET;
  const previousPublicUrl = process.env.NEXT_PUBLIC_APP_URL;
  process.env.AUTH_SECRET = "test-only-operational-search-credential-signing-key";
  process.env.NEXT_PUBLIC_APP_URL = origin;
  try {
    for (const [transport, userId, visitorId] of [
      ["WEB", "account-id", null], ["WEB", null, null], ["IOS", null, "consented-visitor"], ["ANDROID", null, null],
    ] as const) {
      const {post, deferred, recorded} = fixture({ userId, visitorId });
      const requestId = crypto.randomUUID();
      const response = await post(new Request(`${origin}/api/packages/search`, { method: "POST", headers: {
        "x-search-request-id": requestId,
        ...(transport === "WEB" ? { origin, "sec-fetch-site": "same-origin" }
          : { "x-mobile-platform": transport.toLowerCase(), "x-kt-search-protocol": "v2" }),
      }, body: JSON.stringify({ mode: "hotel-flight", sharedDestination: "arbitrary-freeform-package-text" }) }));
      assert.equal(response.status, 200);
      const cookie = response.headers.get("set-cookie");
      const header = response.headers.get("x-kt-search-session");
      assert.match(transport === "WEB" ? cookie ?? "" : header ?? "", transport === "WEB" ? /^kt_search_session=v1\./ : /^v2\./);
      assert.equal(response.headers.get("cache-control"), "private, no-store");
      assert.equal(recorded.length, 0);
      assert.equal(deferred.length, 1);
      await deferred[0]();
      assert.equal(recorded.length, 1);
      const [record] = recorded;
      assert.equal(record.requestId, requestId);
      assert.equal(record.applicationSource, transport);
      assert.equal(record.userId, userId);
      assert.equal(record.visitorId, visitorId);
      assert.equal(record.type, "PACKAGE");
      assert.equal(record.origin, "LOS");
      assert.equal(record.destination, "LHR");
      assert.equal(record.resultCount, 3);
      const credential = header ?? cookie!.split(";", 1)[0].split("=", 2)[1];
      assert.equal((record.query as Record<string, unknown>).operationalSessionId, credential.split(".")[1]);
      assert.doesNotMatch(JSON.stringify(record), /v[12]\.[a-f0-9-]{36}\.|searchNetwork|ipAddress|arbitrary-freeform-package-text/);
    }
  } finally {
    if (previousSecret === undefined) delete process.env.AUTH_SECRET; else process.env.AUTH_SECRET = previousSecret;
    if (previousPublicUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL; else process.env.NEXT_PUBLIC_APP_URL = previousPublicUrl;
  }
});
