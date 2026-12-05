import assert from "node:assert/strict";
import test from "node:test";
import { VisitorIdentityCoordinator, parseStoredVisitorIdentity, type IdentitySession, type StoredVisitorIdentity } from "./visitorIdentityCoordinator";

const user = (id: string, token = `auth-${id}`): NonNullable<IdentitySession> => ({ token, user: { id } });
const visitorToken = (index: number) => String(index).padStart(43, "v");
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
const turn = () => new Promise<void>(resolve => setImmediate(resolve));

function harness(initial: unknown = null) {
  let saved = initial;
  let nextToken = 1;
  const records = new Map<string, { userId: string | null; enabled: boolean }>();
  const calls: { operation: string; token: string | null; userId: string | null }[] = [];
  const controls = {
    failWithdrawal: false,
    failRead: false,
    failWrite: false,
    failMerge: false,
    waitGrant: null as ReturnType<typeof deferred<void>> | null,
    waitMerge: null as ReturnType<typeof deferred<void>> | null,
  };
  const restart = (reviewVersion?: string) => new VisitorIdentityCoordinator({
    reviewVersion,
    read: async () => { if (controls.failRead) throw new Error("storage temporarily unavailable"); return saved; },
    write: async value => { if (controls.failWrite) throw new Error("storage unavailable"); saved = structuredClone(value); },
    grant: async (token, session) => {
      calls.push({ operation: "grant", token, userId: session?.user.id ?? null });
      if (controls.waitGrant) await controls.waitGrant.promise;
      const existing = token ? records.get(token) : undefined;
      if (existing?.enabled && (!existing.userId || existing.userId === session?.user.id)) return token!;
      const created = visitorToken(nextToken++);
      records.set(created, { userId: null, enabled: true });
      return created;
    },
    merge: async (token, session) => {
      calls.push({ operation: "merge", token, userId: session.user.id });
      if (controls.waitMerge) await controls.waitMerge.promise;
      if (controls.failMerge) throw new Error("offline");
      const record = records.get(token);
      if (!record?.enabled || (record.userId && record.userId !== session.user.id)) return { merged: false };
      record.userId = session.user.id;
      return { merged: true };
    },
    withdraw: async token => {
      calls.push({ operation: "withdraw", token, userId: null });
      if (controls.failWithdrawal) throw new Error("offline");
      const record = records.get(token);
      if (record) record.enabled = false;
    },
    now: () => 0,
  });
  return { coordinator: restart(), restart, records, calls, controls, saved: () => saved as StoredVisitorIdentity };
}

test("unknown and declined consent never create or attach a visitor", async () => {
  const h = harness();
  await h.coordinator.transition(null);
  assert.equal(h.coordinator.snapshot().choice, "unknown");
  assert.deepEqual(await h.coordinator.headers("/api/flights/search", null), {});
  await h.coordinator.choose(false);
  assert.deepEqual(await h.coordinator.headers("/api/redirect", user("a")), {});
  assert.deepEqual(await h.coordinator.headers("/api/cars/search", user("a")), {});
  await h.coordinator.refresh();
  assert.deepEqual(h.calls, []);
  assert.equal(h.saved().choice, "declined");
});

test("explicit opt-in uses a stable token only on the first-party search and handoff producers", async () => {
  const h = harness();
  await h.coordinator.transition(null);
  await h.coordinator.choose(true);
  const headers = { "x-kt-visitor": visitorToken(1) };
  for (const path of ["/api/flights/search", "/api/hotels/search", "/api/cars/search", "/api/mobile/v1/hotels/progressive", "/api/redirect", "/api/cars/handoff", "/api/journey/events"]) {
    assert.deepEqual(await h.coordinator.headers(path, null), headers);
  }
  for (const path of ["/api/mobile/v1/profile", "/api/mobile/v1/identity/visitor", "/api/hotels/details?id=x", "https://provider.example/api/redirect", "//provider.example/api/redirect", "https://provider.example/api/cars/handoff", "https://provider.example/api/journey/events", "/api/journey/events?provider=external"]) {
    assert.deepEqual(await h.coordinator.headers(path, null), {});
  }
  assert.equal(h.calls.filter(call => call.operation === "grant").length, 1);
});

