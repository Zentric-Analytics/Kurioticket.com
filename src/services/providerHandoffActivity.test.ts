import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { prepareProviderHandoffEvidence, recordProviderHandoffActivity, type ProviderHandoffActivity } from "./providerHandoffActivity";
import { createHandoffSearchBinding, handoffSearchProof } from "./handoffSearchBinding";
import { createProviderHandoffStore, type AttributedHandoff } from "./providerHandoffStore";
import { operationalSessionCookieName, operationalSessionHeaderName, prepareOperationalSearchSession } from "@/lib/operationalSearchSession";
import { issueBrowserActivityConfirmation } from "@/lib/visitor-identity";
import { analyticsConfirmationHeader, analyticsConfirmationVersion, visitorDenialCookieName } from "@/lib/visitor-consent-constants";
import { networkLocationRecordedIp } from "@/lib/networkLocationObservation";
import { resolveObservedActivityIdentity } from "@/services/requestActivityIdentity";
import { resultHandoffProtocol, resultHandoffProtocolHeader } from "@/lib/resultHandoffAuthorizationWire";
import { makeLegacyResultHandoffAuthorizationFixture, makeResultHandoffAuthorizationFixture } from "@/test-support/resultHandoffAuthorizationFixture";

const handoff: ProviderHandoffActivity = {
  type: "hotel", provider: "Test provider", route: "Lagos", price: 120, currency: "USD",
  destinationUrl: "https://provider.example/verified-offer", sourcePage: "hotel-details", resultId: "offer-123",
};
const request = new Request("https://kurioticket.com/api/redirect", {
  headers: { cookie: `kt_visitor=${"s".repeat(43)}` },
});

