import assert from "node:assert/strict";
import test from "node:test";
import {
  createReferralAttributionService,
  parseAttributionDays,
  type ReferralAttributionSummary,
} from "./referralAttributionService";

const fixedNow = new Date("2026-10-22T12:00:00.000Z");

test("a single verified handoff aggregate supplies totals, providers and safe source paths", async () => {
  let calls = 0;
  const service = createReferralAttributionService(() => ({
    $queryRaw: async query => {
      calls++;
      assert.match(query.sql, /count\(correlation\."searchHistoryId"\)/);
      assert.match(query.sql, /LEFT JOIN LATERAL/);
      assert.match(query.sql, /r\."createdAt" >= \?/);
      assert.match(query.sql, /r\."createdAt" < \?/);
      assert.ok(query.values.includes("production"));
      return [
        { provider: "Duffel", type: "FLIGHT", sourcePage: "/flights/results?private=1", total: BigInt(3), linkedToSearch: BigInt(2) },
        { provider: "KAYAK sandbox", type: "HOTEL", sourcePage: "/hotels/details#rate", total: BigInt(2), linkedToSearch: BigInt(1) },
      ];
    },
  }), () => fixedNow);

  const summary = await service.getSummary(7, "production");

  assert.equal(calls, 1);
  assert.deepEqual(summary, {
    dataAvailable: true,
    environment: "production",
    window: { start: "2026-10-15T12:00:00.000Z", end: "2026-10-22T12:00:00.000Z", days: 7 },
    handoffs: { total: 5, linkedToSearch: 3, notLinkedToSearch: 2 },
    providers: [
      { provider: "Duffel", product: "flight", handoffs: 3 },
      { provider: "KAYAK sandbox", product: "hotel", handoffs: 2 },
    ],
    sourcePages: [
      { sourcePage: "/flights/results", handoffs: 3 },
      { sourcePage: "/hotels/details", handoffs: 2 },
    ],
  } satisfies ReferralAttributionSummary);
  assert.equal(JSON.stringify(summary).includes("private=1"), false);
});

test("car and hotel handoffs from the same provider stay separate in referral attribution", async () => {
  const service = createReferralAttributionService(() => ({
    $queryRaw: async () => [
      { provider: "KAYAK sandbox", type: "HOTEL", sourcePage: "/hotels/details", total: BigInt(1), linkedToSearch: BigInt(1) },
      { provider: "KAYAK sandbox", type: "CAR", sourcePage: "/cars/details", total: BigInt(2), linkedToSearch: BigInt(2) },
    ],
  }), () => fixedNow);
  const summary = await service.getSummary(7, "staging");
  assert.equal(summary.dataAvailable, true);
  assert.deepEqual(summary.providers, [
    { provider: "KAYAK sandbox", product: "car", handoffs: 2 },
    { provider: "KAYAK sandbox", product: "hotel", handoffs: 1 },
  ]);
});

test("unavailable or contradictory counts are distinguishable from an empty window", async () => {
  const offline = createReferralAttributionService(() => null, () => fixedNow);
  const empty = createReferralAttributionService(() => ({ $queryRaw: async () => [] }), () => fixedNow);
  const invalid = createReferralAttributionService(() => ({
    $queryRaw: async () => [{ provider: "Kayak", type: "HOTEL", sourcePage: "unknown", total: BigInt(2), linkedToSearch: BigInt(3) }],
  }), () => fixedNow);

  for (const source of [offline, invalid]) {
    const summary = await source.getSummary(30, "staging");
    assert.equal(summary.dataAvailable, false);
    assert.equal(summary.environment, "staging");
  }
  const summary = await empty.getSummary(30, "staging");
  assert.equal(summary.dataAvailable, true);
  assert.deepEqual(summary.handoffs, { total: 0, linkedToSearch: 0, notLinkedToSearch: 0 });
});

test("regional Today uses local midnight and can preserve the original exclusive cutoff", async () => {
  const now = new Date("2026-11-25T00:30:00.000Z");
  const savedEnd = new Date("2026-11-24T23:30:00.000Z");
  const service = createReferralAttributionService(() => ({
    $queryRaw: async query => {
      assert.deepEqual(query.values.filter(value => value instanceof Date).map(value => value.toISOString()),
        ["2026-11-24T23:00:00.000Z", savedEnd.toISOString()]);
      return [];
    },
  }), () => now);
  const summary = await service.getSummary(1, "production", "today", "Africa/Lagos", savedEnd);
  assert.equal(summary.dataAvailable, true);
  assert.deepEqual(summary.window, { start: "2026-11-24T23:00:00.000Z", end: savedEnd.toISOString(), days: 1 });
});

test("attribution reporting window accepts only an explicit bounded day count", () => {
  assert.equal(parseAttributionDays(null), 1);
  assert.equal(parseAttributionDays("7"), 7);
  assert.equal(parseAttributionDays("30"), 30);
  assert.equal(parseAttributionDays("1"), 1);
  assert.equal(parseAttributionDays("90"), 90);
  for (const invalid of ["0", "91", "1.5", " 7", "-3", "all"]) {
    assert.equal(parseAttributionDays(invalid), null);
  }
});

test("sentinel and normalized unknown handoff sources share a non-navigable bucket", async () => {
  const service = createReferralAttributionService(() => ({
    $queryRaw: async () => [
      { provider: "KAYAK sandbox", type: "HOTEL", sourcePage: "unknown", total: BigInt(1), linkedToSearch: BigInt(1) },
      { provider: "KAYAK sandbox", type: "HOTEL", sourcePage: "/unknown", total: BigInt(1), linkedToSearch: BigInt(1) },
    ],
  }), () => fixedNow);
  const summary = await service.getSummary(30, "staging");
  assert.deepEqual(summary.sourcePages, [{ sourcePage: "unknown", handoffs: 2 }]);
});
