import test from "node:test";
import assert from "node:assert/strict";
import { adminLiveGuestReference } from "./adminLiveGuestReference";
import { matchLiveGuestHistory, resolveVerifiedLiveGuestHistory, type LiveGuestHistoryCandidate } from "./adminLiveGuestHistory";
import type { OnlineIdentityRow } from "./adminOnlineUsersSnapshot";

const secret = "qa-only-guest-navigation-signing-secret-material";
const now = new Date("2026-11-27T01:00:00Z");
const sourceId = "a".repeat(64);
const reference = adminLiveGuestReference("staging", sourceId, secret)!;
const row: OnlineIdentityRow = {
  id: "guest-1", kind: "guest", name: "Guest session", email: null, role: null,
  locationLabel: "Nigeria", platforms: ["android"], lastSeenAt: now.toISOString(), liveReference: reference,
};
const candidate: LiveGuestHistoryCandidate = {
  sourceId, platform: "android", lastSeenAt: now, guestActivityKind: "operational",
  guestActivityId: "b9ab6aa4-e28f-4daf-9b10-b1bb5616f6ef", guestActivityObservedAt: now,
  guestActivityExpiresAt: new Date(+now + 60_000),
};
const resolve = (input = row, candidates = [candidate], at = now) => matchLiveGuestHistory(input, candidates, "staging", at, secret);

test("live navigation matches only its opaque current reference, for all four platforms", () => {
  for (const platform of ["desktop_web", "mobile_web", "ios", "android"] as const) {
    const match = resolve({ ...row, platforms: [platform] }, [{ ...candidate, platform }]);
    assert.deepEqual(match?.identity, { kind: "operational", id: candidate.guestActivityId, expiresAt: candidate.guestActivityExpiresAt });
  }
  assert.equal(resolve({ ...row, liveReference: "x".repeat(43) }), null);
  assert.equal(resolve({ ...row, liveReference: undefined }), null);
  assert.equal(resolve({ ...row, kind: "registered" }), null);
  assert.equal(resolve(row, [{ ...candidate, sourceId: "b".repeat(64) }]), null);
  assert.equal(resolve(row, [candidate, candidate]), null, "ambiguous current references fail closed");
  assert.equal(matchLiveGuestHistory(row, [candidate], "production", now, secret), null);
  assert.equal(matchLiveGuestHistory(row, [candidate], "staging", now, undefined), null);
});

test("recorded ownership must belong to the exact fresh heartbeat and unexpired proof", () => {
  assert.equal(resolve(row, [candidate], new Date(+now + 90_000)), null);
  assert.equal(resolve(row, [candidate], new Date(+now - 1)), null);
  assert.equal(resolve(row, [{ ...candidate, lastSeenAt: new Date(+now + 1) }]), null);
  assert.equal(resolve(row, [{ ...candidate, guestActivityObservedAt: new Date(+now - 1) }]), null);
  assert.equal(resolve(row, [{ ...candidate, guestActivityObservedAt: null }]), null);
  assert.equal(resolve(row, [{ ...candidate, guestActivityExpiresAt: now }]), null);
  assert.equal(resolve(row, [{ ...candidate, guestActivityKind: null }]), null);
  assert.equal(resolve(row, [{ ...candidate, guestActivityId: row.id }]), null, "roster IDs never become history IDs");
  assert.equal(resolve(row, [{ ...candidate, platform: "ios" }]), null);
  assert.equal(resolve({ ...row, platforms: ["unclassified"] }, [{ ...candidate, platform: "unclassified" as typeof candidate.platform }]), null);
  assert.equal(resolve(row, [{ ...candidate, guestActivityKind: "user" }]), null);
  assert.equal(resolve(row, [{ ...candidate, guestActivityId: "../another-guest" }]), null);
});

test("visitor and operational ownership retain their verified source without inferring from location", () => {
  const visitor = { ...candidate, guestActivityKind: "visitor", guestActivityId: "visitor-existing-123" };
  assert.equal(resolve(row, [visitor])?.identity.kind, "visitor");
  assert.equal(resolve({ ...row, locationLabel: null }, [visitor])?.identity.id, visitor.guestActivityId);
  assert.equal(resolve({ ...row, liveReference: undefined, locationLabel: "Nigeria" }, [visitor]), null);
});

test("delayed authorization cannot extend old presence or expiry", async () => {
  let at = new Date(+now + 90_000);
  const ampleExpiry = new Date(+now + 20 * 60_000);
  assert.equal(await resolveVerifiedLiveGuestHistory(row, [{ ...candidate, guestActivityExpiresAt: ampleExpiry }], "staging", now, secret, {
    clock: () => at,
    confirmTarget: async () => assert.fail("never checks an already expired roster observation"),
  }), null);
  at = now;
  assert.equal(await resolveVerifiedLiveGuestHistory(row, [{ ...candidate, guestActivityExpiresAt: ampleExpiry }], "staging", now, secret, {
    clock: () => at,
    confirmTarget: async () => { at = new Date(+now + 90_000); return { lastSeenAt: now, guestActivityExpiresAt: ampleExpiry }; },
  }), null);
  at = now;
  const nearExpiry = { ...candidate, guestActivityExpiresAt: new Date(+now + 1000) };
  assert.equal(await resolveVerifiedLiveGuestHistory(row, [nearExpiry], "staging", now, secret, {
    clock: () => at,
    confirmTarget: async () => { at = new Date(+now + 1000); return nearExpiry; },
  }), null, "signed ownership expires during the final read");
});

test("a same-owner renewal during authorization uses its confirmed observation and lease", async () => {
  const original = { ...candidate, guestActivityExpiresAt: new Date(+now + 1000) };
  const confirmation = { lastSeenAt: new Date(+now + 500), guestActivityExpiresAt: new Date(+now + 60_000) };
  let at = now;
  assert.equal(await resolveVerifiedLiveGuestHistory(row, [original], "staging", now, secret, {
    clock: () => at, confirmTarget: async () => confirmation,
  }), null, "a future heartbeat cannot establish current ownership");
  assert.deepEqual(await resolveVerifiedLiveGuestHistory(row, [original], "staging", now, secret, {
    clock: () => at,
    confirmTarget: async () => { at = new Date(+now + 1100); return confirmation; },
  }), { kind: "operational", id: candidate.guestActivityId });
});
