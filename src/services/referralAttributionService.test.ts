import assert from "node:assert/strict";
import test from "node:test";
import {
  createReferralAttributionService,
  parseAttributionDays,
  type ReferralAttributionSummary,
} from "./referralAttributionService";

const fixedNow = new Date("2026-10-22T12:00:00.000Z");

test("attribution summary reports handoffs by provider and safe source path without claiming bookings", async () => {
  let groupByArgs: unknown;
  let linkedCountArgs: unknown;
  let isolationLevel: unknown;
  const transaction = {
    $queryRaw: async (query: unknown) => { linkedCountArgs = query; return [{ linkedToSearch: 3n }]; },
    redirectLog: {
      count: async () => 5,
      groupBy: async (args: unknown) => {
        groupByArgs = args;
        return [
          { provider: "Duffel", type: "FLIGHT" as const, sourcePage: "/flights/results?private=1", _count: { _all: 3 } },
          { provider: "KAYAK sandbox", type: "HOTEL" as const, sourcePage: "/hotels/details#rate", _count: { _all: 2 } },
        ];
      },
    },
  };
  const service = createReferralAttributionService(() => ({
    $transaction: async (operation, options) => {
      isolationLevel = options?.isolationLevel;
      return operation(transaction);
    },
  }), () => fixedNow);

  const summary = await service.getSummary(7, "production");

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
  assert.deepEqual((groupByArgs as { where: { metadata: unknown } }).where.metadata, {
    path: ["environment"], equals: "production",
  });
  const evidence = linkedCountArgs as { sql: string; values: unknown[] };
  assert.match(evidence.sql, /operationalRequestId/);
  assert.match(evidence.sql, /operationalHotelSnapshotId/);
  assert.match(evidence.sql, /PROVIDER_HANDOFF_STARTED/);
  assert.match(evidence.sql, /correlation\."searchHistoryId" IS NOT NULL/);
  assert.ok(evidence.values.includes("production"));
  assert.equal(JSON.stringify(summary).includes("private=1"), false);
  assert.equal(isolationLevel, "RepeatableRead");
});

test("car and hotel handoffs from the same provider stay separate in referral attribution", async () => {
  const service = createReferralAttributionService(() => ({
    $transaction: async fn => fn({
      $queryRaw: async () => [{ linkedToSearch: 3n }],
      redirectLog: {
        count: async () => 3,
        groupBy: async () => [
          { provider: "KAYAK sandbox", type: "HOTEL", sourcePage: "/hotels/details", _count: { _all: 1 } },
          { provider: "KAYAK sandbox", type: "CAR", sourcePage: "/cars/details", _count: { _all: 2 } },
        ],
      },
    }),
  }), () => fixedNow);
  const summary = await service.getSummary(7, "staging");
  assert.equal(summary.dataAvailable, true);
  assert.deepEqual(summary.providers, [
    { provider: "KAYAK sandbox", product: "car", handoffs: 2 },
    { provider: "KAYAK sandbox", product: "hotel", handoffs: 1 },
  ]);
});

test("attribution defaults to unavailable rather than inventing zero-conversion data", async () => {
  const service = createReferralAttributionService(() => null, () => fixedNow);
  const summary = await service.getSummary(30, "staging");

  assert.equal(summary.dataAvailable, false);
  assert.equal(summary.handoffs.total, 0);
  assert.equal(summary.environment, "staging");
});

test("regional referral Today uses local midnight in the database scope", async () => {
  const now = new Date("2026-11-24T23:30:00.000Z");
  const bounds: Array<{ gte: Date; lt: Date }> = [];
  let queryValues: unknown[] = [];
  const service = createReferralAttributionService(() => ({
    $transaction: async fn => fn({
      $queryRaw: async query => { queryValues = query.values; return [{ linkedToSearch: 0n }]; },
      redirectLog: {
        count: async args => {
          bounds.push((args as { where: { createdAt: { gte: Date; lt: Date } } }).where.createdAt);
          return 0;
        },
        groupBy: async () => [],
      },
    }),
  }), () => now);
  const summary = await service.getSummary(1, "production", "today", "Africa/Lagos");
  assert.equal(summary.dataAvailable, true);
  assert.equal(summary.window.start, "2026-11-24T23:00:00.000Z");
  assert.deepEqual(bounds.map(bound => [bound.gte.toISOString(), bound.lt.toISOString()]),
    [["2026-11-24T23:00:00.000Z", now.toISOString()]]);
  assert.deepEqual(queryValues.filter(value => value instanceof Date).map(value => (value as Date).toISOString()),
    ["2026-11-24T23:00:00.000Z", now.toISOString()]);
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

test("linked handoffs are counted as distinct redirects even when multiple journey events exist", async () => {
  let linkedCountQuery: unknown;
  const service = createReferralAttributionService(() => ({
    $transaction: async fn => fn({
      $queryRaw: async query => { linkedCountQuery = query; return [{ linkedToSearch: 1n }]; },
      redirectLog: {
        count: async () => 2,
        groupBy: async () => [{ provider: "KAYAK sandbox", type: "HOTEL", sourcePage: "/hotel_details", _count: { _all: 2 } }],
      },
    }),
  }), () => fixedNow);
  const summary = await service.getSummary(30, "staging");
  assert.deepEqual(summary.handoffs, { total: 2, linkedToSearch: 1, notLinkedToSearch: 1 });
  const sql = (linkedCountQuery as { sql: string }).sql;
  assert.match(sql, /SELECT count\(\*\)/);
  assert.match(sql, /LEFT JOIN LATERAL/);
  assert.match(sql, /correlation\."searchHistoryId" IS NOT NULL/);
});

test("sentinel and normalized unknown handoff sources share a non-navigable bucket", async () => {
  const service = createReferralAttributionService(() => ({
    $transaction: async fn => fn({
      $queryRaw: async () => [{ linkedToSearch: 2n }],
      redirectLog: {
        count: async () => 2,
        groupBy: async () => [
          { provider: "KAYAK sandbox", type: "HOTEL", sourcePage: "unknown", _count: { _all: 1 } },
          { provider: "KAYAK sandbox", type: "HOTEL", sourcePage: "/unknown", _count: { _all: 1 } },
        ],
      },
    }),
  }), () => fixedNow);
  const summary = await service.getSummary(30, "staging");
  assert.deepEqual(summary.sourcePages, [{ sourcePage: "unknown", handoffs: 2 }]);
});

test("a missing verified correlation aggregate makes the report unavailable, not falsely unlinked", async () => {
  const service = createReferralAttributionService(() => ({
    $transaction: async fn => fn({
      $queryRaw: async () => [],
      redirectLog: { count: async () => 2, groupBy: async () => [] },
    }),
  }), () => fixedNow);
  assert.equal((await service.getSummary(1, "staging")).dataAvailable, false);
});