test("anonymous searches remain associated when sign-in links the same visitor", async () => {
  const h = harness();
  await h.coordinator.transition(null);
  await h.coordinator.choose(true);
  await h.coordinator.transition(user("a"));
  assert.deepEqual(await h.coordinator.headers("/api/redirect", user("a")), { "x-kt-visitor": visitorToken(1) });
  assert.equal(h.records.get(visitorToken(1))?.userId, "a");
  await h.coordinator.transition(user("a", "refreshed-auth"));
  assert.equal(h.calls.filter(call => call.operation === "merge").length, 1);
});

test("optional event context changes on account or consent changes, but not a same-account session refresh", async () => {
  const h = harness();
  await h.coordinator.transition(null);
  assert.equal(h.coordinator.trackingContext(), null);
  await h.coordinator.choose(true);
  const guestContext = h.coordinator.trackingContext();
  assert.notEqual(guestContext, null);
  await h.coordinator.transition(user("a"));
  const accountContext = h.coordinator.trackingContext();
  assert.notEqual(accountContext, guestContext);
  await h.coordinator.transition(user("a", "refreshed-session"));
  assert.equal(h.coordinator.trackingContext(), accountContext);
  await h.coordinator.transition(null);
  assert.notEqual(h.coordinator.trackingContext(), accountContext);
  const signedOutContext = h.coordinator.trackingContext();
  await h.coordinator.choose(false);
  assert.equal(h.coordinator.trackingContext(), null);
  assert.deepEqual(await h.coordinator.headers("/api/journey/events", null), {});
  await h.coordinator.choose(true);
  assert.notEqual(h.coordinator.trackingContext(), signedOutContext);
});

test("logout and switching accounts never reuse the former account's token", async () => {
  const h = harness();
  await h.coordinator.transition(user("a"));
  await h.coordinator.choose(true);
  await h.coordinator.transition(user("b"));
  assert.deepEqual(await h.coordinator.headers("/api/redirect", user("b")), { "x-kt-visitor": visitorToken(2) });
  assert.equal(h.records.get(visitorToken(1))?.userId, "a");
  assert.equal(h.records.get(visitorToken(2))?.userId, "b");
  await h.coordinator.transition(null);
  assert.deepEqual(await h.coordinator.headers("/api/flights/search", null), { "x-kt-visitor": visitorToken(3) });
  assert.equal(h.records.get(visitorToken(3))?.userId, null);
  assert.deepEqual(h.calls.filter(call => call.operation === "grant").map(call => call.token), [null, null, null]);
});

test("a pending analytics request does not delay a search or carry an old account reference", async () => {
  const h = harness();
  await h.coordinator.transition(user("a"));
  await h.coordinator.choose(true);
  h.controls.waitGrant = deferred<void>();
  const transition = h.coordinator.transition(null);
  await turn();
  assert.deepEqual(await h.coordinator.headers("/api/redirect", null), {});
  h.controls.waitGrant.resolve();
  await transition;
  assert.deepEqual(await h.coordinator.headers("/api/redirect", null), { "x-kt-visitor": visitorToken(2) });
});

test("offline withdrawal stops local attribution immediately and retries before any renewed grant", async () => {
  const h = harness();
  await h.coordinator.transition(null);
  await h.coordinator.choose(true);
  h.controls.failWithdrawal = true;
  await h.coordinator.choose(false);
  assert.deepEqual(await h.coordinator.headers("/api/redirect", null), {});
  assert.equal(h.saved().visitorToken, null);
  assert.deepEqual(h.saved().pendingWithdrawals, [visitorToken(1)]);
  assert.equal(h.coordinator.snapshot().error, true);
  await h.coordinator.choose(true);
  assert.deepEqual(await h.coordinator.headers("/api/flights/search", null), {});
  assert.equal(h.calls.filter(call => call.operation === "grant").length, 1);
  h.controls.failWithdrawal = false;
  await h.coordinator.refresh();
  assert.equal(h.records.get(visitorToken(1))?.enabled, false);
  assert.deepEqual(await h.coordinator.headers("/api/redirect", null), { "x-kt-visitor": visitorToken(2) });
});

