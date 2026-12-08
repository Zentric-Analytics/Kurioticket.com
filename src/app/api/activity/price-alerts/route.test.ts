import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { z } from "zod";
import { createPolicyRateLimiter, getClientIp } from "@/lib/rate-limit";
import * as protocol from "@/shared/priceAlertMutationProtocol";

const compiled = ts.transpileModule(readFileSync(new URL("./route.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText;

const event = {
  action: "price_alert_created", mutationReceipt: "5F35E659-5745-4CEE-9034-8907C6944E68",
  eventId: "2BD6E086-2C99-4482-B0C7-096BA3796BEB", requestId: "569E2706-90FA-436C-9D86-86F751CEE763",
};

function fixture({ actor = { userId: "user-a", visitorId: "visitor-a", accountSessionId: "session-a" },
  sameOrigin = true, accepted = true, transient = false, activityEnabled = true }: {
  actor?: { userId?: string; visitorId?: string; accountSessionId?: string };
  sameOrigin?: boolean; accepted?: boolean; transient?: boolean; activityEnabled?: boolean;
} = {}) {
  const db = {};
  const limiter = createPolicyRateLimiter(undefined, () => 0);
  let identityReads = 0;
  const calls: Array<{ identity: object; payload: Record<string, unknown> }> = [];
  const imports: Record<string, unknown> = {
    "next/server": { NextResponse: Response }, zod: { z },
    "@/lib/bounded-json-body": { readBoundedJsonBody: (request: Request, limit: number) => { assert.equal(limit, 1024); return request.json(); } },
    "@/lib/prisma": { getOptionalPrisma: () => db },
    "@/lib/rate-limit": { checkRateLimit: limiter.check, getClientIp },
    "@/lib/visitor-identity": { isSameOriginRequest: () => sameOrigin },
    "@/services/priceAlertOptionalActivityMode": { priceAlertOptionalActivityEnabled: () => activityEnabled },
    "@/services/priceAlertJourneyLinkService": {
      recordConfirmedPriceAlertActivity: async (database: unknown, identity: object, payload: Record<string, unknown>) => {
        assert.equal(database, db);
        calls.push({ identity, payload });
        if (transient) throw new Error("temporary storage failure");
        return accepted;
      },
    },
    "@/services/requestActivityIdentity": {
      resolveObservedActivityIdentity: async (_request: Request, _resolve: unknown, _before: unknown, options: { includeAccountSession: true }) => {
        assert.equal(options.includeAccountSession, true);
        identityReads++;
        return actor;
      },
    },
    "@/shared/priceAlertMutationProtocol": protocol,
  };
  const route: { POST?: (request: Request) => Promise<Response> } = {};
  runInNewContext(compiled, { exports: route, require(name: string) { assert.ok(name in imports, name); return imports[name]; } });
  assert.ok(route.POST);
  const handle = route.POST;
  return { calls, identityReads: () => identityReads, post: (data: object) => handle(new Request("https://example.invalid/api/activity/price-alerts", {
    method: "POST", body: JSON.stringify(data), headers: { "Content-Type": "application/json" },
  })) };
}

test("all alert actions use the verified session and report only their exact receipt and search scope", async () => {
  const f = fixture();
  for (const action of protocol.priceAlertActions) {
    const response = await f.post({ ...event, action, resultId: "car-rate-1" });
    assert.equal(response.status, 202);
    assert.equal(response.headers.get("Cache-Control"), "private, no-store");
    assert.deepEqual(await response.json(), { accepted: true });
  }
  assert.deepEqual(f.calls.map(({ payload }) => payload.action), [...protocol.priceAlertActions]);
  const [{ identity, payload }] = f.calls;
  assert.deepEqual(Object.assign({}, identity), { userId: "user-a", visitorId: "visitor-a", accountSessionId: "session-a" });
  assert.deepEqual(Object.assign({}, payload), { ...event, resultId: "car-rate-1", mutationReceipt: event.mutationReceipt.toLowerCase(),
    eventId: event.eventId.toLowerCase(), requestId: event.requestId.toLowerCase() });
});

test("rollback acknowledges a valid report without resolving or refreshing a Visitor", async () => {
  const f = fixture({ activityEnabled: false });
  const response = await f.post(event);
  assert.equal(response.status, 202);
  assert.deepEqual(await response.json(), { accepted: false });
  assert.equal(f.identityReads(), 0);
  assert.deepEqual(f.calls, []);
  assert.equal((await f.post({ ...event, mutationReceipt: "invalid" })).status, 400);
});

test("Flight allows an absent result witness and a valid rejection does not pretend an alert failed", async () => {
  const f = fixture({ accepted: false });
  const response = await f.post(event);
  assert.equal(response.status, 202);
  assert.deepEqual(await response.json(), { accepted: false });
  assert.equal(f.calls[0].payload.resultId, undefined);
});

test("optional reports require same origin, a bounded body and a consented originating session", async () => {
  for (const [settings, payload, status] of [
    [{ sameOrigin: false }, event, 403],
    [{}, { ...event, platform: "Android app" }, 400], [{}, { ...event, resultId: "https://provider.invalid/" }, 400],
    [{ actor: { userId: "user-a", accountSessionId: "session-a" } }, event, 202],
    [{ actor: { userId: "user-a", visitorId: "visitor-a" } }, event, 202],
  ] as const) {
    const f = fixture(settings);
    assert.equal((await f.post(payload)).status, status);
    assert.equal(f.calls.length, 0);
  }
  const failure = fixture({ transient: true });
  assert.equal((await failure.post(event)).status, 503);
  assert.equal(failure.calls.length, 1);
});

test("the registered price-alert namespace admits up to the existing per-IP quota", async () => {
  const f = fixture();
  for (let index = 0; index < 40; index++) assert.equal((await f.post(event)).status, 202);
  assert.equal((await f.post(event)).status, 429);
  assert.equal(f.identityReads(), 40);
  assert.equal(f.calls.length, 40);
});
