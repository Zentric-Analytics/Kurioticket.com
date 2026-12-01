import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { createHotelWorkProbeGate } from "./hotelWorkProbe";

const environment = {
  MOBILE_ANDROID_HOTEL_WORK_PROBE_ENABLED: "true", RENDER: "true",
  RENDER_SERVICE_ID: "srv-dabmo50jo6nc73881d60", TRAVEL_PROVIDER_MODE: "staging",
  NEXT_PUBLIC_APP_URL: "https://staging.kurioticket.com", NEXTAUTH_URL: "https://staging.kurioticket.com",
};
const request = (origin = "https://staging.kurioticket.com") => new Request(origin + "/api/mobile/v1/diagnostics/hotel-work");
test("probe defaults off and rejects every missing or incorrect environment guard before auth", async () => {
  for (const key of Object.keys(environment)) {
    for (const replacement of [undefined, "false", "https://kurioticket.com"]) {
      let authenticated = false;
      const gate = createHotelWorkProbeGate({ environment: () => ({ ...environment, [key]: replacement }),
        authenticate: async () => { authenticated = true; return { user: { role: "ADMIN", status: "ACTIVE" } }; } });
      const response = await gate(request());
      assert.equal(response.status, 404); assert.equal(authenticated, false);
      assert.equal(response.headers.get("Cache-Control"), "no-store");
    }
  }
});

test("production browser origin and noncanonical configured staging URLs cannot enable the probe", async () => {
  for (const url of ["https://staging.kurioticket.com/path", "https://staging.kurioticket.com?x=1", "https://staging.kurioticket.com#x", "https://user@staging.kurioticket.com"]) {
    const gate = createHotelWorkProbeGate({ environment: () => ({ ...environment, NEXT_PUBLIC_APP_URL: url }), authenticate: async () => assert.fail("must not authenticate") });
    assert.equal((await gate(request())).status, 404);
  }
  const gate = createHotelWorkProbeGate({ environment: () => environment, authenticate: async () => assert.fail("must not authenticate") });
  assert.equal((await gate(new Request("http://0.0.0.0:10000/api/mobile/v1/diagnostics/hotel-work",
    { headers: { origin: "https://kurioticket.com" } }))).status, 404);
});

test("hostile, malformed, null and multiple browser origins fail before auth regardless of forwarding headers", async () => {
  for (const origin of ["https://kurioticket.com", "https://attacker.invalid", "null", "https://staging.kurioticket.com/path",
    "https://user@staging.kurioticket.com", "https://staging.kurioticket.com?x=1", "https://staging.kurioticket.com#x",
    "https://staging.kurioticket.com, https://attacker.invalid", "https://staging.kurioticket.com:444", ""]) {
    const gate = createHotelWorkProbeGate({ environment: () => environment, authenticate: async () => assert.fail("must not authenticate") });
    const response = await gate(new Request("http://0.0.0.0:10000/", { headers: { origin,
      host: "staging.kurioticket.com", "x-forwarded-host": "staging.kurioticket.com", "x-forwarded-proto": "https",
      forwarded: "host=staging.kurioticket.com;proto=https" } }));
    assert.equal(response.status, 404); assert.equal(response.headers.get("Cache-Control"), "no-store");
  }
});

test("cross-site and invalid fetch metadata cannot be made acceptable by canonical Origin", async () => {
  for (const site of ["cross-site", "cross-site, same-origin", "invalid", ""]) {
    const gate = createHotelWorkProbeGate({ environment: () => environment, authenticate: async () => assert.fail("must not authenticate") });
    assert.equal((await gate(new Request("http://0.0.0.0:10000/", { headers: {
      origin: "https://staging.kurioticket.com", "sec-fetch-site": site } }))).status, 404);
  }
});