test("withdrawal during an unfinished opt-in revokes its eventual token instead of restoring consent", async () => {
  const h = harness();
  await h.coordinator.transition(null);
  h.controls.waitGrant = deferred<void>();
  const grant = h.coordinator.choose(true);
  await turn();
  const decline = h.coordinator.choose(false);
  await turn();
  h.controls.waitGrant.resolve();
  await Promise.all([grant, decline]);
  assert.equal(h.coordinator.snapshot().choice, "declined");
  assert.equal(h.coordinator.snapshot().tracking, false);
  assert.equal(h.saved().visitorToken, null);
  assert.equal(h.records.get(visitorToken(1))?.enabled, false);
  assert.deepEqual(h.saved().pendingWithdrawals, []);
});

test("logout during an in-flight guest merge discards that now-account-bound reference", async () => {
  const h = harness();
  await h.coordinator.transition(null);
  await h.coordinator.choose(true);
  h.controls.waitMerge = deferred<void>();
  const signIn = h.coordinator.transition(user("a"));
  await turn();
  const signOut = h.coordinator.transition(null);
  await turn();
  assert.deepEqual(await h.coordinator.headers("/api/redirect", null), {});
  h.controls.waitMerge.resolve();
  await Promise.all([signIn, signOut]);
  assert.equal(h.records.get(visitorToken(1))?.userId, "a");
  assert.deepEqual(await h.coordinator.headers("/api/redirect", null), { "x-kt-visitor": visitorToken(2) });
});

test("a restart while signed out rotates a persisted account-bound reference", async () => {
  const h = harness({ choice: "granted", visitorToken: visitorToken(90), userId: "a", pendingWithdrawals: [] });
  await h.coordinator.transition(null);
  assert.deepEqual(await h.coordinator.headers("/api/redirect", null), { "x-kt-visitor": visitorToken(1) });
  assert.equal(h.calls[0].token, null);
});

test("a successful grant survives a failed merge and is reused on retry without attribution before confirmation", async () => {
  const h = harness();
  await h.coordinator.transition(user("a"));
  h.controls.failMerge = true;
  await h.coordinator.choose(true);
  assert.equal(h.saved().pendingToken, visitorToken(1));
  assert.equal(h.saved().pendingUserId, "a");
  assert.equal(h.saved().visitorToken, null);
  assert.deepEqual(await h.coordinator.headers("/api/redirect", user("a")), {});
  h.controls.failMerge = false;
  await h.coordinator.refresh();
  assert.deepEqual(h.calls.filter(call => call.operation === "grant").map(call => call.token), [null, visitorToken(1)]);
  assert.equal(h.records.size, 1);
  assert.deepEqual(await h.coordinator.headers("/api/redirect", user("a")), { "x-kt-visitor": visitorToken(1) });
  assert.equal(h.saved().pendingToken, null);
});

test("a pending merge candidate is also revoked when consent is withdrawn", async () => {
  const h = harness();
  await h.coordinator.transition(user("a"));
  h.controls.failMerge = true;
  await h.coordinator.choose(true);
  await h.coordinator.choose(false);
  assert.equal(h.records.get(visitorToken(1))?.enabled, false);
  assert.equal(h.saved().pendingToken, null);
  assert.deepEqual(await h.coordinator.headers("/api/redirect", user("a")), {});
});

test("a signed-out restart does not reuse the token from an ambiguous account merge", async () => {
  const h = harness({ choice: "granted", visitorToken: visitorToken(90), userId: null, pendingToken: visitorToken(90), pendingUserId: "a", pendingWithdrawals: [] });
  await h.coordinator.transition(null);
  assert.equal(h.calls[0].token, null);
  assert.deepEqual(await h.coordinator.headers("/api/redirect", null), { "x-kt-visitor": visitorToken(1) });
});

test("a failed consent write cannot start analytics", async () => {
  const h = harness();
  await h.coordinator.transition(null);
  h.controls.failWrite = true;
  await assert.rejects(h.coordinator.choose(true));
  assert.deepEqual(await h.coordinator.headers("/api/redirect", null), {});
  assert.deepEqual(h.calls, []);
});

