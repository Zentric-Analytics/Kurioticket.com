import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { publicVisitorIp } from "@/lib/geo/ipinfo";
import * as references from "@/lib/adminNetworkIpReference";
import * as network from "@/lib/networkLocationObservation";
import * as searchNetwork from "@/lib/searchNetworkObservation";
import { optionalAnalyticsPurpose } from "@/lib/activityTrackingContract";
import { adminLiveGuestReference } from "@/lib/adminLiveGuestReference";
import { onlinePresenceWindowSeconds } from "@/lib/onlinePresence";
import { pageViewInfo } from "@/lib/pageViewCatalog";
import { presenceLocationRetentionMs, readStoredPresenceNetworkLocation } from "@/lib/presenceNetworkLocation";
import * as contract from "@/services/adminOperationalReadContract";
import { adminOperationalReadResponse } from "@/services/adminOperationalReadHttp";

function harness() {
  const env = { ADMIN_SEARCH_IP_REVEAL_ENABLED: "true", ADMIN_SEARCH_IP_INVESTIGATOR_USER_IDS: "fixture-investigator" };
  const state = { authenticated: true, canAudit: true, searched: 0, ipAddress: "2606:4700:4700::1111" };
  const audit: Array<Record<string, unknown>> = [];
  const origin = "https://location-fixture.example";
  const observedAt = new Date(Date.now() - 1_000);
  const secret = "server-owned-presence-fixture-secret-32";
  const sourceId = "a".repeat(64);
  const liveReference = adminLiveGuestReference("staging", sourceId, secret)!;
  const available = { consent: true, liveGuest: true, exactStage: true, liveScope: "guest", candidateCount: 1,
    liveExpiry: new Date(), accountObservation: observedAt.toISOString(), legacySearchCounted: true,
    travelVisitorId: "exact-consented-guest" as string | null, travelUserId: null as string | null };
  const travelOwner = () => ({ visitorId: available.travelVisitorId, userId: available.travelUserId });
  const observation = () => ({ version: 2, countryCode: null, observedAt: observedAt.toISOString(), resolvedAt: null,
    source: null, ingress: "authenticated-edge", publicIp: state.ipAddress });
  const scopeReads: Record<string, unknown>[] = [];
  const database = {
    $transaction: async <T>(work: (store: unknown) => Promise<T>) => work(database),
    searchHistory: { findFirst: async (query: { where: { id: string; query: unknown } }) => {
      state.searched++;
      assert.equal(JSON.stringify(query.where.query), JSON.stringify({ path: ["environment"], equals: "staging" }));
      if (query.where.id === "fixture-package") return { type: "PACKAGE", ...travelOwner(), query: {
        packageComponents: { hotel: { observedAtMs: +observedAt, requestId: "fixture-component" } },
        packageStageLocations: { hotel: { componentObservedAtMs: +observedAt,
          componentRequestId: available.exactStage ? "fixture-component" : "another-component", observation: observation() } },
      } };
      if (query.where.id === "fixture-modern-search") return { ...travelOwner(), countAsSearch: true, query: {
        networkLocation: observation(), searchNetwork: { ipAddress: "8.8.4.4" },
      } };
      return query.where.id === "fixture-search" ? { countAsSearch: available.legacySearchCounted,
        query: { searchNetwork: { ipAddress: state.ipAddress } } } : null;
    } },
    accountSession: { findFirst: async (query: { where: { id: string; networkLocationObservedAt: Date } }) => {
      scopeReads.push(query.where);
      return query.where.id === "exact-session" && query.where.networkLocationObservedAt.toISOString() === available.accountObservation
        ? { networkLocation: observation(), networkLocationObservedAt: observedAt, createdAt: new Date(+observedAt - 5_000) } : null;
    } },
    analyticsEvent: { findFirst: async (query: { where: Record<string, unknown> }) => {
      scopeReads.push(query.where);
      return query.where.id === "fixture-page" ? { visitorId: "exact-consented-guest", createdAt: observedAt, metadata: {
        pageKey: "home", transport: "native", interface: "customer", originalIdentity: "guest",
        recordPurpose: optionalAnalyticsPurpose, guestAccess: { version: 1, networkLocation: observation() },
      } } : null;
    } },
    redirectLog: { findFirst: async (query: { where: Record<string, unknown> }) => {
      scopeReads.push(query.where);
      return query.where.id === "fixture-handoff" ? { ...travelOwner(), metadata: { networkLocation: observation() } } : null;
    } },
    onlinePresenceSession: { findMany: async (query: { where: { accountSessionId: string | null; networkLocationObservedAt: Date;
      lastSeenAt: { gt: Date; lte: Date } } }) => {
      scopeReads.push(query.where);
      const matchesOwner = available.liveScope === "guest" ? query.where.accountSessionId === null : query.where.accountSessionId === "exact-session";
      return matchesOwner && +query.where.networkLocationObservedAt === +observedAt && +available.liveExpiry > +query.where.lastSeenAt.gt
        ? Array.from({ length: available.candidateCount }, () => ({ sourceId })) : [];
    } },
    $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      assert.ok(strings.join("?").includes('p."networkLocationHeartbeatAt" = p."lastSeenAt"'));
      assert.equal(values[1], sourceId);
      return [{ networkLocation: { scope: available.liveScope, location: observation() },
        networkLocationEpochStartedAt: observedAt, lastSeenAt: available.liveExpiry }];
    },
  };
  const modules: Record<string, unknown> = {
    "server-only": {},
    "@/lib/admin": {
      requireAdminApiSession: async () => state.authenticated
        ? { session: { user: { id: "fixture-investigator", email: "investigator@example.invalid" } } }
        : { response: Response.json({}, { status: 403 }) },
      writeAdminAuditLog: async (entry: Record<string, unknown>, store: unknown) => {
        assert.equal(store, database);
        audit.push(entry);
        return state.canAudit;
      },
    },
    "@/lib/activityTrackingContract": { optionalAnalyticsPurpose },
    "@/lib/adminLiveGuestReference": { adminLiveGuestReference },
    "@/lib/adminNetworkIpReference": references,
    "@/lib/geo/ipinfo": { publicVisitorIp },
    "@/lib/networkLocationObservation": network,
    "@/lib/onlinePresence": { onlinePresenceWindowSeconds },
    "@/lib/onlinePresenceCredential": { presenceSigningSecret: () => secret },
    "@/lib/pageViewCatalog": { pageViewInfo },
    "@/lib/presenceNetworkLocation": { presenceLocationRetentionMs, readStoredPresenceNetworkLocation,
      liveGuestNetworkEnabled: (environment: string) => environment === "staging" && available.liveGuest },
    "@/lib/prisma": { getOptionalPrisma: () => database },
    "@/lib/searchNetworkObservation": searchNetwork,
    "@/lib/stagingSafety": { getPublicEnvironment: () => "staging" },
    "@/lib/visitor-identity": { isSameOriginRequest: (request: Request) => request.headers.get("origin") === origin },
    "@/services/adminOperationalReadContract": contract,
    "@/services/adminOperationalReadHttp": { adminOperationalReadResponse },
    "@/services/visitorActivityIdentity": { lockConsentedVisitor: async (_tx: unknown, visitorId: string, userId: unknown) => {
      assert.equal(visitorId, "exact-consented-guest");
      assert.equal(userId, null);
      return available.consent;
    } },
  };
  function load(path: string) {
    const exports: Record<string, unknown> = {};
    const code = ts.transpileModule(readFileSync(path, "utf8"), { compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
    } }).outputText;
    vm.runInNewContext(code, { exports, require: (id: string) => modules[id], Date, URL, URLSearchParams, process: { env } });
    return exports;
  }
  modules["@/lib/adminNetworkIpRecords.server"] = load("src/lib/adminNetworkIpRecords.server.ts");
  modules["@/lib/adminSearchIpAccess.server"] = load("src/lib/adminSearchIpAccess.server.ts");
  const route = load("src/app/api/admin/searches/[id]/network-ip/route.ts");
  const post = route.POST as (request: Request, context: { params: Promise<{ id: string }> }) => Promise<Response>;
  const common = load("src/app/api/admin/network-ip/[kind]/[id]/route.ts");
  const reveal = common.POST as (request: Request, context: { params: Promise<{ kind: string; id: string }> }) => Promise<Response>;
  return { env, state, available, observedAt, liveReference, audit, scopeReads, common,
    reveal: (kind: string, id: string, options = new URLSearchParams({ environment: "staging", observedAt: observedAt.toISOString() })) =>
      reveal(new Request(`${origin}/api/admin/network-ip/${kind}/${id}?${options}`,
        { method: "POST", headers: { origin } }), { params: Promise.resolve({ kind, id }) }),
    post: (scope = "staging", requestOrigin: string | null = origin, id = "fixture-search", at?: string) => {
      const options = new URLSearchParams({ environment: scope });
      if (at) options.set("observedAt", at);
      return post(new Request(`${origin}/api/admin/searches/${id}/network-ip?${options}`,
        { method: "POST", headers: requestOrigin ? { origin: requestOrigin } : {} }), { params: Promise.resolve({ id }) });
    } };
}

