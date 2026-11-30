import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createJiti } from "jiti";
import { buildOverviewSearchTrends, overviewTrendWindow, type TrendSegment } from "@/lib/overviewSearchTrends";

const jiti = createJiti(import.meta.url, { jsx: { runtime: "automatic" }, fsCache: false });
const { OverviewCumulativeTrend } = jiti("./OverviewCumulativeTrend") as typeof import("./OverviewCumulativeTrend");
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
test("cumulative chart uses separate color-matched smooth lines, fills, exact tooltips and name-only labels", () => {
  const html = renderToStaticMarkup(createElement(OverviewCumulativeTrend, {
    total: 19, segments, trends, series: trends.platforms, label: "Accumulated searches by platform",
  }));
  assert.equal((html.match(/data-trend-category=/g) ?? []).length, 4);
  assert.equal((html.match(/data-trend-label=/g) ?? []).length, 4);
  assert.match(html, /aria-label="Accumulated searches by platform: Website 13, iOS 3, Android 3, Bots 0; total 19"/);
  assert.match(html, /data-trend-category="WEB" data-trend-final="13"[^>]*d="M 0 80 C [^"]+"[^>]*stroke="#2563EB"/);
  assert.match(html, /data-trend-category="BOT" data-trend-final="0"[^>]*stroke="#EA580C"/);
  assert.match(html, /data-trend-label="IOS"[^>]*>iOS<\/span>/);
  assert.match(html, /data-trend-label="ANDROID"[^>]*>Android<\/span>/);
  assert.match(html, /<linearGradient/);
  assert.match(html, /title="[^"]*Website: 4/);
  assert.match(html, /<table class="sr-only">/);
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
