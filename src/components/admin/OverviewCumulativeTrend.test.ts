import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createJiti } from "jiti";
import { buildOverviewSearchTrends, overviewTrendWindow, type TrendSegment } from "@/lib/overviewSearchTrends";
import { selectOverviewTrendHover, overviewTrendTooltipPosition, overviewTrendTooltipBounds } from "@/lib/overviewTrendHover";

const jiti = createJiti(import.meta.url, { jsx: { runtime: "automatic" }, fsCache: false });
const { OverviewCumulativeTrend, overviewTrendAxisWidth, overviewTrendTimeIndices } = jiti("./OverviewCumulativeTrend") as typeof import("./OverviewCumulativeTrend");
const segments: TrendSegment[] = [
  { category: "WEB", label: "Website", value: 13, color: "#0047FF" },
  { category: "IOS", label: "iOS", value: 3, color: "#6221A6" },
  { category: "ANDROID", label: "Android", value: 3, color: "#A65A2A" },
  { category: "BOT", label: "Bots", value: 0, color: "#111111" },
];
const window = overviewTrendWindow(new Date("2026-11-30T08:00:00Z"), new Date("2026-11-30T10:00:00Z"), "America/Los_Angeles");
const trends = buildOverviewSearchTrends("staging", window, [
  { bucket: 0, kind: "searches", source: "WEB", status: "SUCCESS", count: 4 },
  { bucket: 1, kind: "searches", source: "WEB", status: "SUCCESS", count: 9 },
  { bucket: 0, kind: "searches", source: "IOS", status: "SUCCESS", count: 1 },
  { bucket: 1, kind: "searches", source: "IOS", status: "SUCCESS", count: 2 },
  { bucket: 1, kind: "searches", source: "ANDROID", status: "SUCCESS", count: 3 },
]);
test("cumulative chart uses short heading, color-matched active lines and a single line-specific hover layer", () => {
  const html = renderToStaticMarkup(createElement(OverviewCumulativeTrend, {
    total: 19, segments, trends, series: trends.platforms, label: "Accumulated searches by platform", heading: "Platform trend", axisWidth: 4,
  }));
  assert.equal((html.match(/data-trend-category=/g) ?? []).length, 3);
  assert.match(html, /<figcaption[^>]*>Platform trend<\/figcaption>/);
  assert.match(html, /data-testid="overview-trend-axis-gutter"[^>]*text-\[#CBD5E1\][^>]*style="width:4ch;height:80px"/);
  assert.match(html, /relative col-start-2 h-4 @container[^>]*text-\[#CBD5E1\]/);
  assert.equal((html.match(/data-trend-marker="WEB"/g) ?? []).length, 1);
  assert.equal((html.match(/data-trend-marker="IOS ANDROID"/g) ?? []).length, 1);
  assert.match(html, /data-trend-marker="IOS ANDROID" data-trend-shared-endpoint="true"[^>]*conic-gradient\(#6221A6 0deg 180deg, #A65A2A 180deg 360deg\)[^>]*><span class="size-\[3px\] rounded-full bg-\[#0C1B2B\]"/);
  assert.doesNotMatch(html, /data-trend-overlap=/);
  assert.doesNotMatch(html, /data-trend-label=|viewBox="0 0 12 80"/);
  assert.match(html, /grid-cols-\[auto_minmax\(0,1fr\)\]/);
  assert.match(html, /aria-label="Accumulated searches by platform: Website 13, iOS 3, Android 3, Bots 0; total 19"/);
  assert.match(html, /data-trend-category="WEB" data-trend-final="13"[^>]*d="M 0 80 C [^"]+"[^>]*stroke="#0047FF"/);
  // Curves are single-color strokes; dark category markers use slate borders, never white haloes.
  assert.doesNotMatch(html, /data-trend-outline=|stroke="#E2E8F0" stroke-width="5"|box-shadow:/);
  assert.match(html, /data-trend-marker="WEB"[^>]*background-color:#0047FF;border-color:#64748B/);
  assert.doesNotMatch(html, /data-trend-category="BOT"|data-trend-marker="BOT"|stroke="#111111"|stop-color="#111111"/);
  assert.match(html, /data-testid="overview-trend-hover-area"/);
  assert.doesNotMatch(html, /title="|data-testid="overview-trend-tooltip"/);
  assert.match(html, /<linearGradient/);
  assert.match(html, /<td>4<\/td><td>1<\/td><td>0<\/td><td>0<\/td>/);
  assert.equal((html.match(/data-trend-marker="[^"]+"[^>]*style="left:100%;/g) ?? []).length, 2);
  assert.equal((html.match(/data-testid="overview-trend-hover-area"/g) ?? []).length, 1);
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
    assert.match(html, /role="status" class="text-xs text-\[#CBD5E1\]">Trend unavailable/);
    assert.doesNotMatch(html, /data-trend-category|<svg/);
  }
});

test("shared axis gutter follows the widest formatted tick across all three independently scaled charts", () => {
  assert.equal(overviewTrendAxisWidth([[{ value: 8 }], [{ value: 31 }], [{ value: 20 }]]), 2);
  assert.equal(overviewTrendAxisWidth([[{ value: 13 }], [{ value: 31 }], [{ value: 999 }]]), 5);
  assert.equal(overviewTrendAxisWidth([[], [{ value: 0 }], []]), 2);
  assert.equal(overviewTrendAxisWidth([[{ value: Number.NaN }], [{ value: -1 }], []]), 2);
});

test("a valid all-zero trend retains axes and a zero baseline and keeps exact accessible zero counts", () => {
  const zero = buildOverviewSearchTrends("staging", window, []);
  const html = renderToStaticMarkup(createElement(OverviewCumulativeTrend, {
    total: 0, segments: segments.map(item => ({ ...item, value: 0 })), trends: zero, series: zero.platforms,
    label: "Accumulated searches by platform", heading: "Platform trend", axisWidth: 2,
  }));
  assert.match(html, /data-testid="overview-cumulative-trend"/);
  assert.match(html, /<figcaption[^>]*>Platform trend<\/figcaption>/);
  assert.match(html, /<p[^>]*text-\[#CBD5E1\]">No recorded activity\.<\/p>/);
  assert.match(html, /<svg/);
  assert.match(html, /data-trend-axes="true"/);
  assert.match(html, /data-trend-zero-baseline="true" d="M 0 80 H 1000" fill="none" stroke="#94A3B8" stroke-width="2" vector-effect="non-scaling-stroke"/);
  assert.match(html, /data-trend-start="2026-11-30T08:00:00.000Z"/);
  assert.match(html, /data-trend-end="2026-11-30T10:00:00.000Z"/);
  assert.match(html, /aria-label="Accumulated searches by platform: Website 0, iOS 0, Android 0, Bots 0; total 0"/);
  // A zero-only trend intentionally has no plotted hover regions. The
  // accessible summary and full table retain every category and count.
  for (const name of ["Website", "iOS", "Android", "Bots"]) assert.ok(html.includes('<th scope="col">' + name + '</th>'));
  assert.doesNotMatch(html, /data-testid="overview-trend-hover-area"|data-testid="overview-trend-tooltip"/);
  assert.match(html, /<td>0<\/td><td>0<\/td><td>0<\/td><td>0<\/td><\/tr><\/tbody><\/table>/);
  assert.doesNotMatch(html, /data-trend-category=|data-trend-marker=|Trend unavailable|NaN|Infinity/);
});

test("one shared graph reconciles both search partitions without doubling the total", () => {
  const outcomes: TrendSegment[] = [
    { category: "SUCCESS", label: "Successful", value: 19, color: "#087A38" },
    { category: "FAILED", label: "Failed", value: 0, color: "#FF289B" },
    { category: "PARTIAL", label: "Partial", value: 0, color: "#F5E500" },
  ];
  const props = { total: 19, segments, trends, series: trends.platforms,
    comparison: { total: 19, segments: outcomes, series: trends.performance },
    label: "Accumulated search activity", heading: "Search activity trend" };
  const html = renderToStaticMarkup(createElement(OverviewCumulativeTrend, props));
  assert.equal((html.match(/data-testid="overview-cumulative-trend"/g) ?? []).length, 1);
  assert.match(html, /viewBox="0 0 1000 208"/);
  assert.match(html, /aria-label="Accumulated search activity: By Platform: Website 13, iOS 3, Android 3, Bots 0; By Performance: Successful 19, Failed 0, Partial 0; total searches 19"/);
  assert.match(html, /data-trend-category="SUCCESS" data-trend-final="19"[^>]*stroke="#087A38"/);
  // Zero groups remain at zero, show their approved colors, and have visible endpoints.
  for (const [category, color] of [["BOT", "#111111"], ["FAILED", "#FF289B"], ["PARTIAL", "#F5E500"]]) {
    assert.match(html, new RegExp('data-trend-zero-category="' + category + '"[^>]*stroke="' + color + '" stroke-width="2"'));
  }
  assert.match(html, /data-trend-marker="BOT FAILED PARTIAL" data-trend-shared-endpoint="true"/);
  assert.match(html, /data-trend-zero-point="BOT"/);
  assert.doesNotMatch(html, /stroke-dasharray="5 4"|data-trend-category="(?:BOT|FAILED|PARTIAL)"/);
  assert.match(html, /data-testid="overview-trend-hover-area"/);
  assert.doesNotMatch(html, /title="/);
  assert.match(html, /<td>13<\/td><td>3<\/td><td>3<\/td><td>0<\/td><td>19<\/td><td>0<\/td><td>0<\/td>/);
  for (const invalid of [
    { ...props.comparison, total: 20 },
    { ...props.comparison, series: null },
    { ...props.comparison, series: { ...trends.performance, SUCCESS: [0, 0, 19] } },
  ]) {
    const missing = renderToStaticMarkup(createElement(OverviewCumulativeTrend, { ...props, comparison: invalid }));
    assert.match(missing, /Trend unavailable/);
    assert.doesNotMatch(missing, /<svg|data-trend-category=/);
  }
});

test("eight approved Search Activity metrics remain simultaneous on navy without changing curves or stroke width", () => {
  const records = buildOverviewSearchTrends("staging", window, [
    { bucket: 0, kind: "searches", source: "WEB", status: "SUCCESS", count: 3 },
    { bucket: 0, kind: "searches", source: "IOS", status: "PARTIAL", count: 1 },
    { bucket: 0, kind: "searches", source: "ANDROID", status: "PARTIAL", count: 1 },
    { bucket: 1, kind: "searches", source: "WEB", status: "FAILED", count: 2 },
    { bucket: 1, kind: "searches", source: "UNKNOWN", status: "PARTIAL", count: 6 },
  ]);
  const platforms: TrendSegment[] = [
    { category: "WEB", label: "Website", value: 5, color: "#0047FF" },
    { category: "IOS", label: "iOS", value: 1, color: "#6221A6" },
    { category: "ANDROID", label: "Android", value: 1, color: "#A65A2A" },
    { category: "BOT", label: "Bots", value: 0, color: "#111111" },
    { category: "UNKNOWN", label: "Unverified", value: 6, color: "#8F98A7" },
  ];
  const outcomes: TrendSegment[] = [
    { category: "SUCCESS", label: "Successful", value: 3, color: "#087A38" },
    { category: "FAILED", label: "Failed", value: 2, color: "#FF289B" },
    { category: "PARTIAL", label: "Partial", value: 8, color: "#F5E500" },
  ];
  const html = renderToStaticMarkup(createElement(OverviewCumulativeTrend, {
    total: 13, segments: platforms, trends: records, series: records.platforms,
    comparison: { total: 13, segments: outcomes, series: records.performance },
    label: "Accumulated search activity", fullWidth: true,
  }));
  assert.equal((html.match(/data-trend-category=/g) ?? []).length, 7);
  for (const item of [...platforms, ...outcomes].filter(item => item.value > 0)) {
    assert.match(html, new RegExp('data-trend-category="' + item.category + '"[^>]*stroke="' + item.color + '" stroke-width="2"'));
  }
  assert.match(html, /data-trend-zero-category="BOT" data-trend-final="0"[^>]*d="M 0 144 H 1000"[^>]*stroke="#111111" stroke-width="2"/);
  assert.match(html, /data-trend-zero-point="BOT"[^>]*size-\[7px\]/);
  assert.match(html, /data-trend-zero-point="BOT"[^>]*top:144px;background-color:#111111;border-color:#94A3B8/);
  assert.match(html, /data-trend-marker="BOT"[^>]*size-\[10px\]/);
  assert.match(html, /data-trend-contrast-point="IOS"/);
  assert.match(html, /data-trend-contrast-point="ANDROID"/);
  assert.match(html, /<line[^>]*stroke="#273749" stroke-width="1"/);
  assert.doesNotMatch(html, /data-trend-outline=|stroke="#E2E8F0" stroke-width="5"|box-shadow:/);
  assert.match(html, /<td>5<\/td><td>1<\/td><td>1<\/td><td>0<\/td><td>6<\/td><td>3<\/td><td>2<\/td><td>8<\/td>/);
});

test("time labels adapt to plot width, preserving exact first and partial final boundaries", () => {
  const times = [...Array.from({ length: 9 }, (_, i) => i), 8.75];
  const xs = times.map(value => value / 8.75 * 1000);
  const labels = ["12 AM", "1 AM", "2 AM", "3 AM", "4 AM", "5 AM", "6 AM", "7 AM", "8 AM", "8:45 AM"];
  assert.deepEqual(overviewTrendTimeIndices(xs, labels, 672, 6), [0, 2, 4, 6, 8, 9]);
  assert.deepEqual(overviewTrendTimeIndices(xs, labels, 384, 6), [0, 2, 4, 6, 9]);
  assert.deepEqual(overviewTrendTimeIndices(xs, labels, 256, 4), [0, 3, 6, 9]);
  assert.deepEqual(overviewTrendTimeIndices(xs, labels, 160, 2), [0, 9]);
  assert.deepEqual(overviewTrendTimeIndices([0, 1000], ["12 AM", "12:10 AM"], 672, 6), [0, 1]);
  const daily = Array.from({ length: 91 }, (_, i) => i / 90 * 1000);
  const dates = daily.map((_, i) => "Jan " + (i % 31 + 1));
  const ticks = overviewTrendTimeIndices(daily, dates, 672, 6);
  assert.equal(ticks[0], 0);
  assert.equal(ticks.at(-1), 90);
  assert.ok(ticks.length <= 6);
});

test("the shared graph trims only the initial idle buckets and preserves the full accessible table", () => {
  const partialWindow = overviewTrendWindow(new Date("2026-12-01T08:00:00Z"), new Date("2026-12-01T16:45:00Z"), "America/Los_Angeles");
  const partialTrends = buildOverviewSearchTrends("staging", partialWindow, [
    { bucket: 8, kind: "searches", source: "WEB", status: "SUCCESS", count: 11 },
  ]);
  const html = renderToStaticMarkup(createElement(OverviewCumulativeTrend, {
    total: 11, segments: segments.map(item => ({ ...item, value: item.category === "WEB" ? 11 : 0 })),
    trends: partialTrends, series: partialTrends.platforms, label: "Accumulated search activity",
    comparison: { total: 11, segments: [
      { category: "SUCCESS", label: "Successful", color: "#087A38", value: 11 },
      { category: "FAILED", label: "Failed", color: "#FF289B", value: 0 },
      { category: "PARTIAL", label: "Partial", color: "#F5E500", value: 0 },
    ], series: partialTrends.performance },
  }));
  const wide = html.match(/data-trend-axis-density="wide"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? "";
  const medium = html.match(/data-trend-axis-density="medium"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? "";
  assert.equal((wide.match(/data-trend-time-index=/g) ?? []).length, 2);
  for (const label of ["8 AM", "8:45 AM"]) assert.ok(wide.includes(">" + label + "</span>"), label);
  assert.doesNotMatch(wide, />12 AM<\/span>/);
  assert.equal((medium.match(/data-trend-time-index=/g) ?? []).length, 2);
  assert.match(medium, />8:45 AM<\/span>/);
  assert.match(html, /data-trend-start="2026-12-01T16:00:00.000Z"/);
  assert.match(html, /data-trend-end="2026-12-01T16:45:00.000Z"/);
  assert.match(html, /No recorded activity before/);
  const fullTable = html.match(/data-testid="overview-trend-accessible-data">([\s\S]*?)<\/div>/)?.[1] ?? "";
  assert.equal((fullTable.match(/<tr>/g) ?? []).length, partialTrends.times.length + 1);
  assert.equal((html.match(/data-trend-marker=/g) ?? []).length, 2);
  assert.match(html, /data-trend-marker="WEB SUCCESS" data-trend-shared-endpoint="true"/);
  assert.match(html, /data-trend-marker="IOS ANDROID BOT FAILED PARTIAL" data-trend-shared-endpoint="true"/);
  assert.match(html, /data-trend-overlap="WEB SUCCESS" data-trend-overlap-category="WEB"/);
  assert.equal((html.match(/data-testid="overview-trend-hover-area"/g) ?? []).length, 1);
  assert.doesNotMatch(html, /title="/);
  assert.match(html, /<linearGradient/);
  assert.match(html, /viewBox="0 0 1000 208"/);
  assert.doesNotMatch(html, /Trend unavailable/);
});

test("full-width handoff and search graphs preserve initial zero boundary, internal gaps and final partial time", () => {
  const selected = overviewTrendWindow(new Date("2026-12-01T08:00:00Z"), new Date("2026-12-01T13:30:00Z"), "America/Los_Angeles");
  const data = buildOverviewSearchTrends("staging", selected, [
    { bucket: 2, kind: "searches", source: "WEB", status: "SUCCESS", count: 2 },
    { bucket: 4, kind: "searches", source: "WEB", status: "SUCCESS", count: 1 },
    { bucket: 1, kind: "handoffs", source: "HOTEL", status: null, count: 1 },
    { bucket: 5, kind: "handoffs", source: "CAR", status: null, count: 1 },
  ]);
  const search = renderToStaticMarkup(createElement(OverviewCumulativeTrend, {
    total: 3, segments: segments.map(item => ({ ...item, value: item.category === "WEB" ? 3 : 0 })),
    trends: data, series: data.platforms, label: "Accumulated search activity", fullWidth: true,
    comparison: { total: 3, segments: [{ category: "SUCCESS", label: "Successful", color: "#087A38", value: 3 },
      { category: "FAILED", label: "Failed", color: "#FF289B", value: 0 },
      { category: "PARTIAL", label: "Partial", color: "#F5E500", value: 0 }], series: data.performance },
  }));
  assert.match(search, /viewBox="0 0 1000 144"/);
  assert.match(search, /data-trend-start="2026-12-01T10:00:00.000Z"/);
  assert.match(search, /data-trend-end="2026-12-01T13:30:00.000Z"/);
  assert.equal((search.match(/data-testid="overview-trend-hover-area"/g) ?? []).length, 1);
  assert.doesNotMatch(search, /title="/);
  assert.match(search, /<td>2<\/td><td>0<\/td><td>0<\/td><td>0<\/td><td>2<\/td><td>0<\/td><td>0<\/td>/);
  const handoffs = renderToStaticMarkup(createElement(OverviewCumulativeTrend, {
    total: 2, segments: [{ category: "FLIGHT", label: "Flights", value: 0, color: "#60A5FA" },
      { category: "HOTEL", label: "Hotels", value: 1, color: "#C084FC" },
      { category: "CAR", label: "Cars", value: 1, color: "#22D3EE" }],
    trends: data, series: data.handoffs, label: "Accumulated handoffs by product", fullWidth: true,
  }));
  assert.match(handoffs, /viewBox="0 0 1000 96"/);
  for (const [html, height] of [[search, 144], [handoffs, 96]] as const) {
    const axes = html.match(/<path data-trend-axes="true"[^>]*>/);
    assert.ok(axes && axes.index !== undefined);
    assert.match(axes[0], new RegExp(`d="M 0 0 V ${height} H 1000"`));
    assert.match(axes[0], /fill="none" stroke="#94A3B8" stroke-width="1" vector-effect="non-scaling-stroke"/);
    assert.doesNotMatch(axes[0], /stroke-dasharray/);
    assert.match(html, new RegExp('<line[^>]*stroke="' + (height === 144 ? '#273749' : '#334155') + '" stroke-width="1" stroke-dasharray="4 4" vector-effect="non-scaling-stroke"'));
    const grid = html.indexOf('stroke-dasharray="4 4"');
    assert.ok(grid >= 0 && grid < axes.index && axes.index < html.indexOf("data-trend-category="));
  }
  assert.match(handoffs, /data-trend-start="2026-12-01T09:00:00.000Z"/);
  assert.match(handoffs, /data-trend-end="2026-12-01T13:30:00.000Z"/);
  assert.equal((handoffs.match(/data-testid="overview-trend-hover-area"/g) ?? []).length, 1);
  assert.doesNotMatch(handoffs, /title="/);
  assert.match(handoffs, /<td>0<\/td><td>1<\/td><td>0<\/td>/);
  assert.match(handoffs, /<td>0<\/td><td>1<\/td><td>1<\/td>/);
  assert.match(handoffs, /data-trend-category="HOTEL" data-trend-final="1"[^>]*d="M 0 96 C /);
  const lateCar = handoffs.match(/data-trend-category="CAR" data-trend-final="1"[^>]*d="([^"]+)"/)?.[1];
  assert.ok(lateCar);
  assert.match(lateCar, /^M 0 96 C /);
  const carCubics = lateCar.split(" C ");
  assert.equal(carCubics.length, 6);
  for (const cubic of carCubics.slice(1, -1)) {
    assert.ok(cubic.split(", ").every(point => point.endsWith(" 96")));
  }
  assert.doesNotMatch(handoffs, /data-trend-category="FLIGHT"|data-trend-marker="FLIGHT"/);
  assert.match(handoffs, /data-trend-marker="HOTEL CAR" data-trend-shared-endpoint="true"/);
});

test("coincident iOS and failed lines show both colors on their exact shared path", () => {
  const selected = overviewTrendWindow(new Date("2026-12-02T08:00:00Z"), new Date("2026-12-02T11:24:00Z"), "America/Los_Angeles");
  const data = buildOverviewSearchTrends("staging", selected, [
    { bucket: 1, kind: "searches", source: "ANDROID", status: "SUCCESS", count: 2 },
    { bucket: 1, kind: "searches", source: "ANDROID", status: "PARTIAL", count: 1 },
    { bucket: 2, kind: "searches", source: "ANDROID", status: "PARTIAL", count: 1 },
    { bucket: 3, kind: "searches", source: "ANDROID", status: "PARTIAL", count: 1 },
    { bucket: 3, kind: "searches", source: "WEB", status: "SUCCESS", count: 2 },
    { bucket: 3, kind: "searches", source: "IOS", status: "FAILED", count: 1 },
  ]);
  const html = renderToStaticMarkup(createElement(OverviewCumulativeTrend, {
    total: 8, segments: segments.map(item => ({ ...item, value: { WEB: 2, IOS: 1, ANDROID: 5, BOT: 0 }[item.category as "WEB" | "IOS" | "ANDROID" | "BOT"] })),
    trends: data, series: data.platforms, label: "Accumulated search activity", fullWidth: true,
    comparison: { total: 8, segments: [
      { category: "SUCCESS", label: "Successful", color: "#087A38", value: 4 },
      { category: "FAILED", label: "Failed", color: "#FF289B", value: 1 },
      { category: "PARTIAL", label: "Partial", color: "#F5E500", value: 3 },
    ], series: data.performance },
  }));
  const ios = html.match(/data-trend-category="IOS"[^>]* d="([^"]+)"[^>]*stroke="#6221A6"/)?.[1];
  const failed = html.match(/data-trend-category="FAILED"[^>]* d="([^"]+)"[^>]*stroke="#FF289B"/)?.[1];
  const overlap = html.match(/data-trend-overlap="IOS FAILED" data-trend-overlap-category="IOS" data-trend-overlap-from="3" data-trend-overlap-to="4" d="([^"]+)"[^>]*pathLength="100"[^>]*stroke="#6221A6"[^>]*stroke-dasharray="[^"]+"/)?.[1];
  assert.ok(ios && failed && overlap);
  assert.equal(ios, failed);
  assert.match(ios, /^M 0 144 C /);
  // Both late-starting series include their two zero-only intervals on the
  // common axis. The positive overlap still follows exactly the last cubic.
  const cubics = ios.split(" C ");
  assert.equal(cubics.length, 4);
  for (const cubic of cubics.slice(1, -1)) {
    assert.ok(cubic.split(", ").every(point => point.endsWith(" 144")));
  }
  assert.equal(overlap, "M " + cubics[cubics.length - 2].split(", ").at(-1) + " C " + cubics.at(-1));
  assert.match(html, /data-trend-overlap="WEB IOS FAILED" data-trend-overlap-category="WEB" data-trend-overlap-from="1" data-trend-overlap-to="3"/);
  assert.match(html, /data-trend-overlap="WEB IOS FAILED" data-trend-overlap-category="IOS" data-trend-overlap-from="1" data-trend-overlap-to="3"/);
  const activePaths = Array.from(html.matchAll(/data-trend-category="([^"]+)"[^>]* d="([^"]+)"/g));
  assert.equal(activePaths.length, 6);
  for (const [, category, path] of activePaths) assert.match(path, /^M 0 144 C /, category);
  assert.match(html, /data-trend-marker="IOS FAILED" data-trend-shared-endpoint="true"[^>]*conic-gradient\(#6221A6 0deg 180deg, #FF289B 180deg 360deg\)/);
  assert.doesNotMatch(html, /data-trend-outline=|stroke="#E2E8F0" stroke-width="5"/);
  assert.match(html, /data-testid="overview-trend-hover-area"/);
  assert.doesNotMatch(html, /title="/);
  assert.match(html, /data-trend-start="2026-12-02T09:00:00.000Z"/);
  assert.match(html, /data-trend-end="2026-12-02T11:24:00.000Z"/);
  assert.match(html, /<td>2<\/td><td>1<\/td><td>5<\/td><td>0<\/td><td>4<\/td><td>1<\/td><td>3<\/td>/);
  assert.doesNotMatch(html, /data-trend-category="BOT"|Trend unavailable/);
});

test("shared overlap treatment handles three categories, partial coincidence and rejoining", () => {
  const selected = overviewTrendWindow(new Date("2026-12-02T08:00:00Z"), new Date("2026-12-02T12:00:00Z"), "America/Los_Angeles");
  const data = buildOverviewSearchTrends("staging", selected, [
    ...["FLIGHT", "HOTEL", "CAR"].map(source => ({ bucket: 0, kind: "handoffs", source, status: null, count: 1 })),
    { bucket: 1, kind: "handoffs", source: "HOTEL", status: null, count: 1 },
    { bucket: 2, kind: "handoffs", source: "CAR", status: null, count: 1 },
  ]);
  const html = renderToStaticMarkup(createElement(OverviewCumulativeTrend, {
    total: 5, segments: [
      { category: "FLIGHT", label: "Flights", color: "#60A5FA", value: 1 },
      { category: "HOTEL", label: "Hotels", color: "#C084FC", value: 2 },
      { category: "CAR", label: "Cars", color: "#22D3EE", value: 2 },
    ], trends: data, series: data.handoffs, label: "Accumulated handoffs by product", fullWidth: true,
  }));
  const triple = Array.from(html.matchAll(/data-trend-overlap="HOTEL CAR FLIGHT" data-trend-overlap-category="([^"]+)" data-trend-overlap-from="0" data-trend-overlap-to="1"[^>]*stroke-dashoffset="([^"]+)"/g));
  assert.deepEqual(triple.map(match => match[1]), ["HOTEL", "CAR"]);
  assert.notEqual(triple[0][2], triple[1][2]);
  assert.match(html, /data-trend-overlap="CAR FLIGHT" data-trend-overlap-category="CAR" data-trend-overlap-from="1" data-trend-overlap-to="2"/);
  assert.match(html, /data-trend-overlap="HOTEL CAR" data-trend-overlap-category="HOTEL" data-trend-overlap-from="3" data-trend-overlap-to="4"/);
  assert.match(html, /data-trend-marker="HOTEL CAR" data-trend-shared-endpoint="true"/);
  assert.equal((html.match(/data-trend-marker=/g) ?? []).length, 2);
  assert.match(html, /<td>1<\/td><td>2<\/td><td>2<\/td>/);
  assert.match(html, /viewBox="0 0 1000 96"/);
});

test("line tooltip selects only the closest stroke or the truly coincident group", () => {
  const xs = [0, 400, 800, 1000];
  const lines = [
    { category: "ANDROID", label: "Android", color: "#A65A2A", values: [0, 3, 5, 5] },
    { category: "SUCCESS", label: "Successful", color: "#087A38", values: [0, 2, 5, 5] },
    { category: "IOS", label: "iOS", color: "#6221A6", values: [0, 0, 1, 1] },
    { category: "FAILED", label: "Failed", color: "#FF289B", values: [0, 0, 1, 1] },
    { category: "BOT", label: "Bots", color: "#111111", values: [0, 0, 0, 0] },
  ];
  const size = { width: 500, height: 100 };
  const select = (x: number, y: number) => selectOverviewTrendHover(xs, lines, 5, { x, y }, size);
  assert.deepEqual(select(200, 40), { index: 1, rows: [{ category: "ANDROID", label: "Android", color: "#A65A2A", value: 3 }] });
  assert.deepEqual(select(200, 60)?.rows.map(row => row.category), ["SUCCESS"]);
  assert.equal(select(200, 10), null);
  assert.deepEqual(select(100, 100)?.rows.map(row => [row.category, row.value]), [["IOS", 0], ["FAILED", 0]]);
  assert.deepEqual(select(450, 80)?.rows.map(row => [row.category, row.value]), [["IOS", 1], ["FAILED", 1]]);
  assert.deepEqual(select(500, 0), { index: 3, rows: [
    { category: "ANDROID", label: "Android", color: "#A65A2A", value: 5 },
    { category: "SUCCESS", label: "Successful", color: "#087A38", value: 5 },
  ] });
  // The displayed count is from the nearest real boundary, not interpolation.
  const middle = select(300, 20);
  assert.equal(middle?.index, 1);
  assert.deepEqual(middle?.rows.map(row => row.value), [3]);
  assert.equal(selectOverviewTrendHover(xs, [lines[4]], 1, { x: 200, y: 100 }, size), null);
  assert.equal(select(-1, 100), null);
});

test("tooltip hit detection does not merge merely close strokes or invent equal counts", () => {
  const lines = [
    { category: "WEB", label: "Website", color: "#0047FF", values: [0, 49, 49] },
    { category: "IOS", label: "iOS", color: "#6221A6", values: [0, 50, 50] },
  ];
  const select = (y: number) => selectOverviewTrendHover([0, 800, 1000], lines, 100, { x: 475, y }, { width: 500, height: 100 });
  assert.deepEqual(select(51)?.rows.map(row => row.category), ["WEB"]);
  assert.deepEqual(select(50)?.rows.map(row => row.category), ["IOS"]);
  // At a crossing, both lines may be relevant, but their counts come from
  // the same actual nearest boundary and are not forced to be equal.
  const crossing = selectOverviewTrendHover([0, 500, 1000], [
    { ...lines[0], values: [0, 2, 4] },
    { ...lines[1], values: [0, 3, 3] },
  ], 4, { x: 375, y: 25 }, { width: 500, height: 100 });
  assert.equal(crossing?.index, 1);
  assert.deepEqual(crossing?.rows.map(row => [row.category, row.value]), [["WEB", 2], ["IOS", 3]]);
});

test("compact tooltip flips and clamps within viewport edges", () => {
  assert.deepEqual(overviewTrendTooltipPosition({ x: 30, y: 40 }, { width: 160, height: 80 }, { width: 500, height: 300 }), { left: 42, top: 52 });
  assert.deepEqual(overviewTrendTooltipPosition({ x: 480, y: 280 }, { width: 160, height: 80 }, { width: 500, height: 300 }), { left: 308, top: 188 });
  assert.deepEqual(overviewTrendTooltipPosition({ x: 60, y: 50 }, { width: 184, height: 84 }, { width: 200, height: 100 }), { left: 8, top: 8 });
});

test("nearly vertical short partial bucket remains hittable between former fixed x samples", () => {
  const line = { category: "WEB", label: "Website", color: "#0047FF", values: [0, 0, 100] };
  const xs = [0, 998, 1000], size = { width: 500, height: 144 };
  // At t=0.5 the curve is (499.5,72), less than 1px from the
  // pointer. The previous x-only samples hit the horizontal zero line
  // or the endpoints instead and incorrectly returned null.
  const hit = selectOverviewTrendHover(xs, [line], 100, { x: 498.6, y: 72 }, size);
  assert.deepEqual(hit?.rows.map(row => row.category), ["WEB"]);
  assert.ok(hit?.rows.every(row => Number.isInteger(row.value)));
  for (const y of [8, 23, 47, 92, 121, 137]) {
    const selected = selectOverviewTrendHover(xs, [line], 100, { x: 498.5, y }, size);
    assert.ok(selected, "steep segment should be hittable at y=" + y);
    assert.ok([0, 100].includes(selected.rows[0].value));
  }
  assert.equal(selectOverviewTrendHover(xs, [line], 100, { x: 470, y: 72 }, size), null);
});

test("oversized tooltip is constrained before placement, even in a short viewport", () => {
  assert.deepEqual(overviewTrendTooltipBounds({ width: 200, height: 100 }), { width: 184, height: 84 });
  const viewport = { width: 200, height: 100 };
  const box = { width: 400, height: 280 };
  const position = overviewTrendTooltipPosition({ x: 190, y: 90 }, box, viewport);
  const available = overviewTrendTooltipBounds(viewport);
  assert.deepEqual(position, { left: 8, top: 8 });
  assert.equal(position.left + available.width, 192);
  assert.equal(position.top + available.height, 92);
});