test("a dedicated configured investigator gets only the recorded public IP after a durable redacted audit", async () => {
  const fixture = harness();
  const result = await fixture.post();
  assert.equal(result.status, 200);
  assert.equal(result.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await result.json(), { status: "ok", data: { ipAddress: fixture.state.ipAddress } });
  assert.equal(fixture.audit.length, 1);
  assert.equal(fixture.audit[0].action, "SEARCH_NETWORK_IP_REVEALED");
  assert.equal(fixture.audit[0].targetId, "fixture-search");
  assert.ok(!JSON.stringify(fixture.audit).includes(fixture.state.ipAddress));

  fixture.state.canAudit = false;
  const unavailable = await fixture.post();
  assert.equal(unavailable.status, 503);
  assert.ok(!(await unavailable.text()).includes(fixture.state.ipAddress));
});

test("ordinary admins, disabled grants, invalid origins and an out-of-scope environment cannot read or audit the IP", async () => {
  const fixture = harness();
  fixture.env.ADMIN_SEARCH_IP_INVESTIGATOR_USER_IDS = "another-investigator";
  assert.equal((await fixture.post()).status, 403);
  fixture.env.ADMIN_SEARCH_IP_INVESTIGATOR_USER_IDS = "fixture-investigator";
  fixture.env.ADMIN_SEARCH_IP_REVEAL_ENABLED = "false";
  assert.equal((await fixture.post()).status, 403);
  fixture.env.ADMIN_SEARCH_IP_REVEAL_ENABLED = "true";
  fixture.state.authenticated = false;
  assert.equal((await fixture.post()).status, 403);
  fixture.state.authenticated = true;
  assert.equal((await fixture.post("production")).status, 403);
  assert.equal((await fixture.post("staging", null)).status, 403);
  assert.equal((await fixture.post("staging", "https://outside.example")).status, 403);
  assert.equal(fixture.state.searched, 0);
  assert.equal(fixture.audit.length, 0);
});

