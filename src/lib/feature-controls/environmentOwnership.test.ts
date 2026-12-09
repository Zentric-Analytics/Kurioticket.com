import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { getRuntimeFeatureEnvironment, isFeatureEnabledInEnvironment, mutateFeatureControl } from "./service";
import { bootstrapFeatureControls } from "./bootstrap";
import * as registry from "./registry";
import { featureControlMutationSchema, validateFeatureControlMutationAuthorization } from "@/app/api/admin/feature-controls/route";
import { loadIsolatedModule } from "@/test-support/loadIsolatedModule";
import { z } from "zod";

function withEnvironment(values: Record<string, string | undefined>, run: () => void) {
  const names = ["TRAVEL_PROVIDER_MODE", "NEXT_PUBLIC_APP_URL", "NEXTAUTH_URL"] as const;
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  Object.assign(process.env, values); try { run(); } finally { for (const name of names) { if (previous[name] === undefined) delete process.env[name]; else process.env[name] = previous[name]; } }
}

test("runtime ownership resolves staging only from trusted staging configuration", () => withEnvironment({ TRAVEL_PROVIDER_MODE: "staging", NEXT_PUBLIC_APP_URL: "https://staging.kurioticket.com" }, () => assert.equal(getRuntimeFeatureEnvironment(), "STAGING")));
test("production runtime owns only production controls", () => withEnvironment({ TRAVEL_PROVIDER_MODE: "production", NEXT_PUBLIC_APP_URL: "https://kurioticket.com", NEXTAUTH_URL: "https://kurioticket.com" }, () => assert.equal(getRuntimeFeatureEnvironment(), "PRODUCTION")));
test("admin payload cannot spoof either remote environment", () => {
  assert.equal(featureControlMutationSchema.safeParse({ key: "FLIGHT_SEARCH_ENABLED", enabled: false, environment: "PRODUCTION" }).success, false);
  assert.equal(featureControlMutationSchema.safeParse({ key: "FLIGHT_SEARCH_ENABLED", enabled: false, environment: "STAGING" }).success, false);
});
test("staging authorization cannot become a production mutation and production remains fail closed", () => {
  const previous = process.env.FEATURE_CONTROL_PRODUCTION_ADMINS;
  process.env.FEATURE_CONTROL_PRODUCTION_ADMINS = "controller@example.com";
  try {
    assert.equal(validateFeatureControlMutationAuthorization("STAGING", "admin@example.com"), null);
    assert.equal(validateFeatureControlMutationAuthorization("PRODUCTION", "admin@example.com", "reason")?.status, 403);
    assert.equal(validateFeatureControlMutationAuthorization("PRODUCTION", "controller@example.com", "  ")?.status, 400);
    assert.equal(validateFeatureControlMutationAuthorization("PRODUCTION", "CONTROLLER@example.com", "incident response"), null);
  } finally { if (previous === undefined) delete process.env.FEATURE_CONTROL_PRODUCTION_ADMINS; else process.env.FEATURE_CONTROL_PRODUCTION_ADMINS = previous; }
});
test("bootstrap claims legacy state and creates only the deployment-local rows", async () => {
  const operations: Array<Record<string, unknown>> = [];
  let locked = false;
  const tx = { $executeRaw: async () => { locked = true; return 1; }, featureFlag: { updateMany: async (args: Record<string, unknown>) => { assert.equal(locked, true); operations.push({ updateMany: args }); return { count: 1 }; }, upsert: async (args: Record<string, unknown>) => { operations.push({ upsert: args }); return {}; } } };
  await bootstrapFeatureControls({ $transaction: async (run: (client: typeof tx) => Promise<unknown>) => run(tx) } as never, "STAGING");
  assert.deepEqual((operations[0].updateMany as { data: { environment: string } }).data, { environment: "STAGING" });
  const createdKeys = operations.filter((operation) => operation.upsert).map((operation) => (operation.upsert as { create: { key: string } }).create.key);
  assert.deepEqual(createdKeys.sort(), [...registry.featureControlKeys].sort());
  assert.equal(new Set(createdKeys).size, createdKeys.length);
  assert.ok(operations.slice(1).every((operation) => JSON.stringify(operation).includes('"environment":"STAGING"') && !JSON.stringify(operation).includes('"environment":"PRODUCTION"')));
});

