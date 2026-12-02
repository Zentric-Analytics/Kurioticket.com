import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { buildOverviewSearchTrends, buildOverviewVisitorTrend, overviewTrendWindow, reconcileOverviewTrend, type TrendSegment } from "./overviewSearchTrends";

test("hourly buckets cover exactly the selected window including its partial final hour", () => {
  const window = overviewTrendWindow(new Date("2026-11-30T08:00:00Z"), new Date("2026-11-30T10:35:00Z"), "America/Los_Angeles");
  assert.equal(window.granularity, "hour");
  assert.deepEqual(window.buckets, [
    { from: "2026-11-30T08:00:00.000Z", to: "2026-11-30T09:00:00.000Z" },
    { from: "2026-11-30T09:00:00.000Z", to: "2026-11-30T10:00:00.000Z" },
    { from: "2026-11-30T10:00:00.000Z", to: "2026-11-30T10:35:00.000Z" },
  ]);
  const dst = overviewTrendWindow(new Date("2026-11-01T07:00:00Z"), new Date("2026-11-02T08:00:00Z"), "America/Los_Angeles");
  assert.equal(dst.granularity, "hour");
  assert.equal(dst.buckets.length, 25);
  assert.equal(dst.buckets.at(-1)?.to, dst.to);
});

test("longer ranges follow local days across DST and retain partial boundaries", () => {
  const window = overviewTrendWindow(new Date("2026-10-31T12:00:00Z"), new Date("2026-11-02T11:00:00Z"), "America/Los_Angeles");
  assert.equal(window.granularity, "day");
  assert.equal(window.buckets.length, 3);
  assert.equal(window.buckets[0].to, "2026-11-01T07:00:00.000Z");
  assert.equal(window.buckets[1].to, "2026-11-02T08:00:00.000Z");
  assert.equal(window.buckets[2].to, window.to);
  for (let i = 1; i < window.buckets.length; i++) assert.equal(window.buckets[i].from, window.buckets[i - 1].to);
  assert.throws(() => overviewTrendWindow(new Date("2026-01-01"), new Date("2026-08-01"), "UTC"));
});

test("cumulative values use exact grouped counts, maintain UNKNOWN and independent handoffs, and reconcile each donut", () => {
  const window = overviewTrendWindow(new Date("2026-11-30T08:00:00Z"), new Date("2026-11-30T11:00:00Z"), "America/Los_Angeles");
  const trends = buildOverviewSearchTrends("staging", window, [
    { bucket: 0, kind: "searches", source: "WEB", status: "SUCCESS", count: BigInt(2) },
    { bucket: 2, kind: "searches", source: "IOS", status: "FAILED", count: BigInt(1) },
    { bucket: 1, kind: "searches", source: "bogus", status: "PARTIAL", count: BigInt(1) },
    { bucket: 2, kind: "handoffs", source: "CAR", status: null, count: BigInt(2) },
  ]);
  assert.deepEqual(trends.platforms.WEB, [0, 2, 2, 2]);
  assert.deepEqual(trends.platforms.IOS, [0, 0, 0, 1]);
  assert.deepEqual(trends.platforms.UNKNOWN, [0, 0, 1, 1]);
  assert.deepEqual(trends.platforms.BOT, [0, 0, 0, 0]);
  assert.deepEqual(trends.performance?.PARTIAL, [0, 0, 1, 1]);
  assert.deepEqual(trends.handoffs?.CAR, [0, 0, 0, 2]);
  const segments: TrendSegment[] = [
    { category: "WEB", label: "Website", color: "#2563EB", value: 2 },
    { category: "IOS", label: "iOS", color: "#8B5CF6", value: 1 },
    { category: "UNKNOWN", label: "Unverified", color: "#64748B", value: 1 },
  ];
  assert.ok(reconcileOverviewTrend(4, segments, trends.platforms, trends.times));
  assert.equal(reconcileOverviewTrend(3, segments.slice(0, 2), trends.platforms, trends.times), null);
  assert.equal(reconcileOverviewTrend(4, [{ ...segments[0], value: 1 }, { ...segments[1], value: 2 }, segments[2]], trends.platforms, trends.times), null);
  assert.equal(reconcileOverviewTrend(4, segments, { ...trends.platforms, WEB: [0, 3, 1, 2] }, trends.times), null);
  assert.equal(reconcileOverviewTrend(4, segments, null, trends.times), null);
  assert.throws(() => buildOverviewSearchTrends("staging", window, [{ bucket: 3, kind: "searches", source: "WEB", status: "SUCCESS", count: 1 }]));
});

