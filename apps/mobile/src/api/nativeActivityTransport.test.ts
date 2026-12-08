import assert from "node:assert/strict";
import test from "node:test";
import { nativeTravelApiHarness } from "./testsupport/travelApiHarness";
import { customerAccountActivityHeader } from "../../../../src/lib/customerAccountActivity";
import { parseSavedMutationCommandKey, savedMutationCapability, savedMutationCapabilityHeader, savedMutationClockHeader,
  savedMutationCommandHeader, savedMutationSearchHeader } from "../../../../src/shared/savedMutationProtocol";

const requestId = "78e1de9e-6dfe-494f-9fdb-83726d83bf64";
const eventId = "78e1de9e-6dfe-494f-9fdb-83726d83bf65";
const token = "A".repeat(43);
const base = "https://staging.kurioticket.com";

for (const platform of ["android", "ios"]) {
  test(`${platform}: a lost Saved response replays the same body and command once after a same-account capability read`, async () => {
    const input = { type: "hotel", label: "Hotel", payload: { result: { id: "observed-hotel" } } };
    const item = { id: "saved-hotel", type: "hotel" };
    let posts = 0;
    const keys = [requestId, eventId];
    const h = nativeTravelApiHarness(platform, "0.3.0", base, async (_url, init) => {
      if (init.method === "POST" && ++posts === 1) throw new Error("reply lost");
      if (init.method === "POST") return Response.json({ item, mutationReceipt: requestId }, { status: 201 });
      if (init.method === "DELETE") return Response.json({ success: true, mutationReceipt: eventId });
      return Response.json({ items: [item], summary: {} }, { headers: { [savedMutationCapabilityHeader]: savedMutationCapability } });
    }, { randomUUID: () => keys.shift()!, visitor: { headers: async () => ({ "x-kt-visitor": token }), trackingContext: () => 7 } });

    const created = await h.api.createSavedItem(input, "test-user", { context: 7, requestId });
    assert.deepEqual(created, { item, mutationReceipt: requestId });
    assert.deepEqual(await h.api.deleteSavedItem("hotel", item.id, "test-user", { context: 7, requestId: eventId }), { success: true, mutationReceipt: eventId });
    assert.deepEqual(h.calls.map(({ init }) => init.method ?? "GET"), ["POST", "GET", "POST", "DELETE"]);
    const [first, read, replay, removal] = h.calls.map(({ init }) => new Headers(init.headers));
    assert.ok(parseSavedMutationCommandKey(first.get(savedMutationCommandHeader)!));
    assert.equal(read.get(savedMutationCommandHeader), null);
    assert.equal(first.get(savedMutationSearchHeader), requestId);
    assert.equal(read.get(savedMutationSearchHeader), null);
    assert.equal(replay.get(savedMutationSearchHeader), requestId);
    assert.equal(removal.get(savedMutationSearchHeader), eventId);
    assert.equal(replay.get(savedMutationCommandHeader), first.get(savedMutationCommandHeader));
    assert.notEqual(removal.get(savedMutationCommandHeader), first.get(savedMutationCommandHeader));
    assert.equal(h.calls[0].init.body, h.calls[2].init.body);
    assert.deepEqual(JSON.parse(String(h.calls[3].init.body)), { type: "hotel", id: item.id });
    for (const headers of [first, read, replay, removal]) {
      assert.equal(headers.get("authorization"), "Bearer test-session");
      assert.equal(headers.get("x-mobile-platform"), platform);
      assert.equal(headers.get("x-kt-visitor"), null);
      assert.equal(headers.get("x-search-request-id"), null);
    }
  });
}

test("Saved never repeats a mutation on an older server without the protocol", async () => {
  const h = nativeTravelApiHarness("android", "0.3.0", base, async (_url, init) => {
    if (init.method === "POST") throw new Error("reply lost");
    return Response.json({ items: [], summary: {} });
  });
  await assert.rejects(h.api.createSavedItem({ type: "search", searchType: "package" }), { code: "network" });
  assert.deepEqual(h.calls.map(({ init }) => init.method ?? "GET"), ["POST", "GET"]);
});

test("a stale or absent Saved intent and a Saved Search never attach search scope", async () => {
  let context: number | null = null;
  let writes = 0;
  const h = nativeTravelApiHarness("android", "0.3.0", base, async (_url, init) => {
    if (!init.method) return Response.json({ items: [] }, { headers: { [savedMutationCapabilityHeader]: savedMutationCapability } });
    if (++writes === 1) { context = 7; throw Error("reply lost"); }
    return Response.json({ item: { id: "item" }, success: true });
  }, { visitor: { headers: async () => ({ "x-kt-visitor": token }), trackingContext: () => context } });
  await h.api.createSavedItem({ type: "flight" }, "test-user", { context: 7, requestId });
  await h.api.deleteSavedItem("hotel", "standalone", "test-user");
  await h.api.createSavedItem({ type: "search", searchType: "package" }, "test-user", { context: 7, requestId });
  assert.deepEqual(h.calls.map(({ init }) => init.method ?? "GET"), ["POST", "GET", "POST", "DELETE", "POST"]);
  assert.ok(h.calls.every(({ init }) => new Headers(init.headers).get(savedMutationSearchHeader) === null));
});

