import assert from "node:assert/strict";
import test from "node:test";
import { createNetworkLocationObservation } from "../lib/networkLocationObservation";
import { promoteSameProgressiveNativeSource, verifiedNativeGuestSessionEvidence } from "./searchJourneyService";

const session = "00000000-0000-4000-8000-000000000123";
const publicIp = "8.8.4.4";
const base = {
  userId: null,
  visitorId: null,
  applicationSource: "ANDROID" as const,
  query: {
    operationalSessionId: session,
    operationalSessionExpiresAtMs: 1796120715041,
    searchNetwork: { ipAddress: publicIp, countryCode: "US" },
  },
};

test("only server-attributed staging native guests with saved session and ingress evidence qualify", () => {
  assert.deepEqual(verifiedNativeGuestSessionEvidence(base, "staging"), {
    source: "ANDROID", sessionId: session,
    expiryMs: 1796120715041, ipAddress: publicIp,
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
  assert.equal(verifiedNativeGuestSessionEvidence({ ...base,
    query: { ...base.query, searchNetwork: { ipAddress: "203.0.113.8", countryCode: "US" } },
  }, "staging"), null);
  assert.equal(verifiedNativeGuestSessionEvidence({ ...base,
    searchNetworkEvidence: { publicIp: "203.0.113.8", observation: null, observedAt: "2026-12-01T09:00:00.000Z" },
  }, "staging"), null, "invalid transient evidence cannot fall back to a stored public address");
});

test("signed native continuation can upgrade an unknown source without replacing the original network observation", () => {
  const initialLocation = createNetworkLocationObservation({ countryCode: "US", city: "Boston", source: "edge",
    observedAt: "2026-12-01T09:00:00.000Z",
  })!;
  const continuationLocation = createNetworkLocationObservation({ countryCode: "US", city: "New York", source: "edge",
    observedAt: "2026-12-01T09:00:01.000Z",
  })!;
  const original = { environment: "staging", applicationSource: "UNKNOWN",
    operationalSessionId: session, operationalSessionExpiresAtMs: 1796120715041,
    searchNetwork: { ipAddress: publicIp, countryCode: "US" }, networkLocation: initialLocation, destination: "Lisbon" };
  const input = { ...base, requestId: "00000000-0000-4000-8000-000000000111",
    type: "HOTEL" as const, status: "SUCCESS" as const, resultCount: 12, latencyMs: 17,
    query: { operationalSessionId: session, operationalSessionExpiresAtMs: base.query.operationalSessionExpiresAtMs },
    searchNetworkEvidence: { publicIp, observation: continuationLocation, observedAt: continuationLocation.observedAt },
    progressiveContinuationStartedAt: Date.parse(initialLocation.observedAt),
  };
  const promoted = promoteSameProgressiveNativeSource(original, input, "staging");
  assert.equal(promoted.applicationSource, "ANDROID");
  assert.equal(promoted.destination, "Lisbon");
  assert.deepEqual(promoted.searchNetwork, original.searchNetwork);
  assert.deepEqual(promoted.networkLocation, initialLocation);
  assert.equal(promoted.historicalSearchReconciliation && typeof promoted.historicalSearchReconciliation, "object");
  assert.equal(promoteSameProgressiveNativeSource(original, { ...input, searchNetworkEvidence: undefined }, "staging"), original);
  assert.equal(promoteSameProgressiveNativeSource(original, { ...input,
    searchNetworkEvidence: { ...input.searchNetworkEvidence, publicIp: "8.8.8.8" },
  }, "staging"), original);
  assert.equal(promoteSameProgressiveNativeSource(original, input, "production"), original);
  assert.equal(promoteSameProgressiveNativeSource({ ...original, applicationSource: "BOT" }, input, "staging").applicationSource, "BOT");
});
