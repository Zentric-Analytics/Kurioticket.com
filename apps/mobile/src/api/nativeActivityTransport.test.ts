import assert from "node:assert/strict";
import test from "node:test";
import { nativeTravelApiHarness } from "./testsupport/travelApiHarness";
import { customerAccountActivityHeader } from "../../../../src/lib/customerAccountActivity";

const requestId = "78e1de9e-6dfe-494f-9fdb-83726d83bf64";
const eventId = "78e1de9e-6dfe-494f-9fdb-83726d83bf65";
const token = "A".repeat(43);
const base = "https://staging.kurioticket.com";

for (const platform of ["android", "ios"]) {
  test(`${platform}: package results use their server search ID and initiating Visitor generation`, async () => {
    const response = { requestId, components: {}, packageOffers: [], status: "empty" };
    const h = nativeTravelApiHarness(platform, "0.3.0", base, async (url) => {
      if (url.endsWith("/packages/search")) return Response.json(response);
      return Response.json({ accepted: true }, { status: 202 });
    }, { visitor: { headers: async () => ({ "x-kt-visitor": token }), trackingContext: () => 7 } });
    const completed = await h.api.searchPackages({}, { requestId: eventId });
    assert.deepEqual(h.journeyContexts, [7]);
    assert.equal(h.journeyResponses[0], completed);
    assert.equal(completed.requestId, requestId);
    assert.equal(new Headers(h.calls[0].init.headers).get("x-mobile-platform"), platform);
    assert.equal(new Headers(h.calls[0].init.headers).get("x-kt-search-protocol"), "v2");
    assert.equal(new Headers(h.calls[0].init.headers).get("x-kt-visitor"), token);
    assert.equal(new Headers(h.calls[0].init.headers).get("x-kt-search-session"), null);

    await h.api.pageView({ eventId, pageKey: "package_results", requestId: completed.requestId }, { visitorContext: 7 });
    assert.equal(new Headers(h.calls[1].init.headers).get("x-mobile-platform"), platform);
    assert.deepEqual(JSON.parse(String(h.calls[1].init.body)), { eventId, pageKey: "package_results", requestId });
  });
}

test("optional native transport requires the actual consented Visitor header", async () => {
  const h = nativeTravelApiHarness("android", "0.3.0", base, undefined, {
    visitor: { headers: async () => ({}), trackingContext: () => 7 },
  });
  await assert.rejects(h.api.pageView({ eventId, pageKey: "home" }, { visitorContext: 7 }), { code: "cancelled" });
  assert.equal(h.calls.length, 0);
});

test("optional native transport abandons an event when the account changes during Visitor lookup", async () => {
  let release!: (headers: Record<string, string>) => void;
  let start!: () => void;
  const lookup = new Promise<void>(resolve => { start = resolve; });
  const h = nativeTravelApiHarness("ios", "0.3.0", base, undefined, {
    visitor: {
      headers: () => new Promise(resolve => { release = resolve; start(); }),
      trackingContext: () => 7,
    },
  });
  const pending = h.api.pageView({ eventId, pageKey: "home" }, { visitorContext: 7 });
  await lookup;
  h.setSession({ user: { id: "other-account" }, token: "other-session" });
  release({ "x-kt-visitor": token });
  await assert.rejects(pending, { code: "cancelled" });
  assert.equal(h.calls.length, 0);
});

test("explicit native account mutations attach one approved occurrence with the confirmed Visitor", async () => {
  const h = nativeTravelApiHarness("ios", "0.3.0", base, async () => Response.json({ preferences: {}, changed: true }), {
    visitor: { headers: async () => ({ "x-kt-visitor": token }), trackingContext: () => 7 },
  });
  const activity = h.captureAccountActivity();
  await h.api.updateEmailPreferences({ newsletters: true }, activity);
  await h.api.markNotificationRead("private-item");
  await h.api.notifications();
  await h.api.updateCustomizationPreferences({ locale: "fr-fr", initializeIfAbsent: true }, "test-user", activity);
  assert.deepEqual(h.calls.map(({ init }) => {
    const headers = new Headers(init.headers);
    return [headers.get(customerAccountActivityHeader), headers.get("x-kt-visitor")];
  }), [[activity.eventId, token], [activity.eventId, token], [null, null], [null, null]]);
  assert.deepEqual(JSON.parse(String(h.calls[0].init.body)), { newsletters: true });
});

