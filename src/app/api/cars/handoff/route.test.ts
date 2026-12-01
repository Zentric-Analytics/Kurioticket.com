import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const route = readFileSync(new URL("./route.ts", import.meta.url), "utf8");

test("Car handoff checks browser origin or a signed native operational session before cache and writes", () => {
  const browserGuard = route.indexOf('origin && isSameOriginRequest(request)');
  const fetchSiteGuard = route.indexOf('request.headers.get("sec-fetch-site") === "same-origin"');
  const nativeGuard = route.indexOf('!origin ? readOperationalSearchSession(request) : null');
  const cacheRead = route.indexOf('getProviderResult<NormalizedCarResult>("car", body.resultId)');
  const persist = route.indexOf("await recordProviderHandoffActivity(request,");
  assert.ok(nativeGuard > 0 && browserGuard > nativeGuard && fetchSiteGuard > browserGuard);
  assert.ok(cacheRead > fetchSiteGuard && persist > cacheRead);
  assert.match(route, /!request.headers.has\("authorization"\) && !request.headers.has\("x-mobile-platform"\)/);
  assert.match(route, /if \(!browser && !native\) \{/);
});

test("Car handoff rate limits and bounds requests before provider lookup", () => {
  assert.match(route, /checkRateLimit\(\x60car-handoff:ip:/);
  assert.match(route, /checkRateLimit\("car-handoff:global"/);
  assert.match(route, /status: 429/);
  assert.match(route, /readBoundedJsonBody\(request, 2048\)/);
  assert.match(route, /handoffTrackingId\(body\.handoffId\)/);
  assert.ok(route.indexOf('readBoundedJsonBody(request, 2048)') < route.indexOf('getProviderResult<NormalizedCarResult>("car", body.resultId)'));
});

test("Car handoff correlation uses validated UUID and server-owned offer", () => {
  assert.match(route, /handoffTrackingId\(body\.requestId\)/);
  assert.match(route, /const operationalRequestId = native \? handoffTrackingId\(body\.operationalRequestId\)/);
  assert.match(route, /if \(native && !operationalRequestId\) \{/);
  assert.match(route, /handoffTrackingId\(body\.requestId\) === operationalRequestId/);
  assert.match(route, /car\.offers\.find\(item => item\.id === body\.offerId\)/);
  assert.match(route, /recordProviderHandoffActivity\(request,/);
});

test("native cars require the exact server-cached result, native session and search request", () => {
  const search = readFileSync(new URL("../search/route.ts", import.meta.url), "utf8");
  assert.match(search, /reference\?\.nativePlatform[\s\S]*?nativeHandoffSearch: \{ requestId, sessionId: reference\.id, environment: reference\.environment \}/);
  assert.match(route, /native \? await getProviderResultWithContext<NormalizedCarResult>\("car", body\.resultId\)/);
  assert.match(route, /provenance\.requestId !== operationalRequestId \|\| provenance\.sessionId !== nativeSession\?\.id[\s\S]*?provenance\.environment !== nativeSession\?\.environment/);
  assert.match(route, /car\.id !== body\.resultId/);
});
