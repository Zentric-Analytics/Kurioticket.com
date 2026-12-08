import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { z } from "zod";

const compiled = ts.transpileModule(readFileSync(new URL("./route.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText;

const action = {
  action: "saved_item_confirmed", product: "HOTEL", resultId: "hotel-7",
  mutationReceipt: "5F35E659-5745-4CEE-9034-8907C6944E68",
  eventId: "2BD6E086-2C99-4482-B0C7-096BA3796BEB",
  requestId: "569E2706-90FA-436C-9D86-86F751CEE763",
};

function fixture({ userId = "account-a", visitorId = "visitor-a", native = true, storageError = false,
  accepted = true, sameOrigin = true }: { userId?: string | null; visitorId?: string | null; native?: boolean;
  storageError?: boolean; accepted?: boolean; sameOrigin?: boolean } = {}) {
  const identityChecks: Array<boolean> = [];
  const exact: Array<{ actor: unknown; event: Record<string, unknown> }> = [];
  const legacy: unknown[] = [];
  const db = { async $transaction(callback: (tx: unknown) => unknown) {
    return callback({
      analyticsEvent: { findFirst: async () => null, create: async (query: unknown) => { legacy.push(query); return {}; } },
      searchHistory: { findUnique: async () => null },
    });
  } };
  const imports: Record<string, unknown> = {
    "next/server": { NextResponse: Response },
    "node:crypto": { createHash: () => ({ update: () => ({ digest: () => "matching hash" }) }) },
    zod: { z },
    "@/lib/prisma": { getOptionalPrisma: () => db },
    "@/lib/bounded-json-body": { readBoundedJsonBody: (request: Request) => request.json() },
    "@/lib/rate-limit": { checkRateLimit: () => ({ allowed: true }), getClientIp: () => "fixture" },
    "@/lib/visitor-identity": { isSameOriginRequest: () => sameOrigin, isNativeVisitorRequest: () => native },
    "@/lib/stagingSafety": { getPublicEnvironment: () => "staging", withEnvironmentMetadata: (metadata: object) => ({ ...metadata, environment: "staging" }) },
    "@/services/visitorActivityIdentity": { lockConsentedVisitor: async () => true },
    "@/services/requestActivityIdentity": {
      async resolveObservedActivityIdentity(_request: Request, _resolve: unknown, _previous: unknown, options?: { includeAccountSession: true }) {
        identityChecks.push(Boolean(options?.includeAccountSession));
        return { userId, visitorId, applicationSource: native ? "ANDROID" : "WEB", ...(options ? { accountSessionId: "login-a" } : {}) };
      },
    },
    "@/services/savedActivityCorrelationService": {
      async recordConfirmedSavedInteraction(database: unknown, actor: unknown, event: Record<string, unknown>) {
        assert.equal(database, db);
        exact.push({ actor, event });
        if (storageError) throw new Error("temporary failure");
        return accepted;
      },
    },
    "@/lib/verifiedInteractionSearch": { matchesInteractionSearch: () => false },
    "@/lib/activityTrackingContract": { customerObservedPlatform: () => "Fixture platform", customerPageProvenance: () => ({}), optionalAnalyticsPurpose: "optional_analytics" },
    "@/lib/deals/dealsSearchParams": { dealsPackageModes: ["flight-hotel"] },
  };
  const route: { POST?: (request: Request) => Promise<Response> } = {};
  runInNewContext(compiled, { exports: route, require(name: string) { assert.ok(name in imports, name); return imports[name]; } });
  assert.ok(route.POST);
  const handle = route.POST;
  return { identityChecks, exact, legacy, post: (payload: object) => handle(new Request("https://example.invalid/api/activity/interactions", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
  })) };
}

test("reports the exact confirmed occurrence with canonical account, visitor and session on native and web", async () => {
  for (const native of [true, false]) {
    const f = fixture({ native });
    const response = await f.post(action);
    assert.equal(response.status, 202);
    assert.deepEqual(await response.json(), { accepted: true });
    assert.deepEqual(f.identityChecks, [true]);
    const { actor, event } = f.exact[0];
    assert.deepEqual(Object.assign({}, actor), { userId: "account-a", visitorId: "visitor-a", accountSessionId: "login-a" });
    assert.equal(event.action, action.action);
    assert.equal(event.mutationReceipt, action.mutationReceipt.toLowerCase());
    assert.equal(event.requestId, action.requestId.toLowerCase());
    assert.equal(event.eventId, action.eventId.toLowerCase());
    assert.equal(event.applicationSource, native ? "ANDROID" : "WEB");
    assert.equal(f.legacy.length, 0);
  }
});

test("missing search or receipt cannot fall back to auditing by product and result", async () => {
  for (const field of ["requestId", "mutationReceipt"]) {
    const f = fixture();
    const response = await f.post({ ...action, [field]: undefined });
    assert.equal(response.status, 202);
    assert.deepEqual(await response.json(), { accepted: false });
    assert.equal(f.identityChecks.length, 0);
    assert.equal(f.exact.length + f.legacy.length, 0);
  }
});

test("optional confirmation fails closed without consent or account, and exposes transient storage failure for retry", async () => {
  for (const missing of [{ userId: null }, { visitorId: null }]) {
    const f = fixture(missing);
    assert.deepEqual(await (await f.post(action)).json(), { accepted: false });
    assert.equal(f.exact.length + f.legacy.length, 0);
  }
  const f = fixture({ storageError: true });
  const response = await f.post({ ...action, action: "saved_item_removed" });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { accepted: false });
  assert.equal(f.exact[0].event.action, "saved_item_removed");
});

test("share observations keep the existing path and cannot carry a mutation receipt", async () => {
  const f = fixture();
  const share = { ...action, action: "share_link_copied", mutationReceipt: undefined, requestId: undefined };
  const invalid = await f.post({ ...share, mutationReceipt: action.mutationReceipt });
  assert.equal(invalid.status, 400);
  assert.deepEqual(await (await f.post(share)).json(), { accepted: true });
  assert.deepEqual(f.identityChecks, [false]);
  assert.equal(f.exact.length, 0);
  assert.equal(f.legacy.length, 1);
});