test("withdrawal and a queued action from an earlier consent generation leave the underlying mutation independent", async () => {
  let context: number | null = 7;
  const h = nativeTravelApiHarness("android", "0.3.0", base, async () => Response.json({ preferences: {} }), {
    visitor: { headers: async () => ({ "x-kt-visitor": token }), trackingContext: () => context },
  });
  const activity = h.captureAccountActivity();
  context = null;
  await h.api.updateProfile({ nationality: "GB" });
  context = 8;
  await h.api.updateEmailPreferences({}, activity);
  for (const { init } of h.calls) {
    const headers = new Headers(init.headers);
    assert.equal(headers.get(customerAccountActivityHeader), null);
    assert.equal(headers.get("x-kt-visitor"), null);
    assert.equal(headers.get("authorization"), "Bearer test-session");
    assert.equal(init.method, "PATCH");
  }
});

for (const platform of ["android", "ios"]) {
  test(`${platform}: staged packages keep component caches and handoff proofs separate`, async () => {
    const stages = {
      flight: { requestId, proof: "F".repeat(43) },
      hotel: { requestId: eventId, proof: "H".repeat(43) },
      car: { requestId: "78e1de9e-6dfe-494f-9fdb-83726d83bf66", proof: "C".repeat(43) },
    };
    const expires = Date.now() + 60_000;
    const credential = `v2.${eventId}.${expires}.staging.${platform}.${token}`;
    const h = nativeTravelApiHarness(platform, "0.3.0", base, async (url, init) => {
      if (!url.endsWith("/packages/search")) return Response.json({ accepted: true, url: "https://provider.example/offer" });
      const { stage } = JSON.parse(String(init?.body)) as { stage: keyof typeof stages };
      const entry = stages[stage];
      return Response.json({ requestId, status: "success", packageOffers: [], components: {
        [stage]: { status: "success", results: [{ id: stage }], requestId: entry.requestId,
          ...(stage === "flight" ? { correlationProof: entry.proof, correlationProofExpiresAt: expires } : {
            resultHandoffAuthorization: `v2.${expires}.${entry.proof}`, resultHandoffAuthorizationExpiresAt: expires,
          }) },
      } }, { headers: { "X-Kt-Search-Session": credential } });
    }, { registered: false });
    for (const stage of ["flight", "hotel", "car"] as const) {
      const body = { journey: "staged", stage };
      const response = await h.api.searchPackages(body, { requestId });
      assert.deepEqual(Object.keys(response.components), [stage]);
      assert.equal(response.components[stage]?.requestId, stages[stage].requestId);
      assert.ok(!Object.hasOwn(response.components[stage]!, "correlationProof"));
      assert.ok(!Object.hasOwn(response.components[stage]!, "resultHandoffAuthorization"));
      await h.api.searchPackages(body, { requestId });
    }
    assert.equal(h.calls.length, 3);
    await h.api.flightRedirect("flight", { operationalRequestId: stages.flight.requestId });
    await h.api.hotelRedirect("hotel", { operationalRequestId: stages.hotel.requestId });
    await h.api.recordCarHandoff("car", "car-rate", { operationalRequestId: stages.car.requestId });
    for (const [i, stage] of (["flight", "hotel", "car"] as const).entries()) {
      const call = h.calls[3 + i];
      const sent = JSON.parse(String(call.init.body));
      assert.equal(sent.id ?? sent.resultId, stage);
      assert.equal(sent.operationalRequestId, stages[stage].requestId);
      if (stage === "flight") assert.equal(sent.correlationProof, stages[stage].proof);
      else assert.equal(sent.resultHandoffAuthorization, `v2.${expires}.${stages[stage].proof}`);
      assert.equal(new Headers(call.init.headers).get("x-kt-search-session"), credential);
    }
  });

  test(`${platform}: guest package retry and results return reuse the submission ID`, async () => {
    const credential = `v2.${eventId}.${Date.now() + 60_000}.staging.${platform}.${token}`;
    const h = nativeTravelApiHarness(platform, "0.3.0", base, async () => Response.json({
      requestId, components: { flight: { status: "empty", results: [] } }, packageOffers: [], status: "empty",
    }, { headers: { "X-Kt-Search-Session": credential } }), { registered: false });
    const search = {};
    await Promise.all([h.api.searchPackages(search, { requestId }), h.api.searchPackages(search, { requestId })]);
    await h.api.searchPackages(search, { requestId });
    assert.equal(h.calls.length, 1);
    await h.api.searchPackages(search, { requestId, retry: true });
    await h.api.searchPackages(search, { requestId: eventId });
    assert.deepEqual(h.calls.map(call => new Headers(call.init.headers).get("x-search-request-id")), [requestId, requestId, eventId]);
    assert.deepEqual(h.calls.map(call => new Headers(call.init.headers).get("x-kt-search-session")), [null, credential, credential]);
    assert.ok(h.calls.every(call => !new Headers(call.init.headers).has("x-kt-visitor") && !new Headers(call.init.headers).has("authorization")));
  });
}