test("zero and invalid outcomes remain distinct; failed reads never manufacture a series", () => {
  const window = overviewTrendWindow(new Date("2026-11-30T00:00:00Z"), new Date("2026-11-30T01:00:00Z"), "UTC");
  const zero = buildOverviewSearchTrends("production", window, []);
  assert.deepEqual(zero.platforms.BOT, [0, 0]);
  const unknown = buildOverviewSearchTrends("production", window, [
    { bucket: 0, kind: "searches", source: "BOT", status: "DISABLED", count: 1 },
    { bucket: 0, kind: "handoffs", source: "OTHER", status: null, count: 1 },
  ]);
  assert.equal(unknown.performance, null);
  assert.equal(unknown.handoffs, null);
  assert.deepEqual(unknown.platforms.BOT, [0, 1]);
});

test("Overview-only SQL uses admin authorization and the existing canonical record predicates", () => {
  const source = readFileSync("src/services/overviewSearchTrendService.ts", "utf8");
  assert.ok(source.indexOf("await requireAdminApiSession()") < source.indexOf("getOptionalPrisma();"));
  assert.match(source, /JOIN "SearchHistory" s ON s\."createdAt" >= b\.starts_at AND s\."createdAt" < b\.ends_at/);
  assert.match(source, /s\.query->>'environment' = \$\{environment\} AND s\."countAsSearch" = TRUE/);
  assert.match(source, /JOIN "RedirectLog" r ON r\."createdAt" >= b\.starts_at AND r\."createdAt" < b\.ends_at/);
  assert.match(source, /r\.metadata->>'environment' = \$\{environment\}/);
  assert.match(source, /statement_timeout = '4000ms'/);
  assert.doesNotMatch(source, /JourneyEvent|visitorId|userId|destinationUrl/);
});

test("visitor activity accumulates the same four eligible action-event counts across exact boundaries", () => {
  const window = overviewTrendWindow(new Date("2026-12-01T08:00:00Z"), new Date("2026-12-01T10:35:00Z"), "America/Los_Angeles");
  const rows = [
    { bucket: 0, category: "SEARCH_COMPLETED", count: BigInt(4) },
    { bucket: 1, category: "SEARCH_COMPLETED", count: 7 },
    { bucket: 0, category: "RESULTS_VIEWED", count: 4 },
    { bucket: 2, category: "RESULTS_VIEWED", count: 7 },
    { bucket: 2, category: "PROVIDER_HANDOFF_STARTED", count: 7 },
  ];
  const trend = buildOverviewVisitorTrend("staging", window, rows);
  assert.deepEqual(trend.series, {
    SEARCH_COMPLETED: [0, 4, 11, 11], RESULTS_VIEWED: [0, 4, 4, 11],
    OFFER_SELECTED: [0, 0, 0, 0], PROVIDER_HANDOFF_STARTED: [0, 0, 0, 7],
  });
  assert.equal(trend.times.at(-1), window.to);
  const segments: TrendSegment[] = [
    { category: "SEARCH_COMPLETED", label: "Search events", color: "#2563EB", value: 11 },
    { category: "RESULTS_VIEWED", label: "Results views", color: "#8B5CF6", value: 11 },
    { category: "OFFER_SELECTED", label: "Offer selections", color: "#16A34A", value: 0 },
    { category: "PROVIDER_HANDOFF_STARTED", label: "Provider handoffs", color: "#0891B2", value: 7 },
  ];
  assert.ok(reconcileOverviewTrend(29, segments, trend.series, trend.times));
  assert.equal(reconcileOverviewTrend(30, [{ ...segments[0], value: 12 }, ...segments.slice(1)], trend.series, trend.times), null);
  assert.equal(reconcileOverviewTrend(29, segments, null, trend.times), null);
  const zero = buildOverviewVisitorTrend("staging", window, []);
  assert.ok(reconcileOverviewTrend(0, segments.map(item => ({ ...item, value: 0 })), zero.series, zero.times));
  for (const row of [
    { bucket: 3, category: "SEARCH_COMPLETED", count: 1 },
    { bucket: 0, category: "FLIGHT_DETAILS_VIEWED", count: 1 },
    { bucket: 0, category: "OFFER_SELECTED", count: -1 },
    { bucket: 0, category: "RESULTS_VIEWED", count: 1.5 },
  ]) assert.throws(() => buildOverviewVisitorTrend("staging", window, [row]));
});
