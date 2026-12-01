import assert from "node:assert/strict";
import test from "node:test";
import { promoteSameProgressiveNativeSource, verifiedNativeGuestSessionEvidence } from "./searchJourneyService";

const session = "00000000-0000-4000-8000-000000000123";
const base = {
  userId: null,
  visitorId: null,
  applicationSource: "ANDROID" as const,
  query: {
    operationalSessionId: session,
    operationalSessionExpiresAtMs: 1796120715041,
    searchNetwork: { ipAddress: "203.0.113.8", countryCode: "US" },
  },
};

test("only server-attributed staging native guests with saved session and ingress evidence qualify", () => {
  assert.deepEqual(verifiedNativeGuestSessionEvidence(base, "staging"), {
    source: "ANDROID", sessionId: session,
    expiryMs: 1796120715041, ipAddress: "203.0.113.8",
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
  // UUIDs use 8-4-4-4-12 groups; reject a missing fifth-group delimiter and wrong v4/variant bits.
  for (const badId of [
    "00000000-0000-4000-8000000000000123",
    "00000000-0000-1000-8000-000000000123",
    "00000000-0000-4000-7000-000000000123",
    "00000000-0000-4000-8000-000000000123-extra",
  ]) assert.equal(verifiedNativeGuestSessionEvidence({ ...base, query: { ...base.query, operationalSessionId: badId } }, "staging"), null);
  assert.equal(verifiedNativeGuestSessionEvidence({ ...base, query: { ...base.query, operationalSessionId: "not-a-session" } }, "staging"), null);
  assert.equal(verifiedNativeGuestSessionEvidence({ ...base, query: { ...base.query, operationalSessionExpiresAtMs: null } }, "staging"), null);
  assert.equal(verifiedNativeGuestSessionEvidence({ ...base, query: { ...base.query, searchNetwork: { ipAddress: null } } }, "staging"), null);
});

test("one progressive search may upgrade its own unknown source after signed native continuity", () => {
  const original = { environment: "staging", applicationSource: "UNKNOWN",
    operationalSessionId: session, operationalSessionExpiresAtMs: 1796120715041,
    searchNetwork: { ipAddress: "203.0.113.8", countryCode: "US" }, destination: "Lisbon" };
  const input = { ...base, requestId: "00000000-0000-4000-8000-000000000111",
    type: "HOTEL" as const, status: "SUCCESS" as const, query: { ...base.query }, resultCount: 12, latencyMs: 17 };
  const promoted = promoteSameProgressiveNativeSource(original, input, "staging");
  assert.equal(promoted.applicationSource, "ANDROID");
  assert.equal(promoted.destination, "Lisbon");
  assert.equal(promoted.historicalSearchReconciliation && typeof promoted.historicalSearchReconciliation, "object");
  assert.equal(promoteSameProgressiveNativeSource(original, { ...input, query: { ...input.query, searchNetwork: { ipAddress: "203.0.113.9" } } }, "staging"), original);
  assert.equal(promoteSameProgressiveNativeSource(original, input, "production"), original);
  assert.equal(promoteSameProgressiveNativeSource({ ...original, applicationSource: "BOT" }, input, "staging").applicationSource, "BOT");
});