for (const platform of ["android", "ios"]) {
  test(`${platform}: necessary requests report an explicit local guest choice without granting analytics`, async () => {
    let choice: "unknown" | "declined" | "granted" = "declined";
    let loaded = true;
    const h = nativeTravelApiHarness(platform, "0.3.0", base, async () => Response.json({ requestId, results: [], status: "empty" }), {
      registered: false,
      visitor: { headers: async () => ({}), trackingContext: () => null,
        snapshot: () => ({ loaded, choice, tracking: false }) },
    });
    const observed = async () => {
      await h.api.searchCars({});
      return new Headers(h.calls.at(-1)!.init.headers);
    };
    for (const [local, expected] of [["declined", "declined"], ["unknown", "undecided"], ["granted", null]] as const) {
      choice = local;
      const headers = await observed();
      assert.equal(headers.get("x-kt-analytics-choice"), expected);
      assert.equal(headers.get("x-kt-visitor"), null);
    }
    choice = "declined"; loaded = false;
    assert.equal((await observed()).get("x-kt-analytics-choice"), null);
    loaded = true;
    h.setSession({ user: { id: "test-user" }, token: "test-session" });
    assert.equal((await observed()).get("x-kt-analytics-choice"), null);
  });
}


test("canonical guest transport is independent of Analytics, limited to anonymous staged operations", async () => {
  const credential = "B".repeat(43);
  let reads = 0;
  const h = nativeTravelApiHarness("android", "0.3.0", base, undefined, {
    registered: false, canonicalGuest: async () => { reads++; return credential; },
    visitor: { headers: async () => ({}), trackingContext: () => null,
      snapshot: () => ({ loaded: true, choice: "declined", tracking: false }) },
  });
  await h.api.searchCars({}, { requestId });
  const headers = new Headers(h.calls[0].init.headers);
  assert.equal(headers.get("x-kt-guest-identity"), credential);
  assert.equal(headers.get("x-kt-visitor"), null);
  assert.equal(headers.get("authorization"), null);
  assert.equal(headers.get("x-kt-analytics-choice"), "declined");
  h.setSession({ user: { id: "account" }, token: "account-token" });
  await h.api.searchCars({}, { requestId });
  const registered = new Headers(h.calls[1].init.headers);
  assert.equal(registered.get("x-kt-guest-identity"), null);
  assert.equal(registered.get("authorization"), "Bearer account-token");
  assert.equal(reads, 1);
  const production = nativeTravelApiHarness("ios", "0.3.0", "https://kurioticket.com", undefined, {
    registered: false, canonicalGuest: async () => { reads++; return credential; },
  });
  await production.api.searchCars({}, { requestId });
  assert.equal(new Headers(production.calls[0].init.headers).get("x-kt-guest-identity"), null);
  assert.equal(reads, 1);
});
