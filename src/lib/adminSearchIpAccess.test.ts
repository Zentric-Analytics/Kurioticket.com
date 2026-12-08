import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { publicVisitorIp } from "@/lib/geo/ipinfo";
import { recordedSearchNetwork } from "@/lib/searchNetworkObservation";
import * as contract from "@/services/adminOperationalReadContract";
import { adminOperationalReadResponse } from "@/services/adminOperationalReadHttp";

function harness() {
  const env = { ADMIN_SEARCH_IP_REVEAL_ENABLED: "true", ADMIN_SEARCH_IP_INVESTIGATOR_USER_IDS: "fixture-investigator" };
  const state = { authenticated: true, canAudit: true, searched: 0, ipAddress: "2606:4700:4700::1111" };
  const audit: Array<Record<string, unknown>> = [];
  const origin = "https://location-fixture.example";
  const modules: Record<string, unknown> = {
    "@/lib/admin": {
      requireAdminApiSession: async () => state.authenticated
        ? { session: { user: { id: "fixture-investigator", email: "investigator@example.invalid" } } }
        : { response: Response.json({}, { status: 403 }) },
      writeAdminAuditLog: async (entry: Record<string, unknown>) => { audit.push(entry); return state.canAudit; },
    },
    "@/lib/geo/ipinfo": { publicVisitorIp },
    "@/lib/prisma": { getOptionalPrisma: () => ({ searchHistory: {
      findFirst: async (query: { where: { id: string; query: unknown } }) => {
        state.searched++;
        assert.equal(query.where.id, "fixture-search");
        assert.equal(JSON.stringify(query.where.query), JSON.stringify({ path: ["environment"], equals: "staging" }));
        return { query: { searchNetwork: { ipAddress: state.ipAddress } } };
      },
    } }) },
    "@/lib/searchNetworkObservation": { recordedSearchNetwork },
    "@/lib/stagingSafety": { getPublicEnvironment: () => "staging" },
    "@/lib/visitor-identity": { isSameOriginRequest: (request: Request) => request.headers.get("origin") === origin },
    "@/services/adminOperationalReadContract": contract,
    "@/services/adminOperationalReadHttp": { adminOperationalReadResponse },
  };
  function load(path: string) {
    const exports: Record<string, unknown> = {};
    const code = ts.transpileModule(readFileSync(path, "utf8"), { compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
    } }).outputText;
    vm.runInNewContext(code, { exports, require: (id: string) => modules[id], URL, process: { env } });
    return exports;
  }
  modules["@/lib/adminSearchIpAccess.server"] = load("src/lib/adminSearchIpAccess.server.ts");
  const route = load("src/app/api/admin/searches/[id]/network-ip/route.ts");
  const post = route.POST as (request: Request, context: { params: Promise<{ id: string }> }) => Promise<Response>;
  return { env, state, audit, post: (scope = "staging", requestOrigin: string | null = origin) => post(new Request(
    `${origin}/api/admin/searches/fixture-search/network-ip?environment=${scope}`,
    { method: "POST", headers: requestOrigin ? { origin: requestOrigin } : {} },
  ), { params: Promise.resolve({ id: "fixture-search" }) }) };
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