test("a refusal remains dirty after successful remote withdrawal and retries secure storage before reporting success", async () => {
  const h = harness();
  await h.coordinator.transition(null);
  await h.coordinator.choose(true);
  h.controls.failWrite = true;
  await assert.rejects(h.coordinator.choose(false));
  assert.equal(h.records.get(visitorToken(1))?.enabled, false);
  assert.equal(h.saved().choice, "granted");
  assert.equal(h.coordinator.snapshot().choice, "declined");
  assert.equal(h.coordinator.snapshot().error, true);
  assert.deepEqual(await h.coordinator.headers("/api/redirect", null), {});
  await h.coordinator.refresh();
  assert.equal(h.coordinator.snapshot().error, true);

  h.controls.failWrite = false;
  await h.coordinator.refresh();
  assert.equal(h.saved().choice, "declined");
  assert.equal(h.saved().visitorToken, null);
  assert.equal(h.coordinator.snapshot().error, false);
  const restarted = harness(h.saved());
  await restarted.coordinator.transition(null);
  assert.deepEqual(restarted.calls, []);
  assert.deepEqual(await restarted.coordinator.headers("/api/redirect", null), {});
});

test("storage recovery persists a refusal even if its server withdrawal remains offline", async () => {
  const h = harness();
  await h.coordinator.transition(null);
  await h.coordinator.choose(true);
  h.controls.failWrite = true;
  h.controls.failWithdrawal = true;
  await assert.rejects(h.coordinator.choose(false));
  h.controls.failWrite = false;
  await h.coordinator.refresh();
  assert.equal(h.saved().choice, "declined");
  assert.equal(h.saved().visitorToken, null);
  assert.deepEqual(h.saved().pendingWithdrawals, [visitorToken(1)]);
  assert.equal(h.coordinator.snapshot().error, true);
  assert.deepEqual(await h.coordinator.headers("/api/redirect", null), {});
});

test("malformed stored identifiers are discarded and a saved refusal never reactivates a token", () => {
  assert.equal(parseStoredVisitorIdentity({ choice: "granted", visitorToken: "bad" }).visitorToken, null);
  const state = parseStoredVisitorIdentity({ choice: "declined", visitorToken: visitorToken(1), userId: "a" });
  assert.equal(state.visitorToken, null);
  assert.equal(state.userId, null);
  assert.deepEqual(state.pendingWithdrawals, [visitorToken(1)]);
});

test("already-consented first native searches reuse the verified account visitor after pending linkage", async () => {
  // iOS and Android share this coordinator. Every native product search must
  // capture the same authenticated/consented visitor as the server search row.
  for (const path of ["/api/flights/search", "/api/hotels/search", "/api/cars/search", "/api/mobile/v1/hotels/progressive"]) {
    const h = harness({ choice: "granted", visitorToken: null, userId: null, pendingToken: null, pendingUserId: null, pendingWithdrawals: [] });
    h.controls.waitGrant = deferred<void>();
    const transition = h.coordinator.transition(user("native-account"));
    await turn();
    const requestHeaders = h.coordinator.headers(path, user("native-account"));
    let settled = false;
    void requestHeaders.then(() => { settled = true; });
    await turn();
    assert.equal(settled, false, path + " should await consented identity linkage briefly");
    h.controls.waitGrant.resolve();
    await transition;
    assert.deepEqual(await requestHeaders, { "x-kt-visitor": visitorToken(1) }, path);
    assert.equal(h.records.get(visitorToken(1))?.userId, "native-account");
  }
});

test("a slow first native search does not block indefinitely or retroactively link unverified activity", async () => {
  const h = harness({ choice: "granted", visitorToken: null, userId: null, pendingToken: null, pendingUserId: null, pendingWithdrawals: [] });
  h.controls.waitGrant = deferred<void>();
  const transition = h.coordinator.transition(user("native-account"));
  await turn();
  assert.deepEqual(await h.coordinator.headers("/api/cars/search", user("native-account")), {},
    "after the short wait, travel continues without optional analytics if the visitor is unverified");
  assert.equal(h.coordinator.trackingContext(), null);
  h.controls.waitGrant.resolve();
  await transition;
  assert.deepEqual(await h.coordinator.headers("/api/cars/search", user("native-account")),
    { "x-kt-visitor": visitorToken(1) }, "only a new search after linkage has the visitor");
});

test("an account switch during native visitor linkage cannot attach the previous account's visitor", async () => {
  const h = harness({ choice: "granted", visitorToken: null, userId: null, pendingToken: null, pendingUserId: null, pendingWithdrawals: [] });
  h.controls.waitGrant = deferred<void>();
  const first = h.coordinator.transition(user("account-a"));
  await turn();
  const pending = h.coordinator.headers("/api/flights/search", user("account-a"));
  await turn();
  const switched = h.coordinator.transition(user("account-b"));
  await turn();
  h.controls.waitGrant.resolve();
  await Promise.all([first, switched]);
  assert.deepEqual(await pending, {}, "the stale request cannot use the new account's visitor");
  assert.deepEqual(await h.coordinator.headers("/api/flights/search", user("account-b")),
    { "x-kt-visitor": visitorToken(2) });
});

