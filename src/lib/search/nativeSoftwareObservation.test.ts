import assert from "node:assert/strict";
import test from "node:test";
import { nativeSoftwareReportHeaders } from "@/shared/search/diagnostics";
import { nativeSoftwareObservationEnabled, observeNativeSoftware } from "./nativeSoftwareObservation";
import { GET as configRoute } from "@/app/api/mobile/v1/config/route";

const requestId = "e920ef92-db0f-4959-9262-1657fd404d23";
const env = { RENDER: "true", RENDER_SERVICE_ID: "srv-dabmo50jo6nc73881d60", TRAVEL_PROVIDER_MODE: "staging", NEXT_PUBLIC_APP_URL: "https://staging.kurioticket.com", NEXTAUTH_URL: "https://staging.kurioticket.com", RENDER_GIT_COMMIT: "a".repeat(40) };
function request() { return new Request("https://staging.kurioticket.com/api/mobile/v1/config?private=secret", { headers: {
  ...nativeSoftwareReportHeaders({ platform: "ios", runtime: "27981e57481f1ff4f79037bb8b38ad5f1ccd7739", updateId: "01a22fca-41a8-7aa5-a677-83e8dab9aa60", nativeBuild: "62", buildSource: "ios-bundle", channel: "preview", launch: "ota" }),
  authorization: "Bearer private-token", cookie: "private-cookie", "x-kt-search-session": "private-session", "x-kt-visitor": "private-visitor", "x-search-request-id": "00000000-0000-4000-8000-000000000001",
} }); }

test("private observations retain only artifact fields and canonical admitted correlation", () => {
  const events: Record<string, unknown>[] = [];
  const options = { env, sink: (event: Record<string, unknown>) => events.push(event), admit: () => true };
  observeNativeSoftware(request(), { kind: "search", product: "hotel", requestId }, options);
  assert.equal(events[0].requestId, requestId); assert.equal(events[0].observationId, undefined);
  assert.equal(events[0].sourceCommit, env.RENDER_GIT_COMMIT);
  assert.equal((events[0].reportedSoftware as { trust: string }).trust, "client-reported");
  observeNativeSoftware(request(), { kind: "bootstrap-config" }, options);
  assert.match(String(events[1].observationId), /^[0-9a-f-]{36}$/); assert.equal(events[1].requestId, undefined);
  assert.doesNotMatch(JSON.stringify(events), /private|Bearer|cookie|00000000-0000-4000-8000-000000000001/);
  assert.ok(JSON.stringify(events[0]).length < 1500);
});

test("client host/channel claims cannot enable reporting under absent, conflicting or malformed server configuration", () => {
  assert.equal(nativeSoftwareObservationEnabled(env), true);
  for (const overrides of [{ RENDER: "false" }, { RENDER_SERVICE_ID: "production-service" }, { TRAVEL_PROVIDER_MODE: "production" },
    { NEXT_PUBLIC_APP_URL: "https://kurioticket.com" }, { NEXTAUTH_URL: "https://kurioticket.com" },
    { NEXTAUTH_URL: "https://user:password@staging.kurioticket.com" }, { NEXT_PUBLIC_APP_URL: "https://staging.kurioticket.com?private=1" },
    { NEXT_PUBLIC_APP_URL: "https://staging.kurioticket.com#fragment" }, { NEXTAUTH_URL: "" }]) {
    let calls = 0;
    observeNativeSoftware(request(), { kind: "bootstrap-config" }, { env: { ...env, ...overrides }, sink: () => { calls++; }, admit: () => { throw Error("must not consume disabled budget"); } });
    assert.equal(calls, 0);
  }
  assert.equal(nativeSoftwareObservationEnabled({}), false);
});

test("missing/invalid reports and exhausted or failing diagnostics never affect request execution", () => {
  let logs = 0;
  const options = { env, sink: () => { logs++; }, admit: () => true };
  observeNativeSoftware(new Request("https://staging.kurioticket.com"), { kind: "bootstrap-config" }, options);
  observeNativeSoftware(request(), { kind: "search", product: "hotel", requestId: "private-id" }, options);
  observeNativeSoftware(request(), { kind: "bootstrap-config" }, { ...options, admit: () => false });
  assert.equal(logs, 0);
  assert.doesNotThrow(() => observeNativeSoftware(request(), { kind: "bootstrap-config" }, { env, sink: () => { throw Error("private sink"); }, admit: () => true }));
  assert.doesNotThrow(() => observeNativeSoftware(request(), { kind: "bootstrap-config" }, { ...options, admit: () => { throw Error("private budget"); } }));
  assert.equal(logs, 0);
});

test("config observation and logger failure do not change the public config DTO", async t => {
  const old = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  t.after(() => { for (const [key, value] of Object.entries(old)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } });
  const original = await configRoute(); const before = await original.json();
  let logs = 0;
  t.mock.method(console, "info", () => { logs++; throw Error("private-log-failure"); });
  const response = await configRoute(request());
  assert.deepEqual(await response.json(), before); assert.equal(response.status, original.status);
  assert.equal(logs, 1);
});
