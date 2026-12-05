import assert from "node:assert/strict";
import test from "node:test";
import { parseAccountAnalyticsPreference } from "./accountAnalyticsPreference";

test("account consent contract distinguishes a missing decision from confirmed grant or refusal", () => {
  const undecided = { accountId: "account-1", choice: null, revision: 0, updatedAt: null, everGranted: false };
  assert.deepEqual(parseAccountAnalyticsPreference(undecided), undecided);
  const granted = { ...undecided, choice: "granted", revision: 1, everGranted: true, updatedAt: "2026-12-05T12:00:00Z" };
  assert.deepEqual(parseAccountAnalyticsPreference(granted), granted);
  assert.deepEqual(parseAccountAnalyticsPreference({ ...granted, choice: "declined", revision: 2 }), { ...granted, choice: "declined", revision: 2 });
  for (const input of [null, {}, { ...granted, choice: "unknown" }, { ...granted, revision: 0 }, { ...granted, updatedAt: null }, { ...undecided, accountId: "" }]) {
    assert.equal(parseAccountAnalyticsPreference(input), null);
  }
});