test("a declined or unknown visitor never waits for or attempts native analytics", async () => {
  for (const choice of ["unknown", "declined"] as const) {
    const h = harness({ choice, visitorToken: null, userId: null, pendingToken: null, pendingUserId: null, pendingWithdrawals: [] });
    await h.coordinator.transition(user("native-account"));
    for (const path of ["/api/flights/search", "/api/hotels/search", "/api/cars/search"]) {
      assert.deepEqual(await h.coordinator.headers(path, user("native-account")), {});
    }
    assert.deepEqual(h.calls, []);
  }
});

test("a returning consented guest restores the same identity after repeated native restarts", async () => {
  const h = harness();
  await h.coordinator.transition(null);
  await h.coordinator.choose(true);
  const original = h.saved().visitorToken;
  assert.ok(original);
  for (let visit = 0; visit < 3; visit += 1) {
    const returning = h.restart();
    await returning.transition(null);
    assert.equal(returning.snapshot().choice, "granted");
    assert.deepEqual(await returning.headers("/api/flights/search", null), { "x-kt-visitor": original });
    assert.deepEqual(await returning.headers("/api/hotels/search", null), { "x-kt-visitor": original });
    assert.deepEqual(await returning.headers("/api/cars/search", null), { "x-kt-visitor": original });
    assert.equal(h.saved().visitorToken, original);
  }
  assert.equal(h.records.size, 1);
  assert.equal(h.calls.filter(call => call.operation === "grant").length, 1);
});

test("temporary native identity storage failure cannot overwrite a returning guest or start analytics", async () => {
  const h = harness();
  await h.coordinator.transition(null);
  await h.coordinator.choose(true);
  const before = structuredClone(h.saved());
  const returning = h.restart();
  h.controls.failRead = true;
  await returning.transition(null);
  assert.equal(returning.snapshot().loaded, false);
  assert.equal(returning.snapshot().error, true);
  assert.deepEqual(await returning.headers("/api/flights/search", null), {});
  await assert.rejects(returning.choose(true), /Unable to read existing analytics preferences/);
  await assert.rejects(returning.choose(false), /Unable to read existing analytics preferences/);
  assert.deepEqual(h.saved(), before);
  assert.equal(h.calls.length, 1);
  h.controls.failRead = false;
  await returning.transition(null);
  assert.equal(returning.snapshot().loaded, true);
  assert.equal(returning.snapshot().error, false);
  assert.equal(returning.snapshot().choice, "granted");
  assert.deepEqual(await returning.headers("/api/cars/search", null), { "x-kt-visitor": before.visitorToken });
  assert.equal(h.records.size, 1);
  assert.equal(h.calls.length, 1);
});

test("recovering storage preserves a returning visitor's previous refusal", async () => {
  const h = harness();
  await h.coordinator.transition(null);
  await h.coordinator.choose(false);
  const returning = h.restart();
  h.controls.failRead = true;
  await returning.load();
  assert.equal(returning.snapshot().loaded, false);
  h.controls.failRead = false;
  await returning.transition(null);
  assert.equal(returning.snapshot().choice, "declined");
  assert.deepEqual(await returning.headers("/api/redirect", null), {});
  assert.deepEqual(h.calls, []);
});

test("existing testers review the new notice once without losing their consented guest identity", async () => {
  const h = harness();
  await h.coordinator.transition(null);
  await h.coordinator.choose(true);
  const original = h.saved().visitorToken;
  const upgraded = h.restart("analytics-visitor-v2");
  await upgraded.transition(null);
  assert.equal(upgraded.snapshot().reviewRequired, true);
  assert.equal(upgraded.snapshot().tracking, false);
  assert.deepEqual(await upgraded.headers("/api/activity/page-views", null), {});
  assert.equal(h.calls.filter(call => call.operation === "grant").length, 1);
  await upgraded.choose(true);
  assert.equal(h.saved().reviewVersion, "analytics-visitor-v2");
  assert.equal(h.saved().confirmedReviewVersion, "analytics-visitor-v2");
  assert.equal(h.saved().visitorToken, original);
  assert.equal(h.records.size, 1);
  assert.deepEqual(await upgraded.headers("/api/activity/page-views", null), { "x-kt-visitor": original });
  const returning = h.restart("analytics-visitor-v2");
  await returning.transition(null);
  assert.equal(returning.snapshot().reviewRequired, false);
  assert.equal(returning.snapshot().tracking, true);
  assert.equal(h.records.size, 1);
});

