import assert from "node:assert/strict";
import test from "node:test";
import { recordedOperationalAnalyticsPreference, unknownAnalyticsPreference } from "./adminCookiePreferences";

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