test("legacy non-public or malformed addresses are never returned or audited as public", async () => {
  const fixture = harness();
  for (const address of ["127.0.0.1", "::ffff:10.0.0.1", "not-an-address"]) {
    fixture.state.ipAddress = address;
    const result = await fixture.post();
    assert.equal(result.status, 404);
    assert.ok(!(await result.text()).includes(address));
  }
  assert.equal(fixture.audit.length, 0);
});

test("exact account, guest page, handoff and Package stage disclosures share the permission and redacted audit", async () => {
  const fixture = harness();
  fixture.state.ipAddress = "8.8.8.8";
  const stage = new URLSearchParams({ environment: "staging", observedAt: fixture.observedAt.toISOString(), stage: "hotel" });
  for (const response of await Promise.all([
    fixture.reveal("account-session", "exact-session"),
    fixture.reveal("guest-page", "fixture-page"),
    fixture.reveal("handoff", "fixture-handoff"),
    fixture.reveal("package-stage", "fixture-package", stage),
  ])) {
    assert.deepEqual(await response.json(), { status: "ok", data: { ipAddress: fixture.state.ipAddress } });
    assert.equal(response.headers.get("cache-control"), "private, no-store");
  }
  assert.deepEqual(fixture.audit.map(entry => entry.targetType).sort(), ["AccountSession", "AnalyticsEvent", "RedirectLog", "SearchHistory"]);
  assert.ok(fixture.audit.every(entry => entry.action === "NETWORK_IP_REVEALED"));
  assert.ok(!JSON.stringify(fixture.audit).includes(fixture.state.ipAddress));
  assert.equal(fixture.common.GET, undefined);
});

test("changed observations, withdrawn consent, and unmatched Package executions do not disclose or audit", async () => {
  const fixture = harness();
  fixture.available.consent = false;
  fixture.available.exactStage = false;
  const environment = "staging";
  const observedAt = fixture.observedAt.toISOString();
  const stale = new URLSearchParams({ environment, observedAt: new Date(+fixture.observedAt - 1).toISOString() });
  const stage = new URLSearchParams({ environment, observedAt, stage: "hotel" });
  for (const response of await Promise.all([
    fixture.reveal("account-session", "exact-session", stale),
    fixture.reveal("account-session", "wrong-session"),
    fixture.reveal("guest-page", "fixture-page"),
    fixture.reveal("handoff", "fixture-handoff", stale),
    fixture.reveal("package-stage", "fixture-package", stage),
  ])) assert.equal(response.status, 404);
  assert.equal(fixture.audit.length, 0);
});