test("handoff capture is independently gated and country enrichment runs only for a newly created record", async () => {
  const secret = "fixture-edge-secret-for-handoff-tests-only";
  const config = { BOT_EDGE_SECRET: secret, ADMIN_HANDOFF_NETWORK_LOCATION_ENABLED: "false",
    IPINFO_TOKEN: "fixture" };
  const previous = Object.keys(config).map(key => [key, process.env[key]] as const);
  Object.assign(process.env, config);
  const incoming = new Request(request.url, { headers: {
    "x-kurioticket-edge-auth": secret,
    "x-kurioticket-edge-version": "1",
    "x-kurioticket-edge-ip": "2606:4700:4700::1111",
    "x-kurioticket-edge-country": "NG",
    "x-kurioticket-edge-city": "Abuja",
  } });
  const at = new Date("2026-12-08T10:00:00.000Z");
  const writes: AttributedHandoff[] = [];
  const jobs: Array<() => Promise<void>> = [];
  let created = true;
  const deps = {
    identity: async () => ({ userId: "fixture-account", visitorId: null, applicationSource: "IOS" as const }),
    redirect: async (input: AttributedHandoff) => {
      writes.push(input);
      return { id: "fixture-handoff", created, userId: input.userId, visitorId: null, correlation: "unavailable" };
    },
    event: async () => {},
  };
  const record = () => recordProviderHandoffActivity(incoming, handoff, deps,
    { references: [], requestedAt: +at, acceptedAt: +at }, work => { jobs.push(work); });
  try {
    await record();
    assert.equal(writes[0].networkLocation, undefined);
    assert.equal(jobs.length, 0);

    process.env.ADMIN_HANDOFF_NETWORK_LOCATION_ENABLED = "true";
    await record();
    assert.equal(writes[1].networkLocation?.countryCode, null);
    assert.equal(writes[1].networkLocation?.observedAt, at.toISOString());
    assert.equal(networkLocationRecordedIp(writes[1].networkLocation), "2606:4700:4700::1111");
    assert.equal(jobs.length, 1);

    created = false;
    await record();
    assert.equal(jobs.length, 1);
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("verified staging Render handoffs enqueue a country lookup for the exact accepted IP without a Worker", async () => {
  const staging = "https://staging.kurioticket.com";
  const config = {
    RENDER: "true", RENDER_SERVICE_ID: "srv-dabmo50jo6nc73881d60", TRAVEL_PROVIDER_MODE: "staging",
    NEXT_PUBLIC_APP_URL: staging, NEXTAUTH_URL: staging, ADMIN_NETWORK_LOCATION_RENDER_INGRESS_VERIFIED: "true",
    ADMIN_HANDOFF_NETWORK_LOCATION_ENABLED: "true",
    IPINFO_TOKEN: "render-handoff-fixture-token", BOT_REQUIRE_EDGE: "false",
  };
  const previous = [...Object.keys(config), "BOT_EDGE_SECRET", "DATABASE_URL"].map(key => [key, process.env[key]] as const);
  const originalFetch = globalThis.fetch;
  Object.assign(process.env, config);
  delete process.env.BOT_EDGE_SECRET;
  delete process.env.DATABASE_URL;
  let lookups = 0;
  globalThis.fetch = async url => {
    assert.equal(new URL(String(url)).pathname, "/lite/9.9.9.11");
    lookups++;
    return Response.json({ country_code: "NG" });
  };
  try {
    const incoming = new Request(staging + "/api/redirect", { method: "POST", headers: {
      "rndr-id": "render-request-fixture", "cf-connecting-ip": "9.9.9.11", "cf-ipcountry": "US",
    } });
    const acceptedAt = Date.now();
    const writes: AttributedHandoff[] = [];
    const jobs: Array<() => Promise<void>> = [];
    await recordProviderHandoffActivity(incoming, handoff, {
      identity: async () => ({ userId: null, visitorId: null, applicationSource: "ANDROID" }),
      redirect: async (value) => {
        writes.push(value);
        return { id: "render-handoff-fixture", created: true, userId: null, visitorId: null, correlation: "unavailable" };
      },
      event: async () => {},
    }, { references: [], requestedAt: acceptedAt, acceptedAt }, complete => jobs.push(complete));
    assert.equal(writes.length, 1);
    assert.equal(writes[0].networkLocation?.observedAt, new Date(acceptedAt).toISOString());
    assert.equal(writes[0].networkLocation?.countryCode, null);
    assert.equal(networkLocationRecordedIp(writes[0].networkLocation), "9.9.9.11");
    assert.equal(lookups, 0);
    assert.equal(jobs.length, 1);
    await jobs[0]();
    assert.equal(lookups, 1);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("guest handoffs persist the same visitor identity in the canonical log and analytics event", async () => {
  let redirect: unknown;
  let event: unknown;
  await recordProviderHandoffActivity(request, handoff, {
    identity: async () => ({ userId: null, visitorId: "guest-123" }),
    redirect: async (value) => { redirect = value; },
    event: async (value) => { event = value; },
  });
  assert.deepEqual(redirect, { ...handoff, userId: null, visitorId: "guest-123" });
  assert.deepEqual(event, {
    userId: null, visitorId: "guest-123", applicationSource: "UNKNOWN", type: "REDIRECT", name: "hotel_partner_redirect",
    metadata: { applicationSource: "UNKNOWN", provider: "Test provider", route: "Lagos" },
  });
  assert.ok(!JSON.stringify([redirect, event]).includes("s".repeat(43)), "raw visitor credentials never enter stored records");
});

test("signed-in and non-consenting handoffs preserve authoritative account attribution", async () => {
  let recorded: unknown;
  let optionalCalls = 0;
  await recordProviderHandoffActivity(request, { ...handoff, type: "flight" }, {
    identity: async () => ({ userId: "account-123", visitorId: null }),
    redirect: async (value) => { recorded = value; },
    event: async () => { optionalCalls++; },
    journey: async () => { optionalCalls++; return null; },
  });
  assert.equal(optionalCalls, 0);
  assert.deepEqual(recorded, { ...handoff, type: "flight", userId: "account-123", visitorId: null });
});

test("a delayed browser handoff keeps operational delivery while stale confirmation cannot touch the replacement Visitor", async () => {
  const originalToken = "s".repeat(43);
  const replacementToken = "r".repeat(43);
  const headers = new Headers({ cookie: `kt_visitor=${replacementToken}`, origin: "https://kurioticket.com" });
  const negotiate = new Request(request.url, { headers: { [analyticsConfirmationHeader]: analyticsConfirmationVersion } });
  const old = issueBrowserActivityConfirmation(negotiate, originalToken, "old-account").confirmation!;
  const current = issueBrowserActivityConfirmation(negotiate, replacementToken, "new-account").confirmation!;
  let touches = 0;
  let optional = 0;
  const owners: Array<{ userId: string | null; visitorId: string | null }> = [];
  const dependencies = {
    identity: (incoming: Request) => resolveObservedActivityIdentity(incoming, {
      web: async () => ({ userId: "new-account" }), mobile: async () => null,
      visitor: async () => { touches += 1; return "replacement-visitor"; },
    }),
    redirect: async ({ userId, visitorId }: { userId: string | null; visitorId: string | null }) => {
      owners.push({ userId, visitorId });
      return "verified-handoff";
    },
    event: async () => { optional += 1; },
    journey: async () => { optional += 1; return null; },
  };
  for (const proof of [null, old.proof, current.proof]) {
    if (proof) headers.set(analyticsConfirmationHeader, proof);
    await recordProviderHandoffActivity(new Request(request.url, { method: "POST", headers }), handoff, dependencies);
  }
  assert.deepEqual(owners, [
    { userId: "new-account", visitorId: null },
    { userId: "new-account", visitorId: null },
    { userId: "new-account", visitorId: "replacement-visitor" },
  ]);
  assert.equal(touches, 1);
  assert.equal(optional, 2);
  assert.doesNotMatch(JSON.stringify(owners), new RegExp(old.proof));
});

test("an optional analytics failure does not lose the independent handoff record or reject", async () => {
  let persisted = false;
  await assert.doesNotReject(recordProviderHandoffActivity(request, handoff, {
    identity: async () => ({ userId: null, visitorId: "visitor" }),
    redirect: async () => { persisted = true; },
    event: async () => { throw new Error("analytics unavailable"); },
  }));
  assert.equal(persisted, true);
});

test("a consented handoff is appended to the search journey after its redirect log is stored", async () => {
  let journey: unknown;
  await recordProviderHandoffActivity(request, handoff, {
    identity: async () => ({ userId: null, visitorId: "guest-123" }),
    redirect: async () => "redirect-123",
    event: async () => {},
    journey: async (value) => { journey = value; return null; },
  });

  assert.deepEqual(journey, {
    visitorId: "guest-123",
    userId: null,
    type: "PROVIDER_HANDOFF_STARTED",
    eventKey: "redirect:redirect-123",
    product: "HOTEL",
    provider: "Test provider",
    redirectLogId: "redirect-123",
    metadata: { applicationSource: "UNKNOWN", sourcePage: "/hotel-details", resultId: "offer-123" },
  });
});

test("verified car handoffs use the shared redirect record and CAR journey product", async () => {
  let record: unknown;
  let journey: unknown;
  let event: unknown;
  const car = { ...handoff, type: "car" as const, sourcePage: "/cars/details", resultId: "car-123" };
  await recordProviderHandoffActivity(request, car, {
    identity: async () => ({ userId: null, visitorId: "guest-123" }),
    redirect: async value => { record = value; return "car-redirect-123"; },
    event: async value => { event = value; },
    journey: async value => { journey = value; return null; },
  });
  assert.deepEqual(record, { ...car, userId: null, visitorId: "guest-123" });
  assert.equal((event as { name: string }).name, "car_partner_redirect");
  assert.equal((journey as { product: string }).product, "CAR");
  assert.equal((journey as { redirectLogId: string }).redirectLogId, "car-redirect-123");
});

test("session lookup failure cannot manufacture account ownership", async () => {
  await recordProviderHandoffActivity(request, handoff, {
    identity: async () => { throw new Error("session unavailable"); },
    redirect: async (value) => {
      assert.equal(value.userId, null);
      assert.equal(value.visitorId, null);
    },
    event: async () => {},
  });
});

test("signed-in handoff journeys carry authoritative accounts and only the source route template", async () => {
  await recordProviderHandoffActivity(request, { ...handoff, sourcePage: "/hotels/details/provider-result?token=private#account" }, {
    identity: async () => ({ userId: "account-a", visitorId: "linked-visitor" }),
    redirect: async () => "redirect-123",
    event: async () => {},
    journey: async (value) => {
      assert.equal(value.userId, "account-a");
      assert.equal(value.visitorId, "linked-visitor");
      assert.deepEqual(value.metadata, { applicationSource: "UNKNOWN", sourcePage: "/hotels/details", resultId: "offer-123" });
      return null;
    },
  });
});

test("an unrecognized source is omitted from the recorded handoff journey and log", async () => {
  const rows: Array<{ sourcePage: string; destinationUrl: string }> = [];
  const tx = {
    $queryRaw: async () => [],
    visitor: { findUnique: async () => ({ currentUserId: null, trackingDisabledAt: null, identityLinks: [], consentStatus: "GRANTED" }) },
    redirectLog: { create: async ({ data }: { data: typeof rows[number] }) => {
      rows.push(data);
      return { id: "redirect-123" };
    } },
  };
  type Database = NonNullable<ReturnType<Parameters<typeof createProviderHandoffStore>[0]>>;
  const database = { $transaction: async (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx) } as unknown as Database;
  const store = createProviderHandoffStore(() => database);
  let journeyMetadata: unknown;
  await recordProviderHandoffActivity(request, { ...handoff, sourcePage: "/account/private-reference" }, {
    identity: async () => ({ userId: null, visitorId: "guest-123" }),
    redirect: store.recordRedirect,
    event: async () => {},
    journey: async value => { journeyMetadata = value.metadata; return null; },
  });

  assert.equal(rows.length, 1);
  assert.equal(rows[0].sourcePage, "unknown");
  assert.equal(rows[0].destinationUrl, handoff.destinationUrl);
  assert.deepEqual(journeyMetadata, { applicationSource: "UNKNOWN", resultId: "offer-123" });
});

test("a validated handoff receipt carries exact search correlation and retries do not duplicate analytics", async () => {
  let events = 0;
  let journey: unknown;
  await recordProviderHandoffActivity(request, handoff, {
    identity: async () => ({ userId: "account-a", visitorId: "linked-visitor" }),
    redirect: async () => ({ id: "redirect-123", created: false, visitorId: "linked-visitor", userId: "account-a", searchHistoryId: "search-123", correlation: "linked" }),
    event: async () => { events += 1; },
    journey: async value => { journey = value; return null; },
  });
  assert.equal(events, 0);
  assert.deepEqual(journey, {
    visitorId: "linked-visitor", userId: "account-a", type: "PROVIDER_HANDOFF_STARTED",
    eventKey: "redirect:redirect-123", product: "HOTEL", provider: "Test provider",
    redirectLogId: "redirect-123", searchHistoryId: "search-123",
    metadata: { applicationSource: "UNKNOWN", sourcePage: "/hotel-details", resultId: "offer-123" },
  });
});

test("withdrawal during deferred correlation cannot restore stale visitor attribution", async () => {
  let optionalCalls = 0;
  await recordProviderHandoffActivity(request, handoff, {
    identity: async () => ({ userId: "account-a", visitorId: "withdrawn-visitor" }),
    redirect: async () => ({ id: "redirect-123", created: true, visitorId: null, userId: "account-a", searchHistoryId: null, correlation: "unavailable" }),
    event: async () => { optionalCalls++; },
    journey: async () => { optionalCalls++; return null; },
  });
  assert.equal(optionalCalls, 0);
});

test("supplementary evidence requires live original guest transfer authorization at acceptance", async t => {
  const secret = process.env.AUTH_SECRET;
  const mode = process.env.TRAVEL_PROVIDER_MODE;
  process.env.AUTH_SECRET = "synthetic-guest-transfer-acceptance-secret";
  process.env.TRAVEL_PROVIDER_MODE = "staging";
  t.after(() => {
    if (secret === undefined) delete process.env.AUTH_SECRET; else process.env.AUTH_SECRET = secret;
    if (mode === undefined) delete process.env.TRAVEL_PROVIDER_MODE; else process.env.TRAVEL_PROVIDER_MODE = mode;
  });

  const issuedAt = 1_800_000_000_000;
  const headers = { "x-mobile-platform": "ios", "x-kt-search-protocol": "v2" };
  const search = new Request("https://staging.kurioticket.com/api/hotels/search", { headers });
  const session = prepareOperationalSearchSession(search, issuedAt);
  assert.ok(session);
  const binding = createHandoffSearchBinding({ requestId: randomUUID(), originProduct: "hotel", request: search,
    identity: { userId: null }, session, now: issuedAt });
  assert.ok(binding);
  const { correlationProof: proof } = handoffSearchProof(binding);
  assert.ok(proof);
  const expiresAt = session.reference.expiresAt.getTime();
  const requestedAt = expiresAt - 2;
  const incoming = new Request("https://staging.kurioticket.com/api/redirect", {
    headers: { ...headers, [operationalSessionHeaderName]: session.credential, authorization: "Bearer synthetic-account-session" },
  });
  const rows: AttributedHandoff[] = [];
  const deps = {
    identity: async () => ({ userId: "registered-user", visitorId: null }),
    redirect: async (input: AttributedHandoff) => { rows.push(input); },
    event: async () => assert.fail("no optional events"),
  };
  const evidence = { binding, proof, references: [binding.requestId], requestedAt,
    selection: { resultId: handoff.resultId, expiresAt: expiresAt + 1000 } };

  let visitorReady = false;
  const prepared = prepareProviderHandoffEvidence(incoming, handoff, { ...evidence, acceptedAt: expiresAt - 1 }, async (_request, _deps, beforeVisitor) => {
    assert.ok(beforeVisitor);
    await beforeVisitor;
    visitorReady = true;
    return deps.identity();
  });
  assert.equal(visitorReady, false);
  await recordProviderHandoffActivity(incoming, handoff, deps, prepared);
  assert.equal(visitorReady, true);
  await recordProviderHandoffActivity(incoming, handoff, deps, { ...evidence, acceptedAt: expiresAt });
  await recordProviderHandoffActivity(incoming, handoff, deps, { ...evidence, acceptedAt: expiresAt - 1, authorizationExpiresAt: expiresAt - 1 });
  assert.deepEqual(rows.map(row => row.verifiedSearch?.owner), ["guest-to-registered", "guest-to-registered", "guest-to-registered"]);
  assert.deepEqual(rows.map(row => row.acceptedSearchResult?.acceptedAtMs), [expiresAt - 1, undefined, undefined]);
  assert.deepEqual(rows.map(row => row.operationalSessionId), [session.reference.id, undefined, session.reference.id]);
  assert.ok(rows.every(row => row.originatingGuestSessionId === undefined && row.guestTransferSessionExpiresAtMs === expiresAt));
});

test("replacement verification records authoritative acceptance after legacy evidence expires and never downgrades conflicting proofs", async t => {
  const names = ["AUTH_SECRET", "TRAVEL_RESULT_HANDOFF_AUTHORIZATION_SECRET", "TRAVEL_PROVIDER_MODE"] as const;
  const previous = Object.fromEntries(names.map(name => [name, process.env[name]]));
  t.after(() => {
    for (const name of names) {
      if (previous[name] === undefined) delete process.env[name]; else process.env[name] = previous[name];
    }
  });
  const legacyKey = "synthetic-prior-v2-replacement-recording-key";
  process.env.AUTH_SECRET = "synthetic-auth-replacement-recording-fixture";
  process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_SECRET = legacyKey;
  process.env.TRAVEL_PROVIDER_MODE = "staging";
  const { issueResultHandoffAuthorization } = makeResultHandoffAuthorizationFixture(() => true);
  const acceptedAt = 1_800_000_000_000;
  t.mock.method(Date, "now", () => acceptedAt);
  for (const transport of ["ios", "android"] as const) {
    const incoming = new Request("https://staging.kurioticket.com/api/redirect", { headers: {
      "x-mobile-platform": transport, "x-kt-search-protocol": "v2", [resultHandoffProtocolHeader]: resultHandoffProtocol,
    } });
    const binding = { requestId: randomUUID(), bindingId: randomUUID(), sessionId: randomUUID(),
      originProduct: "hotel", transport, environment: "staging", userId: null, expiresAt: acceptedAt - 100 } as const;
    const scope = randomUUID();
    const resultHandoffAuthorization = transport === "android"
      ? makeLegacyResultHandoffAuthorizationFixture(binding, scope, acceptedAt + 2000, legacyKey)
      : (await issueResultHandoffAuthorization(binding, scope, acceptedAt + 2000, incoming)).resultHandoffAuthorization;
    assert.ok(resultHandoffAuthorization);
    const evidence = { binding, references: [binding.requestId], requestedAt: acceptedAt - 10, acceptedAt,
      authorizationExpiresAt: acceptedAt - 20, authorizationScope: scope, resultHandoffAuthorization,
      selection: { resultId: handoff.resultId, expiresAt: acceptedAt + 1000, generation: { id: scope } } };
    const recorded: AttributedHandoff[] = [];
    const deps = { identity: async () => ({ visitorId: null, userId: null, applicationSource: "UNKNOWN" as const }),
      redirect: async (value: AttributedHandoff) => { recorded.push(value); }, event: async () => assert.fail("no optional Analytics") };
    await recordProviderHandoffActivity(incoming, handoff, deps, evidence);
    await recordProviderHandoffActivity(incoming, handoff, deps, { ...evidence, resultHandoffAuthorization: "invalid" });
    await recordProviderHandoffActivity(incoming, handoff, deps, { ...evidence, proof: "conflicting-legacy-proof" });
    await recordProviderHandoffActivity(incoming, handoff, deps, { ...evidence, resultHandoffAuthorization: undefined });
    const wrongTransport = new Request(incoming, { headers: { ...Object.fromEntries(incoming.headers),
      "x-mobile-platform": transport === "ios" ? "android" : "ios" } });
    await recordProviderHandoffActivity(wrongTransport, handoff, deps, evidence);
    assert.equal(recorded[0].applicationSource, transport === "ios" ? "IOS" : "ANDROID");
    assert.equal(recorded[0].verifiedSearch?.owner, "guest");
    assert.equal(recorded[0].originatingGuestSessionId, binding.sessionId);
    assert.equal(recorded[0].operationalSessionId, undefined);
    assert.equal(recorded[0].guestAccess, undefined);
    assert.equal(recorded[0].acceptedSearchResult?.acceptedAtMs, acceptedAt);
    assert.deepEqual(recorded[0].acceptedSearchResult?.authorization, { scope, expiresAtMs: acceptedAt + 2000 });
    assert.ok(!JSON.stringify(recorded).includes(resultHandoffAuthorization));
    assert.deepEqual(recorded.slice(1).map(row => row.correlationReason),
      ["invalid_result_reference", "invalid_result_reference", "expired_result_reference", "conflicting_evidence"]);
    assert.ok(recorded.slice(1).every(row => !row.verifiedSearch && !row.acceptedSearchResult
      && !row.originatingGuestSessionId && row.applicationSource === "UNKNOWN"));

    const liveLegacy = { ...evidence, binding: { ...binding, expiresAt: acceptedAt + 1000 }, authorizationExpiresAt: acceptedAt + 1000 };
    const { correlationProof } = handoffSearchProof(liveLegacy.binding);
    assert.ok(correlationProof);
    await recordProviderHandoffActivity(incoming, handoff, deps, { ...liveLegacy, proof: correlationProof, resultHandoffAuthorization: null });
    assert.equal(recorded.at(-1)?.correlationReason, "invalid_result_reference");
    assert.equal(recorded.at(-1)?.verifiedSearch, undefined);
    await recordProviderHandoffActivity(incoming, handoff, deps, { ...liveLegacy, proof: correlationProof, resultHandoffAuthorization: undefined });
    assert.equal(recorded.at(-1)?.verifiedSearch?.requestId, binding.requestId);
  }
});

test("valid V1 retains the original guest independently of current Web session and device", async t => {
  const names = ["AUTH_SECRET", "TRAVEL_PROVIDER_MODE", "NEXT_PUBLIC_APP_URL"] as const;
  const before = Object.fromEntries(names.map(name => [name, process.env[name]]));
  t.after(() => {
    for (const name of names) {
      if (before[name] === undefined) delete process.env[name]; else process.env[name] = before[name];
    }
  });
  process.env.AUTH_SECRET = "synthetic-web-device-original-search-secret";
  process.env.TRAVEL_PROVIDER_MODE = "staging";
  process.env.NEXT_PUBLIC_APP_URL = "https://staging.kurioticket.com";
  const origin = process.env.NEXT_PUBLIC_APP_URL;
  const startedAt = 1_800_000_000_000;
  const acceptedAt = startedAt + 31 * 60_000;
  const search = new Request(`${origin}/api/hotels/search`, { headers: { origin, "user-agent": "Mozilla/5.0 (Windows NT 10.0)" } });
  const original = prepareOperationalSearchSession(search, startedAt)!;
  const replacement = prepareOperationalSearchSession(search, acceptedAt - 1000)!;
  const binding = createHandoffSearchBinding({ requestId: randomUUID(), originProduct: "hotel", request: search,
    identity: { userId: null }, session: original, now: startedAt })!;
  const { correlationProof: proof } = handoffSearchProof(binding);
  assert.ok(proof);
  const evidence = { binding, proof, references: [binding.requestId], requestedAt: acceptedAt - 10, acceptedAt,
    selection: { resultId: handoff.resultId, expiresAt: acceptedAt + 1000 } };
  const records: AttributedHandoff[] = [];
  const deps = {
    identity: async () => ({ visitorId: null, userId: null, applicationSource: "UNKNOWN" as const }),
    redirect: async (value: AttributedHandoff) => { records.push(value); },
    event: async () => assert.fail("no optional Analytics"), journey: async () => assert.fail("no optional journey"),
  };
  const mobile = new Request(`${origin}/api/redirect`, { headers: { origin, "sec-ch-ua-mobile": "?1",
    cookie: `${operationalSessionCookieName}=${original.credential}; ${visitorDenialCookieName}=undecided` } });
  const desktop = new Request(`${origin}/api/redirect`, { headers: { origin, "user-agent": "Mozilla/5.0 (X11; Linux x86_64)",
    cookie: `${operationalSessionCookieName}=${replacement.credential}; ${visitorDenialCookieName}=undecided` } });
  await recordProviderHandoffActivity(mobile, handoff, deps, evidence);
  await recordProviderHandoffActivity(desktop, handoff, deps, evidence);
  await recordProviderHandoffActivity(desktop, handoff, deps, { ...evidence, proof: undefined });
  assert.deepEqual(records.map(row => row.originatingGuestSessionId), [original.reference.id, original.reference.id, undefined]);
  assert.deepEqual(records.map(row => row.operationalSessionId), [undefined, replacement.reference.id, replacement.reference.id]);
  assert.deepEqual(records.map(row => row.handoffDevice), [{ version: 1, platform: "mobile" }, { version: 1, platform: "desktop" }, undefined]);
  assert.deepEqual(records.map(row => row.analyticsUndecidedObserved), [undefined, true, true]);
  assert.equal(records[2].correlationReason, "identity_mismatch");
  assert.ok(!JSON.stringify(records).includes(proof));
  const durableEvidence = { ...evidence, requireDurable: true };
  const missing = await recordProviderHandoffActivity(mobile, handoff, { ...deps, redirect: async () => null }, durableEvidence);
  assert.equal(missing, false);
  const failed = await recordProviderHandoffActivity(mobile, handoff, { ...deps, redirect: async () => { throw new Error("storage unavailable"); } }, durableEvidence);
  assert.equal(failed, false);
  for (const correlation of ["linked", "pending", "rejected", "unavailable"] as const) {
    const redirect = async () => ({ id: "durable-handoff", correlation, userId: null, visitorId: null, created: true,
      searchHistoryId: correlation === "linked" ? "original-search" : null });
    assert.equal(await recordProviderHandoffActivity(mobile, handoff, { ...deps, redirect }, durableEvidence),
      correlation === "linked" || correlation === "pending" ? undefined : false);
  }
});

test("an anonymous handoff records its own bounded device on the existing operational log", async () => {
  const before = { AUTH_SECRET: process.env.AUTH_SECRET, TRAVEL_PROVIDER_MODE: process.env.TRAVEL_PROVIDER_MODE,
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL, NEXTAUTH_URL: process.env.NEXTAUTH_URL };
  process.env.AUTH_SECRET = "synthetic-device-observation-test-secret";
  process.env.TRAVEL_PROVIDER_MODE = "staging";
  process.env.NEXT_PUBLIC_APP_URL = "https://staging.kurioticket.com";
  process.env.NEXTAUTH_URL = "https://staging.kurioticket.com";
  try {
    const initial = new Request("https://staging.kurioticket.com/api/cars/search", { headers: {
      origin: "https://staging.kurioticket.com", "sec-fetch-site": "same-origin",
      "user-agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/140.0.0.0",
    } });
    const session = prepareOperationalSearchSession(initial)!;
    assert.ok(session);
    const headers = new Headers(initial.headers);
    headers.set("cookie", "kt_search_session=" + session.credential);
    const request = new Request("https://staging.kurioticket.com/api/redirect", { headers });
    const rows: Array<{ metadata: Record<string, unknown> }> = [];
    const tx = { redirectLog: { create: async ({ data }: { data: typeof rows[number] }) => {
      rows.push(data); return { id: "redirect-observation" };
    } } };
    type Database = NonNullable<ReturnType<Parameters<typeof createProviderHandoffStore>[0]>>;
    const database = { $transaction: async (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx) } as unknown as Database;
    const store = createProviderHandoffStore(() => database);
    await recordProviderHandoffActivity(request, handoff, {
      identity: async () => ({ userId: null, visitorId: null, applicationSource: "WEB" }),
      redirect: store.recordRedirect,
      event: async () => { assert.fail("no optional analytics without consent"); },
      journey: async () => { assert.fail("no optional journey without consent"); },
    });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].metadata.operationalSessionId, session.reference.id);
    assert.deepEqual(rows[0].metadata.guestAccess, { version: 1, platform: "desktop", deviceLabel: "Windows computer", browser: "Chrome 140", os: "Windows" });
    assert.ok(!JSON.stringify(rows[0].metadata).includes(session.credential));
    assert.doesNotMatch(JSON.stringify(rows[0].metadata), /Mozilla|user-agent/);
  } finally {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});