test("a scoped Saved replay stops when its original consent generation ends", async () => {
  let context: number | null = 7;
  const h = nativeTravelApiHarness("ios", "0.3.0", base, async (_url, init) => {
    if (init.method === "DELETE") { context = 8; throw Error("reply lost"); }
    return Response.json({ items: [] }, { headers: { [savedMutationCapabilityHeader]: savedMutationCapability } });
  }, { visitor: { headers: async () => ({ "x-kt-visitor": token }), trackingContext: () => context } });
  await assert.rejects(h.api.deleteSavedItem("flight", "fixture", "test-user", { context: 7, requestId }), { code: "cancelled" });
  assert.deepEqual(h.calls.map(({ init }) => init.method ?? "GET"), ["DELETE", "GET"]);
  assert.deepEqual(h.calls.map(({ init }) => new Headers(init.headers).get(savedMutationSearchHeader)), [requestId, null]);
});

test("an acknowledged legacy Saved response and an explicit HTTP failure finish without a replay or probe", async () => {
  let success = true;
  const item = { id: "saved-car", type: "car" };
  const h = nativeTravelApiHarness("ios", "0.3.0", base, async () => success
    ? Response.json({ item }, { status: 201 })
    : Response.json({ error: "Conflict" }, { status: 409 }));
  assert.deepEqual(await h.api.createSavedItem({ type: "car" }), { item });
  success = false;
  await assert.rejects(h.api.deleteSavedItem("car", item.id, "test-user"), { status: 409 });
  assert.deepEqual(h.calls.map(({ init }) => init.method), ["POST", "DELETE"]);
});

test("a replacement account cannot receive a Saved replay during the capability probe", async () => {
  const h = nativeTravelApiHarness("android", "0.3.0", base, async (_url, init) => {
    if (init.method === "DELETE") throw new Error("reply lost");
    h.setSession({ user: { id: "different-user" }, token: "different-session" });
    return Response.json({ items: [], summary: {} }, { headers: { [savedMutationCapabilityHeader]: savedMutationCapability } });
  });
  await assert.rejects(h.api.deleteSavedItem("flight", "saved-flight", "test-user"), { code: "network" });
  assert.deepEqual(h.calls.map(({ init }) => init.method ?? "GET"), ["DELETE", "GET"]);
  assert.ok(h.calls.every(({ init }) => new Headers(init.headers).get("authorization") === "Bearer test-session"));
});

test("Saved retries one definite clock-skew rejection with the same command UUID and payload", async () => {
  const clock = Date.now() - 10 * 60_000;
  const item = { id: "saved-flight", type: "flight" };
  let attempts = 0;
  const h = nativeTravelApiHarness("ios", "0.3.0", base, async () => {
    if (++attempts === 1) return Response.json({ error: "Invalid saved mutation key." }, {
      status: 400, headers: { [savedMutationClockHeader]: String(clock) },
    });
    return Response.json({ item, mutationReceipt: eventId }, { status: 201 });
  }, { randomUUID: () => requestId, visitor: { headers: async () => ({ "x-kt-visitor": token }), trackingContext: () => 7 } });

  assert.deepEqual(await h.api.createSavedItem({ type: "flight" }, "test-user", { context: 7, requestId: eventId }), { item, mutationReceipt: eventId });
  assert.deepEqual(h.calls.map(({ init }) => init.method), ["POST", "POST"]);
  const commands = h.calls.map(({ init }) => new Headers(init.headers).get(savedMutationCommandHeader));
  assert.notEqual(commands[0], commands[1]);
  assert.equal(commands[1], `${clock}.${requestId}`);
  assert.equal(h.calls[0].init.body, h.calls[1].init.body);
  assert.ok(h.calls.every(({ init }) => new Headers(init.headers).get("authorization") === "Bearer test-session"));
  assert.ok(h.calls.every(({ init }) => new Headers(init.headers).get(savedMutationSearchHeader) === eventId));
});

test("Saved does not correct ordinary validation or change a key after an ambiguous loss", async () => {
  const clock = Date.now() - 10 * 60_000;
  const invalid = nativeTravelApiHarness("android", "0.3.0", base, async () =>
    Response.json({ error: "Invalid payload." }, { status: 400, headers: { [savedMutationClockHeader]: "invalid-clock" } }));
  await assert.rejects(invalid.api.deleteSavedItem("hotel", "fixture"), { status: 400 });
  assert.equal(invalid.calls.length, 1);

  let writes = 0;
  const lost = nativeTravelApiHarness("android", "0.3.0", base, async (_url, init) => {
    if (!init.method) return Response.json({ items: [], summary: {} }, { headers: { [savedMutationCapabilityHeader]: savedMutationCapability } });
    if (++writes === 1) throw new Error("reply lost");
    return Response.json({ error: "Invalid saved mutation key." }, { status: 400, headers: { [savedMutationClockHeader]: String(clock) } });
  });
  await assert.rejects(lost.api.deleteSavedItem("hotel", "fixture"), { status: 400 });
  assert.deepEqual(lost.calls.map(({ init }) => init.method ?? "GET"), ["DELETE", "GET", "DELETE"]);
  assert.equal(new Headers(lost.calls[0].init.headers).get(savedMutationCommandHeader),
    new Headers(lost.calls[2].init.headers).get(savedMutationCommandHeader));
});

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

test("a failed native session read suspends Analytics without adopting a guest identity", async () => {
  let suspended = 0;
  let preparations = 0;
  const h = nativeTravelApiHarness("android", "0.3.0", base, undefined, {
    beforeSessionRead: async () => { throw Error("SecureStore unavailable"); },
    visitor: {
      headers: async () => { preparations++; return { "x-kt-visitor": token }; },
      trackingContext: () => 7,
      sessionUnavailable: () => { suspended++; },
    },
  });
  await h.api.searchCars({}, { requestId });
  assert.equal(suspended, 1);
  assert.equal(preparations, 0);
  assert.equal(new Headers(h.calls[0].init.headers).get("x-kt-visitor"), null);
  assert.deepEqual(h.journeyContexts, [null]);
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