test("prior refusal remains off during the review and a saved refusal is not repeatedly prompted", async () => {
  const h = harness();
  await h.coordinator.transition(null);
  await h.coordinator.choose(false);
  const upgraded = h.restart("analytics-visitor-v2");
  await upgraded.transition(null);
  assert.equal(upgraded.snapshot().choice, "declined");
  assert.equal(upgraded.snapshot().reviewRequired, true);
  assert.deepEqual(h.calls, []);
  await upgraded.choose(false);
  const returning = h.restart("analytics-visitor-v2");
  await returning.transition(null);
  assert.equal(returning.snapshot().reviewRequired, false);
  assert.deepEqual(await returning.headers("/api/activity/page-views", null), {});
  assert.deepEqual(h.calls, []);
});

test("a failed review save cannot authorize page views or replace an existing token", async () => {
  const h = harness();
  await h.coordinator.transition(null);
  await h.coordinator.choose(true);
  const original = h.saved().visitorToken;
  const upgraded = h.restart("analytics-visitor-v2");
  await upgraded.transition(null);
  h.controls.failWrite = true;
  await assert.rejects(upgraded.choose(true), /Unable to save the analytics choice/);
  assert.equal(upgraded.snapshot().reviewRequired, true);
  assert.equal(upgraded.trackingContext(), null);
  assert.equal(h.saved().visitorToken, original);
  h.controls.failWrite = false;
  await upgraded.choose(true);
  assert.equal(h.saved().visitorToken, original);
  assert.equal(upgraded.snapshot().tracking, true);
});

test("presence can only read an existing guest token without starting identity work", async () => {
  const untouched = new VisitorIdentityCoordinator({
    read: async () => { assert.fail("presence must not hydrate identity"); },
    write: async () => { assert.fail("presence must not persist identity"); },
    grant: async () => { assert.fail("presence must not grant consent"); },
    merge: async () => { assert.fail("presence must not merge identity"); },
    withdraw: async () => { assert.fail("presence must not change consent"); },
  });
  assert.equal(untouched.existingGuestToken(), null);
  assert.equal(untouched.snapshot().loaded, false);

  const h = harness();
  await h.coordinator.transition(null);
  assert.equal(h.coordinator.existingGuestToken(), null);
  await h.coordinator.choose(true);
  const before = structuredClone(h.calls);
  assert.equal(h.coordinator.existingGuestToken(), visitorToken(1));
  assert.equal(h.coordinator.existingGuestToken(), visitorToken(1));
  assert.deepEqual(h.calls, before, "reading presence context does not refresh an existing identity");
  assert.deepEqual(await h.coordinator.headers("/api/mobile/v1/presence", null), {}, "presence is not added to the analytics producer allowlist");
});

test("presence guest token disappears on withdrawal and account changes", async () => {
  const h = harness();
  await h.coordinator.transition(null);
  await h.coordinator.choose(true);
  const observed: Array<string | null> = [];
  const unsubscribe = h.coordinator.subscribe(() => { observed.push(h.coordinator.existingGuestToken()); });
  await h.coordinator.transition(user("a"));
  assert.equal(h.coordinator.existingGuestToken(), null);
  await h.coordinator.transition(null);
  const replacement = h.coordinator.existingGuestToken();
  assert.equal(replacement, visitorToken(2));
  assert.notEqual(replacement, visitorToken(1), "account-bound identity never returns to guest presence");
  h.controls.failWithdrawal = true;
  await h.coordinator.choose(false);
  assert.equal(h.coordinator.existingGuestToken(), null);
  assert.equal(observed.at(-1), null);
  assert.deepEqual(h.saved().pendingWithdrawals, [replacement]);
  unsubscribe();
});

