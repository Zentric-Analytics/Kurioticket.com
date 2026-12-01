import assert from "node:assert/strict";
import test from "node:test";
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

test("production request origin and noncanonical configured staging URLs cannot enable the probe", async () => {
  for (const url of ["https://staging.kurioticket.com/path", "https://staging.kurioticket.com?x=1", "https://staging.kurioticket.com#x", "https://user@staging.kurioticket.com"]) {
    const gate = createHotelWorkProbeGate({ environment: () => ({ ...environment, NEXT_PUBLIC_APP_URL: url }), authenticate: async () => assert.fail("must not authenticate") });
    assert.equal((await gate(request())).status, 404);
  }
  const gate = createHotelWorkProbeGate({ environment: () => environment, authenticate: async () => assert.fail("must not authenticate") });
  assert.equal((await gate(request("https://kurioticket.com"))).status, 404);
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
