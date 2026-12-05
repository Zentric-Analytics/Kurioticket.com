import assert from "node:assert/strict";
import test from "node:test";
import { createAccountAnalyticsPreferenceHandlers } from "./account-analytics-preference-route";
import { createGuestAnalyticsObservationHandler } from "./guest-analytics-observation-route";
import type { AccountAnalyticsPreference } from "./accountAnalyticsPreference";

type Transport = "web" | "android" | "ios";

function consentRequest(transport: Transport, endpoint: "account-consent" | "guest-consent", method: string, body?: unknown, ip = "192.0.2.201") {
  const native = transport !== "web";
  const path = native ? "/api/mobile/v1/identity/" : "/api/identity/";
  return new Request("https://staging.kurioticket.com" + path + endpoint, {
    method,
    headers: {
      "Content-Type": "application/json",
      "X-Forwarded-For": ip,
      ...(native ? { "X-Mobile-Platform": transport } : { "Sec-Fetch-Site": "same-origin" }),
      ...(endpoint === "account-consent" ? native ? { Authorization: "Bearer test-session" } : { Cookie: "test-session=1" } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

// Exercise the actual request handlers and default production policy limiter.
// Only the authenticated principal and persistence are supplied by the fixture.
test("account consent saves the first explicit decision across Web, Android and iOS, then enforces one shared quota", async () => {
  const accountId = "qa-shared-consent-rate-limit";
  let preference: AccountAnalyticsPreference = { accountId, choice: null, revision: 0, updatedAt: null, everGranted: false };
  let writes = 0;
  const handlers = createAccountAnalyticsPreferenceHandlers(async request => {
    return request.headers.has("authorization") || request.headers.has("cookie") ? { userId: accountId } : null;
  }, {
    readAccountAnalyticsPreference: async id => id === accountId ? preference : null,
    setAccountAnalyticsPreference: async (id, revision, choice) => {
      assert.equal(id, accountId);
      if (revision !== preference.revision) return { status: "conflict" as const, preference };
      writes++;
      preference = {
        accountId, choice, revision: revision + 1,
        updatedAt: new Date().toISOString(), everGranted: preference.everGranted || choice === "granted",
      };
      return { status: "ok" as const, preference };
    },
  });
  const platforms = ["web", "android", "ios"] as const;
  for (const platform of platforms) {
    const read = await handlers.GET(consentRequest(platform, "account-consent", "GET"));
    assert.equal(read.status, 200);
    assert.deepEqual(await read.json(), preference);
  }
  for (let index = 0; index < 20; index++) {
    const platform = platforms[index % platforms.length];
    const choice = index % 2 === 0 ? "granted" : "declined";
    const saved = await handlers.PUT(consentRequest(platform, "account-consent", "PUT", {
      accountId, revision: preference.revision, choice,
    }));
    assert.equal(saved.status, 200, `${platform} request ${index + 1} must reach the preference service`);
    assert.equal((await saved.json()).choice, choice);
  }
  const limited = await handlers.PUT(consentRequest("ios", "account-consent", "PUT", {
    accountId, revision: preference.revision, choice: "granted",
  }));
  assert.equal(limited.status, 429);
  assert.equal(writes, 20);
  const read = await handlers.GET(consentRequest("web", "account-consent", "GET"));
  assert.equal(read.status, 200, "read is not subject to the mutation quota");
  assert.equal((await read.json()).choice, "declined");
});

test("guest consent observations reach the service for all transports and remain bounded per IP", async () => {
  const observed: Array<"granted" | "declined"> = [];
  const handler = createGuestAnalyticsObservationHandler(async () => null, async (_request, choice) => {
    observed.push(choice);
    return true;
  });
  const platforms = ["web", "android", "ios"] as const;
  for (let index = 0; index < 20; index++) {
    const choice = index % 2 === 0 ? "granted" : "declined";
    const platform = platforms[index % platforms.length];
    const response = await handler(consentRequest(platform, "guest-consent", "POST", { choice }));
    assert.equal(response.status, 200, `${platform} guest request ${index + 1} must reach the observation service`);
    assert.deepEqual(await response.json(), { recorded: true });
  }
  const limited = await handler(consentRequest("ios", "guest-consent", "POST", { choice: "declined" }));
  assert.equal(limited.status, 429);
  assert.equal(observed.length, 20);
  const independent = await handler(consentRequest("android", "guest-consent", "POST", { choice: "declined" }, "192.0.2.202"));
  assert.equal(independent.status, 200);
  assert.equal(observed.length, 21);
});
