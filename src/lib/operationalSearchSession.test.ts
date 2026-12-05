import assert from "node:assert/strict";
import test from "node:test";
import {
  attachOperationalSearchSession, operationalSessionCookieName, operationalSessionMetadata,
  prepareOperationalSearchSession, readOperationalSearchSession,
} from "./operationalSearchSession";

test("operational session is issued only for a same-origin search and never relies on analytics consent", () => {
  const priorSecret = process.env.AUTH_SECRET;
  const priorUrl = process.env.NEXT_PUBLIC_APP_URL;
  try {
    process.env.AUTH_SECRET = "test-search-session-secret-must-not-be-used-in-production";
    process.env.NEXT_PUBLIC_APP_URL = "https://kurioticket.com";
    const now = Date.UTC(2026, 9, 27, 10, 0, 0);
    const req = new Request("https://kurioticket.com/api/flights/search", {
      method: "POST", headers: { origin: "https://kurioticket.com" },
    });
    const first = prepareOperationalSearchSession(req, now, "staging");
    assert.ok(first);
    assert.equal(first.transport, "web");
    assert.equal(first.newCredential, true);
    const response = attachOperationalSearchSession(Response.json({ ok: true }), first);
    assert.match(response.headers.get("set-cookie") || "", /HttpOnly; SameSite=Lax/);
    assert.match(response.headers.get("set-cookie") || "", new RegExp(operationalSessionCookieName));
    const reused = prepareOperationalSearchSession(new Request(req.url, {
      method: "POST", headers: { origin: "https://kurioticket.com", cookie: operationalSessionCookieName + "=" + first.credential },
    }), now + 5000, "staging");
    assert.ok(reused);
    assert.equal(reused.reference.id, first.reference.id);
    assert.equal(reused.newCredential, false);
    assert.equal(readOperationalSearchSession(new Request(req.url, {
      method: "POST", headers: { origin: "https://kurioticket.com", cookie: operationalSessionCookieName + "=" + first.credential },
    }), now + 30 * 60 * 1000 + 1, "staging"), null);
    assert.equal(readOperationalSearchSession(new Request(req.url, {
      method: "POST", headers: { origin: "https://kurioticket.com", cookie: operationalSessionCookieName + "=" + first.credential },
    }), now + 300, "production"), null);
    assert.equal(prepareOperationalSearchSession(new Request(req.url, { method: "POST", headers: { origin: "https://attacker.example" } }), now, "staging"), null);
    assert.equal(prepareOperationalSearchSession(new Request(req.url, { method: "POST" }), now, "staging"), null);
  } finally {
    if (priorSecret === undefined) delete process.env.AUTH_SECRET; else process.env.AUTH_SECRET = priorSecret;
    if (priorUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL; else process.env.NEXT_PUBLIC_APP_URL = priorUrl;
  }
});

test("native continuity sends signed credentials without storing browser cookies", () => {
  const priorSecret = process.env.AUTH_SECRET;
  try {
    process.env.AUTH_SECRET = "test-native-search-session-secret-not-production";
    const now = Date.UTC(2026, 9, 27, 10, 0, 0);
    const req = new Request("https://kurioticket.com/api/cars/search", {
      method: "POST", headers: { "x-mobile-platform": "android" },
    });
    const first = prepareOperationalSearchSession(req, now, "staging");
    assert.ok(first);
    const response = attachOperationalSearchSession(Response.json({ ok: true }), first);
    assert.equal(response.headers.get("set-cookie"), null);
    assert.equal(response.headers.get("x-kt-search-session"), first.credential);
    const again = prepareOperationalSearchSession(new Request(req.url, {
      method: "POST", headers: { "x-mobile-platform": "android", "x-kt-search-session": first.credential },
    }), now + 5000, "staging");
    assert.equal(again?.reference.id, first.reference.id);
  } finally {
    if (priorSecret === undefined) delete process.env.AUTH_SECRET; else process.env.AUTH_SECRET = priorSecret;
  }
});

test("native guest search continuity is platform-bound, short-lived and not a browser credential", () => {
  const prior = process.env.AUTH_SECRET;
  process.env.AUTH_SECRET = "test-native-guest-attribution-secret-at-least-32-characters";
  try {
    const now = Date.UTC(2026, 10, 20, 12);
    for (const platform of ["ios", "android"] as const) {
      const url = "https://kurioticket.com/api/flights/search";
      const firstRequest = new Request(url, { method: "POST", headers: { "x-mobile-platform": platform, "x-kt-search-protocol": "v2" } });
      const prepared = prepareOperationalSearchSession(firstRequest, now, "staging");
      assert.ok(prepared);
      assert.equal(prepared.transport, "native");
      assert.equal(prepared.guestNativeAttribution, true);
      assert.equal(prepared.reference.nativePlatform, platform);
      assert.match(prepared.credential, /^v2\./);
      const response = attachOperationalSearchSession(Response.json({ ok: true }), prepared);
      assert.equal(response.headers.get("set-cookie"), null);
      assert.equal(response.headers.get("x-kt-search-session"), prepared.credential);

      const headers = { "x-mobile-platform": platform, "x-kt-search-protocol": "v2", "x-kt-search-session": prepared.credential };
      const continued = new Request(url, { method: "POST", headers });
      assert.equal(readOperationalSearchSession(continued, now + 1000, "staging")?.nativePlatform, platform);
      assert.equal(prepareOperationalSearchSession(continued, now + 1000, "staging")?.newCredential, false);
      assert.equal(readOperationalSearchSession(continued, now + 1000, "production"), null);
      assert.equal(readOperationalSearchSession(continued, now + 30 * 60_000 + 1, "staging"), null);

      const other = platform === "ios" ? "android" : "ios";
      const switchRequest = new Request(url, { method: "POST", headers: { ...headers, "x-mobile-platform": other } });
      assert.equal(readOperationalSearchSession(switchRequest, now + 1000, "staging"), null);
      assert.equal(prepareOperationalSearchSession(switchRequest, now + 1000, "staging"), null);
      const forgedRequest = new Request(url, { method: "POST", headers: { ...headers,
        "x-kt-search-session": prepared.credential.slice(0, -1) + (prepared.credential.endsWith("Z") ? "Y" : "Z") } });
      assert.equal(readOperationalSearchSession(forgedRequest, now + 1000, "staging"), null);
      assert.equal(prepareOperationalSearchSession(forgedRequest, now + 1000, "staging")?.guestNativeAttribution, false);
      const browserVariants: Array<Record<string, string>> = [{ origin: "https://kurioticket.com" }, { "sec-fetch-site": "same-origin" }];
      for (const browser of browserVariants) {
        const spoofed = new Request(url, { method: "POST", headers: { ...headers, ...browser } });
        assert.equal(readOperationalSearchSession(spoofed, now + 1000, "staging"), null);
        assert.equal(prepareOperationalSearchSession(spoofed, now + 1000, "staging"), null);
      }
    }
  } finally {
    if (prior === undefined) delete process.env.AUTH_SECRET; else process.env.AUTH_SECRET = prior;
  }
});

test("installed native v1 clients retain signed guest session continuity without a capability header", () => {
  const old = process.env.AUTH_SECRET;
  process.env.AUTH_SECRET = "test-native-legacy-compatibility-secret-at-least-32-characters";
  try {
    const now = Date.UTC(2026, 10, 20, 12);
    for (const platform of ["android", "ios"] as const) {
      const url = "https://kurioticket.com/api/flights/search";
      const oldClient = new Request(url, { method: "POST", headers: { "x-mobile-platform": platform } });
      const first = prepareOperationalSearchSession(oldClient, now, "staging");
      assert.ok(first);
      assert.match(first.credential, /^v1\./);
      assert.equal(first.guestNativeAttribution, false);
      assert.equal(first.reference.nativePlatform, undefined);
      const secondRequest = new Request(url, { method: "POST", headers: {
        "x-mobile-platform": platform, "x-kt-search-session": first.credential,
      } });
      assert.equal(readOperationalSearchSession(secondRequest, now + 1000, "staging")?.id, first.reference.id);
      const again = prepareOperationalSearchSession(secondRequest, now + 1000, "staging");
      assert.equal(again?.newCredential, false);
      assert.equal(again?.reference.id, first.reference.id);
      assert.equal(again?.guestNativeAttribution, false);
      assert.equal(attachOperationalSearchSession(Response.json({ ok: true }), again).headers.get("x-kt-search-session"), null);
      const upgradeRequest = new Request(url, { method: "POST", headers: {
        "x-mobile-platform": platform, "x-kt-search-protocol": "v2", "x-kt-search-session": first.credential,
      } });
      const upgraded = prepareOperationalSearchSession(upgradeRequest, now + 1000, "staging");
      assert.ok(upgraded);
      assert.match(upgraded.credential, /^v2\./);
      assert.equal(upgraded.reference.id, first.reference.id, "upgrade retains operational guest correlation");
      assert.equal(upgraded.reference.nativePlatform, platform);
      assert.equal(upgraded.guestNativeAttribution, true);
    }
  } finally {
    if (old === undefined) delete process.env.AUTH_SECRET; else process.env.AUTH_SECRET = old;
  }
});

test("fresh opted-out guests receive one short-lived operational session for flight, hotel and car searches", () => {
  const prevSecret = process.env.AUTH_SECRET;
  const prevUrl = process.env.NEXT_PUBLIC_APP_URL;
  process.env.AUTH_SECRET = "server-only-test-secret-for-operational-guest-searches";
  process.env.NEXT_PUBLIC_APP_URL = "https://staging.kurioticket.com";
  try {
    const now = Date.UTC(2026, 10, 21, 12, 0, 0);
    for (const product of ["flights", "hotels", "cars"] as const) {
      const path = "/api/" + product + "/search";
      const request = new Request("https://staging.kurioticket.com" + path, {
        method: "POST",
        headers: {
          origin: "https://staging.kurioticket.com",
          "sec-fetch-site": "same-origin",
          cookie: "kt_analytics_denied=1",
        },
      });
      const first = prepareOperationalSearchSession(request, now, "staging");
      assert.ok(first, "first-party " + product + " search must receive operational attribution despite analytics opt-out");
      assert.equal(first.transport, "web");
      assert.equal(first.newCredential, true);
      const response = attachOperationalSearchSession(Response.json({ results: [] }), first);
      const header = response.headers.get("set-cookie") || "";
      assert.ok(header.startsWith(operationalSessionCookieName + "="));
      assert.match(header, /HttpOnly; SameSite=Lax/);
      assert.equal(response.headers.get("X-Kt-Search-Session"), null, "browser never receives readable session header");
      const returning = prepareOperationalSearchSession(new Request(request.url, {
        method: "POST", headers: {
          origin: "https://staging.kurioticket.com",
          "sec-fetch-site": "same-origin",
          cookie: "kt_analytics_denied=1; " + operationalSessionCookieName + "=" + first.credential,
        },
      }), now + 1000, "staging");
      assert.equal(returning?.reference.id, first.reference.id);
      assert.equal(returning?.newCredential, false);
    }
  } finally {
    if (prevSecret === undefined) delete process.env.AUTH_SECRET; else process.env.AUTH_SECRET = prevSecret;
    if (prevUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL; else process.env.NEXT_PUBLIC_APP_URL = prevUrl;
  }
});

test("missing first-party proof is unattributed rather than creating a false guest", () => {
  const prevSecret = process.env.AUTH_SECRET;
  process.env.AUTH_SECRET = "server-only-test-secret-for-operational-guest-searches";
  try {
    const now = Date.UTC(2026, 10, 21, 12);
    const url = "https://staging.kurioticket.com/api/cars/search";
    const untrusted: Headers[] = [new Headers(), new Headers({ origin: "https://external.example" }), new Headers({ "sec-fetch-site": "cross-site" })];
    for (const headers of untrusted) {
      const request = new Request(url, { method: "POST", headers });
      assert.equal(prepareOperationalSearchSession(request, now, "staging"), null);
    }
  } finally {
    if (prevSecret === undefined) delete process.env.AUTH_SECRET; else process.env.AUTH_SECRET = prevSecret;
  }
});

test("a misconfigured short AUTH_SECRET does not suppress a valid server-side fallback", () => {
  const primary = process.env.AUTH_SECRET;
  const fallback = process.env.NEXTAUTH_SECRET;
  const publicUrl = process.env.NEXT_PUBLIC_APP_URL;
  try {
    process.env.AUTH_SECRET = "too-short";
    process.env.NEXTAUTH_SECRET = "valid-fallback-server-only-auth-secret-at-least-32-chars";
    process.env.NEXT_PUBLIC_APP_URL = "https://staging.kurioticket.com";
    const now = Date.UTC(2026, 10, 21, 14);
    const req = new Request("https://staging.kurioticket.com/api/hotels/search", {
      method: "POST", headers: { origin: "https://staging.kurioticket.com" },
    });
    const prepared = prepareOperationalSearchSession(req, now, "staging");
    assert.ok(prepared);
    const returning = new Request(req.url, { method: "POST", headers: {
      origin: "https://staging.kurioticket.com",
      cookie: operationalSessionCookieName + "=" + prepared.credential,
    } });
    assert.equal(readOperationalSearchSession(returning, now + 1000, "staging")?.id, prepared.reference.id);
  } finally {
    if (primary === undefined) delete process.env.AUTH_SECRET; else process.env.AUTH_SECRET = primary;
    if (fallback === undefined) delete process.env.NEXTAUTH_SECRET; else process.env.NEXTAUTH_SECRET = fallback;
    if (publicUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL; else process.env.NEXT_PUBLIC_APP_URL = publicUrl;
  }
});


test("operational consent observations are not grants and require the corresponding transport", () => {
  const at = new Date("2026-12-05T10:00:00Z");
  const reference = { id: "12345678-1234-4123-8123-123456789abc", expiresAt: at, environment: "staging" as const };
  const request = (headers: Record<string, string>) => new Request("https://kurioticket.com/api/cars/search", { headers });
  const browser = { "sec-fetch-site": "same-origin", cookie: "kt_analytics_denied=1" };
  assert.equal(operationalSessionMetadata(reference, request(browser)).analyticsRefusalObserved, true);
  const undecided = operationalSessionMetadata(reference, request({ ...browser, cookie: "kt_analytics_denied=undecided" }));
  assert.equal(undecided.analyticsUndecidedObserved, true);
  assert.equal(undecided.analyticsRefusalObserved, undefined);
  const accountBlock = operationalSessionMetadata(reference, request({ ...browser, cookie: "kt_analytics_denied=account" }));
  assert.equal(accountBlock.analyticsUndecidedObserved, undefined);
  assert.equal(accountBlock.analyticsRefusalObserved, undefined);
  assert.equal(operationalSessionMetadata(reference, request({ "sec-fetch-site": "same-origin" })).analyticsRefusalObserved, undefined);
  const native = { ...reference, nativePlatform: "android" as const };
  assert.equal(operationalSessionMetadata(native, request({ "x-mobile-platform": "android", "x-kt-analytics-choice": "declined" })).analyticsRefusalObserved, true);
  assert.equal(operationalSessionMetadata(native, request({ "x-mobile-platform": "android", "x-kt-analytics-choice": "undecided" })).analyticsUndecidedObserved, true);
  assert.equal(operationalSessionMetadata(native, request({ "x-mobile-platform": "ios", "x-kt-analytics-choice": "declined" })).analyticsRefusalObserved, undefined);
  assert.equal(operationalSessionMetadata(native, request({ "x-mobile-platform": "android", "sec-fetch-site": "same-origin", "x-kt-analytics-choice": "declined" })).analyticsRefusalObserved, undefined);
  assert.deepEqual(operationalSessionMetadata(native, request({ "x-mobile-platform": "android", "x-kt-analytics-choice": "granted" })), operationalSessionMetadata(native));
});
