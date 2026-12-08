import assert from "node:assert/strict";
import { test } from "node:test";
import { isSavedMutationReceipt, parseSavedMutationCommandKey, savedMutationCommandKey } from "./savedMutationProtocol";

const now = Date.parse("2026-12-08T10:00:00Z");
const uuid = "40a63d32-ab3d-44e1-831b-0ccd630382ba";

test("a saved command has one canonical key and a fixed expiry", () => {
  const key = savedMutationCommandKey(uuid, now);
  const expiry = now + 24 * 60 * 60_000;
  assert.deepEqual(parseSavedMutationCommandKey(key.toUpperCase(), expiry - 1), { key, expiresAt: new Date(expiry) });
  assert.equal(parseSavedMutationCommandKey(key, expiry), null);
});

test("saved commands reject malformed IDs and future-issued keys", () => {
  assert.equal(parseSavedMutationCommandKey(savedMutationCommandKey(uuid, now + 60_001), now), null);
  assert.equal(parseSavedMutationCommandKey(`${now}.${uuid} extra`, now), null);
  assert.equal(isSavedMutationReceipt(uuid), true);
  assert.equal(isSavedMutationReceipt("legacy-audit-id"), false);
});
