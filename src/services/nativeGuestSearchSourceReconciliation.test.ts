import assert from "node:assert/strict";
import test from "node:test";
import { verifiedNativeGuestSessionEvidence } from "./searchJourneyService";

const session = "840cdbc1-f09a-4187-bb8b-0b69acaff4fc";
const base = {
  userId: null,
  visitorId: null,
  applicationSource: "ANDROID" as const,
  query: {
    operationalSessionId: session,
    operationalSessionExpiresAtMs: 1796120715041,
    searchNetwork: { ipAddress: "50.201.185.11", countryCode: "US" },
  },
};

test("only server-attributed staging native guests with saved session and ingress evidence qualify", () => {
  assert.deepEqual(verifiedNativeGuestSessionEvidence(base, "staging"), {
    source: "ANDROID", sessionId: session,
    expiryMs: 1796120715041, ipAddress: "50.201.185.11",
  });
  assert.deepEqual(verifiedNativeGuestSessionEvidence({ ...base, applicationSource: "IOS" }, "staging")?.source, "IOS");
  assert.equal(verifiedNativeGuestSessionEvidence(base, "production"), null);
  assert.equal(verifiedNativeGuestSessionEvidence({ ...base, userId: "account" }, "staging"), null);
  assert.equal(verifiedNativeGuestSessionEvidence({ ...base, visitorId: "consented" }, "staging"), null);
});

test("an unverified, web, bot, incomplete or malformed source can never initiate reconciliation", () => {
  for (const source of ["UNKNOWN", "WEB", "BOT"] as const) {
    assert.equal(verifiedNativeGuestSessionEvidence({ ...base, applicationSource: source }, "staging"), null);
  }
  assert.equal(verifiedNativeGuestSessionEvidence({ ...base, query: { ...base.query, operationalSessionId: "not-a-session" } }, "staging"), null);
  assert.equal(verifiedNativeGuestSessionEvidence({ ...base, query: { ...base.query, operationalSessionExpiresAtMs: null } }, "staging"), null);
  assert.equal(verifiedNativeGuestSessionEvidence({ ...base, query: { ...base.query, searchNetwork: { ipAddress: null } } }, "staging"), null);
});
