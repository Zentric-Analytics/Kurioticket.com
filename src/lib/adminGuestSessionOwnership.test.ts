import assert from "node:assert/strict";
import test from "node:test";
import { hasRecordedGuestSessionEvidence } from "./adminGuestSessionOwnership";

test("operational fallback requires exact UUID and bounded recorded expiry, not an analytics visitor ID", () => {
  const at = new Date("2026-12-05T10:00:00Z");
  const metadata = { operationalSessionId: "12345678-1234-4123-8123-123456789abc", operationalSessionExpiresAtMs: +at + 1000 };
  assert.equal(hasRecordedGuestSessionEvidence(metadata, at), true);
  for (const value of [null, {}, { ...metadata, operationalSessionId: "visitor-123" }, { ...metadata, applicationSource: "BOT" },
    { ...metadata, operationalSessionExpiresAtMs: +at - 1 }, { ...metadata, operationalSessionExpiresAtMs: +at + 1800001 },
    { ...metadata, operationalSessionExpiresAtMs: String(+at + 1000) }]) {
    assert.equal(hasRecordedGuestSessionEvidence(value, at), false);
  }
});
