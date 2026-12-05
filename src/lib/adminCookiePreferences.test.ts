import assert from "node:assert/strict";
import test from "node:test";
import { recordedAccountAnalyticsPreference, recordedOperationalAnalyticsPreference, unknownAnalyticsPreference } from "./adminCookiePreferences";

test("missing, unconfirmed and malformed evidence never implies Analytics refusal", () => {
  for (const evidence of [undefined, null, { refused: false, at: new Date() }, { refused: true, at: new Date(NaN) }]) {
    assert.deepEqual(recordedOperationalAnalyticsPreference(evidence), unknownAnalyticsPreference);
  }
});

test("explicit refusal is a dated observation, not account-wide consent", () => {
  const at = new Date("2026-12-05T09:00:00Z");
  assert.deepEqual(recordedOperationalAnalyticsPreference({ refused: true, at }),
    { status: "declined", scope: "operation", observedAt: at });
});


test("explicit undecided is distinct from unknown and conflicting observations fail closed", () => {
  const at = new Date("2026-12-05T09:00:00Z");
  assert.deepEqual(recordedOperationalAnalyticsPreference({ refused: false, undecided: true, at }),
    { status: "undecided", scope: "operation", observedAt: at });
  assert.deepEqual(recordedOperationalAnalyticsPreference({ refused: true, undecided: true, at }), unknownAnalyticsPreference);
});

test("Admin reports one verified account decision and does not infer a historical grant", () => {
  const at = new Date("2026-12-05T12:00:00Z");
  assert.deepEqual(recordedAccountAnalyticsPreference(null), unknownAnalyticsPreference);
  assert.deepEqual(recordedAccountAnalyticsPreference({ choice: null, everGranted: false, updatedAt: null }), { status: "undecided", scope: "account" });
  for (const [choice, everGranted, status] of [["granted", true, "accepted"], ["declined", false, "declined"], ["declined", true, "withdrawn"]] as const) {
    assert.deepEqual(recordedAccountAnalyticsPreference({ choice, everGranted, updatedAt: at.toISOString() }), { status, scope: "account", observedAt: at });
  }
  assert.deepEqual(recordedOperationalAnalyticsPreference({ refused: false, accepted: true, at }), { status: "accepted", scope: "operation", observedAt: at });
  assert.deepEqual(recordedOperationalAnalyticsPreference({ refused: true, accepted: true, at }), unknownAnalyticsPreference);
});