test("modern search IP reveal requires the exact observation time on either route", async () => {
  const fixture = harness();
  const environment = "staging";
  const id = "fixture-modern-search";
  const stale = new Date(+fixture.observedAt - 1).toISOString();
  for (const response of await Promise.all([
    fixture.reveal("search", id, new URLSearchParams({ environment })),
    fixture.reveal("search", id, new URLSearchParams({ environment, observedAt: stale })),
    fixture.post(environment, undefined, id),
    fixture.post(environment, undefined, id, stale),
  ])) {
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { status: "not_found" });
  }
  assert.equal(fixture.audit.length, 0);

  const observedAt = fixture.observedAt.toISOString();
  for (const response of await Promise.all([
    fixture.reveal("search", id),
    fixture.post(environment, undefined, id, observedAt),
  ])) {
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: "ok", data: { ipAddress: fixture.state.ipAddress } });
  }
  assert.equal(fixture.audit.length, 2);
  for (const entry of fixture.audit) {
    assert.equal(entry.action, "SEARCH_NETWORK_IP_REVEALED");
    assert.equal(entry.targetId, id);
    assert.equal((entry.metadata as { observedAt: string }).observedAt, observedAt);
    assert.ok(!JSON.stringify(entry).includes(fixture.state.ipAddress));
  }
});

test("expanded guest travel IP requires its exact current consent, independent of the legacy counted-search policy", async () => {
  const fixture = harness();
  const stages = new URLSearchParams({ environment: "staging", observedAt: fixture.observedAt.toISOString(), stage: "hotel" });
  const revealTravel = () => Promise.all([
    fixture.reveal("search", "fixture-modern-search"),
    fixture.reveal("package-stage", "fixture-package", stages),
    fixture.reveal("handoff", "fixture-handoff"),
  ]);
  assert.deepEqual((await revealTravel()).map(response => response.status), [200, 200, 200]);
  fixture.available.consent = false;
  assert.deepEqual((await revealTravel()).map(response => response.status), [404, 404, 404]);
  fixture.available.travelVisitorId = null;
  assert.deepEqual((await revealTravel()).map(response => response.status), [404, 404, 404]);
  assert.equal((await fixture.post()).status, 200);
  fixture.available.legacySearchCounted = false;
  assert.equal((await fixture.post()).status, 404);
  assert.equal(fixture.audit.length, 4);
  fixture.available.travelUserId = "registered-account";
  assert.deepEqual((await revealTravel()).map(response => response.status), [200, 200, 200]);
  assert.equal(fixture.audit.length, 7);
});

test("temporary IP requires the exact active guest lease and never becomes an account IP", async () => {
  const fixture = harness();
  const revealed = await fixture.reveal("live-guest", fixture.liveReference);
  assert.equal(revealed.status, 200);
  const { data } = await revealed.json() as { data: { ipAddress: string; expiresAt: string } };
  assert.equal(data.ipAddress, fixture.state.ipAddress);
  assert.equal(Date.parse(data.expiresAt), +fixture.available.liveExpiry + onlinePresenceWindowSeconds * 1000);
  assert.equal(fixture.audit[0].targetId, fixture.liveReference);
  assert.equal((await fixture.reveal("live-account", "exact-session")).status, 404);
  assert.equal((await fixture.reveal("live-guest", "b".repeat(43))).status, 404);
  fixture.available.liveGuest = false;
  assert.equal((await fixture.reveal("live-guest", fixture.liveReference)).status, 404);
  fixture.available.liveGuest = true;
  fixture.available.liveScope = "registered";
  assert.equal((await fixture.reveal("live-guest", fixture.liveReference)).status, 404);
  assert.equal((await fixture.reveal("live-account", "exact-session")).status, 200);
  fixture.available.liveScope = "guest";
  fixture.available.liveExpiry = new Date(Date.now() - onlinePresenceWindowSeconds * 1000 - 1);
  assert.equal((await fixture.reveal("live-guest", fixture.liveReference)).status, 404);
  assert.equal(fixture.audit.length, 2);
});

test("unrecognized route and command parameters never reach the record lookup", async () => {
  const fixture = harness();
  const exact = `environment=staging&observedAt=${fixture.observedAt.toISOString()}`;
  for (const [kind, params] of [
    ["unknown-type", exact], ["account-session", `${exact}&observedAt=${fixture.observedAt.toISOString()}`],
    ["guest-page", `${exact}&stage=hotel`], ["handoff", "environment=staging"], ["package-stage", `${exact}&stage=buses`],
  ]) assert.equal((await fixture.reveal(kind, "fixture-id", new URLSearchParams(params))).status, 400);
  assert.equal(fixture.scopeReads.length, 0);
  assert.equal(fixture.audit.length, 0);
});