test("presence cannot use an identity awaiting review or a confirmed choice awaiting storage", async () => {
  const h = harness();
  await h.coordinator.transition(null);
  await h.coordinator.choose(true);
  const reviewed = h.restart("analytics-visitor-v2");
  await reviewed.transition(null);
  assert.equal(reviewed.existingGuestToken(), null);
  h.controls.failWrite = true;
  await assert.rejects(reviewed.choose(true));
  assert.equal(reviewed.existingGuestToken(), null);
  h.controls.failWrite = false;
  await reviewed.choose(true);
  assert.equal(reviewed.existingGuestToken(), visitorToken(1));
});


test("shared native account preference overrides local choices and rejects stale re-enabling", async () => {
  type Preference = import("../../../../../src/lib/accountAnalyticsPreference").AccountAnalyticsPreference;
  const account = user("shared-account");
  let preference: Preference = { accountId: account.user.id, choice: null, revision: 0, updatedAt: null, everGranted: false };
  let nextToken = 1, writes = 0;
  function device() {
    let saved: unknown = { choice: "declined", visitorToken: null, userId: null, pendingWithdrawals: [], reviewVersion: "qa" };
    return new VisitorIdentityCoordinator({
      reviewVersion: "qa",
      read: async () => saved,
      write: async value => { saved = structuredClone(value); },
      grant: async () => visitorToken(nextToken++),
      merge: async token => ({ merged: true, visitorToken: token }),
      withdraw: async () => undefined,
      readAccountPreference: async () => structuredClone(preference),
      writeAccountPreference: async (session, revision, choice) => {
        assert.equal(session.user.id, account.user.id);
        writes += 1;
        if (revision !== preference.revision) return { preference: structuredClone(preference), conflict: true };
        preference = { accountId: session.user.id, choice, revision: revision + 1, updatedAt: new Date().toISOString(),
          everGranted: preference.everGranted || choice === "granted" };
        return { preference: structuredClone(preference), conflict: false };
      },
    });
  }
  const android = device(), ios = device();
  await Promise.all([android.transition(account), ios.transition(account)]);
  assert.equal(android.snapshot().choice, "unknown");
  assert.equal(ios.snapshot().choice, "unknown");
  assert.equal(writes, 0, "local decisions must not upload to the account on sign-in");
  await android.choose(true);
  await ios.refresh();
  assert.equal(ios.snapshot().choice, "granted");
  assert.equal(ios.snapshot().tracking, true);
  await android.choose(false);
  assert.equal(android.snapshot().tracking, false);
  await assert.rejects(ios.choose(true), /Account preferences changed/);
  assert.equal(ios.snapshot().choice, "declined");
  assert.equal(ios.snapshot().tracking, false);
  assert.deepEqual(await ios.headers("/api/flights/search", account), {});
  assert.equal(preference.choice, "declined");
  await ios.choose(true);
  await android.refresh();
  assert.equal(android.snapshot().choice, "granted");
  assert.equal(android.snapshot().tracking, true);
  await ios.transition(null);
  assert.equal(ios.snapshot().choice, "declined", "sign-out restores the original guest preference");
  assert.equal(ios.snapshot().tracking, false);
});


test("native startup waits for account resolution before offering a first-visit review", async () => {
  const account = user("returning-account");
  const pending = deferred<import("../../../../../src/lib/accountAnalyticsPreference").AccountAnalyticsPreference>();
  const coordinator = new VisitorIdentityCoordinator({
    reviewVersion: "qa",
    read: async () => null,
    write: async () => undefined,
    grant: async () => visitorToken(1),
    merge: async token => ({ merged: true, visitorToken: token }),
    withdraw: async () => undefined,
    readAccountPreference: async () => pending.promise,
    writeAccountPreference: async () => { throw new Error("unexpected write"); },
  });
  await coordinator.load();
  assert.equal(coordinator.snapshot().loaded, true);
  assert.equal(coordinator.snapshot().reviewRequired, false, "local storage alone cannot identify the current actor");
  const transition = coordinator.transition(account);
  await turn();
  assert.equal(coordinator.snapshot().reviewRequired, false, "wait for account preference");
  pending.resolve({ accountId: account.user.id, choice: "declined", revision: 1, updatedAt: new Date().toISOString(), everGranted: false });
  await transition;
  assert.equal(coordinator.snapshot().choice, "declined");
  assert.equal(coordinator.snapshot().reviewRequired, false);
  assert.equal(coordinator.snapshot().tracking, false);
  await coordinator.transition(null);
  assert.equal(coordinator.snapshot().reviewRequired, true, "a genuinely undecided guest still needs a choice");
});