test("production bootstrap and direct evaluation skip the result-verification control", async () => {
  const key = "TRAVEL_RESULT_HANDOFF_V2_ENABLED";
  const created: string[] = [];
  const tx = { $executeRaw: async () => 1, featureFlag: {
    updateMany: async () => ({ count: 0 }),
    upsert: async (args: { create: { key: string } }) => created.push(args.create.key),
  } };
  await bootstrapFeatureControls({ $transaction: async (run: (client: typeof tx) => Promise<unknown>) => run(tx) } as never, "PRODUCTION");
  assert.deepEqual(created, registry.featureControlKeys.filter(candidate => candidate !== key));
  assert.equal(await isFeatureEnabledInEnvironment(key, "PRODUCTION"), false);
  await assert.rejects(mutateFeatureControl({ key, environment: "PRODUCTION", enabled: true,
    actor: { id: "admin", email: "controller@example.com" } }), /unavailable in this environment/);
});

test("Admin PATCH rejects production and requires a staging signing key only when enabling", async () => {
  const key = "TRAVEL_RESULT_HANDOFF_V2_ENABLED";
  const calls: Array<{ key: string; environment: string; enabled: boolean }> = [];
  let environment: registry.FeatureControlEnvironment = "PRODUCTION";
  let keyAvailable = false;
  const { PATCH } = loadIsolatedModule<typeof import("@/app/api/admin/feature-controls/route")>("src/app/api/admin/feature-controls/route.ts", {
    "next/server": { NextResponse: Response }, zod: { z },
    "@/lib/admin": { getRequestIp: () => undefined, requireAdminApiSession: async () => ({ session: { user: { id: "admin", email: "controller@example.com" } } }) },
    "@/lib/env": { getFeatureControlProductionAdmins: () => ["controller@example.com"] },
    "@/lib/feature-controls/registry": registry,
    "@/lib/feature-controls/service": {
      getRuntimeFeatureEnvironment: () => environment,
      mutateFeatureControl: async (input: typeof calls[number]) => {
        calls.push(input);
        return { changed: true, state: { enabled: input.enabled, updatedAt: new Date() } };
      },
    },
    "@/lib/account-session": { hasRecentReauthentication: () => true },
    "@/services/resultHandoffSigningKey": { deriveStagingResultHandoffSigningKey: () => keyAvailable ? Buffer.alloc(32) : undefined },
  });
  const request = (enabled: boolean) => new Request("https://kurioticket.com/api/admin/feature-controls", {
    method: "PATCH", body: JSON.stringify({ key, enabled, reason: "reviewed rollout" }),
  });
  assert.equal((await PATCH(request(true))).status, 403);
  assert.equal(calls.length, 0);
  environment = "STAGING";
  const blocked = await PATCH(request(true));
  assert.equal(blocked.status, 503);
  assert.equal((await blocked.json()).code, "RESULT_HANDOFF_SIGNING_UNAVAILABLE");
  assert.equal(calls.length, 0);
  const disabled = await PATCH(request(false));
  assert.equal(disabled.status, 200);
  assert.equal((await disabled.json()).enabled, false);
  keyAvailable = true;
  const enabled = await PATCH(request(true));
  assert.equal(enabled.status, 200);
  assert.equal((await enabled.json()).enabled, true);
  assert.deepEqual(calls.map(input => [input.key, input.environment, input.enabled]), [[key, "STAGING", false], [key, "STAGING", true]]);
});

test("feature-control advisory locks execute without deserializing PostgreSQL void", () => {
  for (const file of ["bootstrap.ts", "service.ts"]) {
    const source = readFileSync(`src/lib/feature-controls/${file}`, "utf8");
    assert.match(source, /\$executeRaw`SELECT pg_advisory_xact_lock/);
    assert.doesNotMatch(source, /\$queryRaw`SELECT pg_advisory_xact_lock/);
  }
});