test("canonical or absent native Origin still requires fresh ADMIN and forwarding is never authorization", async () => {
  let calls = 0;
  const gate = createHotelWorkProbeGate({ environment: () => environment, authenticate: async () => { calls++; return null; } });
  for (const origin of [null, "https://staging.kurioticket.com"]) {
    const headers = new Headers({ host: "attacker.invalid", "x-forwarded-host": "staging.kurioticket.com",
      "x-forwarded-proto": "https", forwarded: "host=staging.kurioticket.com;proto=https" });
    if (origin !== null) headers.set("origin", origin);
    const response = await gate(new Request("http://0.0.0.0:10000/", { headers }));
    assert.equal(response.status, 401); assert.equal(response.headers.get("Cache-Control"), "no-store");
  }
  assert.equal(calls, 2);
});

test("production service cannot enable probe even with canonical origin and synthetic ADMIN identity", async () => {
  for (const overrides of [{ RENDER_SERVICE_ID: "production-service" }, { TRAVEL_PROVIDER_MODE: "production" },
    { NEXT_PUBLIC_APP_URL: "https://kurioticket.com", NEXTAUTH_URL: "https://kurioticket.com" }]) {
    const gate = createHotelWorkProbeGate({ environment: () => ({ ...environment, ...overrides }),
      authenticate: async () => assert.fail("must not authenticate on production") });
    assert.equal((await gate(request())).status, 404);
  }
});

test("fresh server authentication is required for each run and customer/inactive identities are denied", async () => {
  let calls = 0;
  const sessions = [null, { user: { role: "CUSTOMER", status: "ACTIVE" } }, { user: { role: "ADMIN", status: "SUSPENDED" } }, { user: { role: "ADMIN", status: "ACTIVE" } }, null];
  const gate = createHotelWorkProbeGate({ environment: () => environment, authenticate: async () => { calls++; return sessions.shift() ?? null; } });
  for (const status of [401, 403, 403, 200, 401]) {
    const response = await gate(request()); assert.equal(response.status, status);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    if (status === 200) assert.deepEqual(await response.json(), { data: { allowed: true, version: 1, fixtureCounts: [3710, 10204], maximumRunMs: 60000 } });
  }
  assert.equal(calls, 5);
});

test("authentication failure exposes no private detail or reusable grant", async () => {
  const gate = createHotelWorkProbeGate({ environment: () => environment, authenticate: async () => { throw new Error("private authentication detail"); } });
  const response = await gate(request()); assert.equal(response.status, 503);
  assert.doesNotMatch(await response.text(), /private|token|session/i);
});

test("installed Next adapter internal bind URL must still reach fresh native authentication", async () => {
  const require = createRequire(import.meta.url);
  const { NodeNextRequest } = require("next/dist/server/base-http/node.js");
  const NextNodeServer = require("next/dist/server/next-server.js").default;
  const { NextRequestAdapter } = require("next/dist/server/web/spec-extension/adapters/next-request.js");
  const { PassThrough } = require("node:stream");
  // No socket/server, real session, credentials or global environment mutation.
  const incoming = new PassThrough();
  incoming.method = "GET"; incoming.url = "/api/mobile/v1/diagnostics/hotel-work";
  incoming.headers = { host: "staging.kurioticket.com", "x-forwarded-proto": "https" };
  const nodeRequest = new NodeNextRequest(incoming);
  NextNodeServer.prototype.attachRequestMeta.call({ fetchHostname: "0.0.0.0", port: 10000,
    nextConfig: { experimental: {} } }, nodeRequest, {}, true);
  const adapted = NextRequestAdapter.fromNodeNextRequest(nodeRequest, new AbortController().signal);
  assert.equal(new URL(adapted.url).origin, "https://0.0.0.0:10000");
  let calls = 0;
  const gate = createHotelWorkProbeGate({ environment: () => environment, authenticate: async () => { calls++; return null; } });
  const response = await gate(adapted);
  assert.equal(response.status, 401); assert.equal(calls, 1);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
});
