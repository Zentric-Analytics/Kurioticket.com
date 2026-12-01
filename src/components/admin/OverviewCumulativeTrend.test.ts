import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createJiti } from "jiti";
import { buildOverviewSearchTrends, overviewTrendWindow, type TrendSegment } from "@/lib/overviewSearchTrends";

const jiti = createJiti(import.meta.url, { jsx: { runtime: "automatic" }, fsCache: false });
const { OverviewCumulativeTrend, overviewTrendAxisWidth } = jiti("./OverviewCumulativeTrend") as typeof import("./OverviewCumulativeTrend");
const segments: TrendSegment[] = [
  { category: "WEB", label: "Website", value: 13, color: "#2563EB" },
  { category: "IOS", label: "iOS", value: 3, color: "#8B5CF6" },
  { category: "ANDROID", label: "Android", value: 3, color: "#16A34A" },
  { category: "BOT", label: "Bots", value: 0, color: "#EA580C" },
];
const window = overviewTrendWindow(new Date("2026-11-30T08:00:00Z"), new Date("2026-11-30T10:00:00Z"), "America/Los_Angeles");
const trends = buildOverviewSearchTrends("staging", window, [
  { bucket: 0, kind: "searches", source: "WEB", status: "SUCCESS", count: 4 },
  { bucket: 1, kind: "searches", source: "WEB", status: "SUCCESS", count: 9 },
  { bucket: 0, kind: "searches", source: "IOS", status: "SUCCESS", count: 1 },
  { bucket: 1, kind: "searches", source: "IOS", status: "SUCCESS", count: 2 },
  { bucket: 1, kind: "searches", source: "ANDROID", status: "SUCCESS", count: 3 },
]);
test("cumulative chart uses short heading, color-matched active lines and complete tooltips without redundant labels", () => {
  const html = renderToStaticMarkup(createElement(OverviewCumulativeTrend, {
    total: 19, segments, trends, series: trends.platforms, label: "Accumulated searches by platform", heading: "Platform trend", axisWidth: 4,
  }));
  assert.equal((html.match(/data-trend-category=/g) ?? []).length, 3);
  assert.match(html, /<figcaption[^>]*>Platform trend<\/figcaption>/);
  assert.match(html, /data-testid="overview-trend-axis-gutter"[^>]*style="width:4ch"/);
  assert.equal((html.match(/data-trend-marker="WEB"/g) ?? []).length, trends.times.length);
  assert.equal((html.match(/data-trend-marker="IOS"/g) ?? []).length, trends.times.length);
  assert.equal((html.match(/data-trend-marker="ANDROID"/g) ?? []).length, trends.times.length);
  assert.doesNotMatch(html, /data-trend-label=|viewBox="0 0 12 80"/);
  assert.match(html, /grid-cols-\[auto_minmax\(0,1fr\)\]/);
  assert.match(html, /aria-label="Accumulated searches by platform: Website 13, iOS 3, Android 3, Bots 0; total 19"/);
  assert.match(html, /data-trend-category="WEB" data-trend-final="13"[^>]*d="M 0 80 C [^"]+"[^>]*stroke="#2563EB"/);
  assert.doesNotMatch(html, /data-trend-category="BOT"|data-trend-marker="BOT"|stroke="#EA580C"|stop-color="#EA580C"/);
  assert.match(html, /title="[^"]*Bots: 0/);
  assert.match(html, /<linearGradient/);
  assert.match(html, /title="[^"]*Website: 4/);
  const accessibleData = html.match(/<div class="sr-only" data-testid="overview-trend-accessible-data">([\s\S]*?)<\/div>/);
  assert.ok(accessibleData);
  assert.match(accessibleData[1], /^<table><caption>Accumulated searches by platform — accumulated counts at bucket boundaries<\/caption>/);
  assert.match(accessibleData[1], /<th scope="col">iOS<\/th>/);
  assert.match(accessibleData[1], /<th scope="col">Android<\/th>/);
  assert.match(accessibleData[1], /<td>13<\/td><td>3<\/td><td>3<\/td><td>0<\/td><\/tr><\/tbody><\/table>$/);
  assert.doesNotMatch(html.slice(0, accessibleData.index), /accumulated counts at bucket boundaries|<caption>/);
  assert.doesNotMatch(html, /<table class="sr-only">|aria-hidden="true" data-testid="overview-trend-accessible-data"/);
  assert.doesNotMatch(html, /NaN|Infinity|Trend unavailable|data-bar-category/);
});

test("missing or mismatched series do not render fake observations", () => {
  for (const [total, data] of [[19, null], [20, trends]] as const) {
    const html = renderToStaticMarkup(createElement(OverviewCumulativeTrend, {
      total, segments, trends: data, series: data?.platforms ?? null, label: "Accumulated searches by platform",
    }));
    assert.match(html, /role="status"[^>]*>Trend unavailable/);
    assert.doesNotMatch(html, /data-trend-category|<svg/);
  }
});

test("shared axis gutter follows the widest formatted tick across all three independently scaled charts", () => {
  assert.equal(overviewTrendAxisWidth([[{ value: 8 }], [{ value: 31 }], [{ value: 20 }]]), 2);
  assert.equal(overviewTrendAxisWidth([[{ value: 13 }], [{ value: 31 }], [{ value: 999 }]]), 5);
  assert.equal(overviewTrendAxisWidth([[], [{ value: 0 }], []]), 2);
  assert.equal(overviewTrendAxisWidth([[{ value: Number.NaN }], [{ value: -1 }], []]), 2);
});

test("a valid all-zero trend retains its time axis and exact accessible zero counts without colored lines or markers", () => {
  const zero = buildOverviewSearchTrends("staging", window, []);
  const html = renderToStaticMarkup(createElement(OverviewCumulativeTrend, {
    total: 0, segments: segments.map(item => ({ ...item, value: 0 })), trends: zero, series: zero.platforms,
    label: "Accumulated searches by platform", heading: "Platform trend", axisWidth: 2,
  }));
  assert.match(html, /data-testid="overview-cumulative-trend"/);
  assert.match(html, /<figcaption[^>]*>Platform trend<\/figcaption>/);
  assert.match(html, /<line[^>]*stroke="#E2E8F0"/);
  assert.match(html, /aria-label="Accumulated searches by platform: Website 0, iOS 0, Android 0, Bots 0; total 0"/);
  for (const name of ["Website", "iOS", "Android", "Bots"]) assert.ok(html.includes(name + ": 0"));
  assert.match(html, /<td>0<\/td><td>0<\/td><td>0<\/td><td>0<\/td><\/tr><\/tbody><\/table>/);
  assert.doesNotMatch(html, /data-trend-category=|data-trend-marker=|<path\b|Trend unavailable|NaN|Infinity/);
});
