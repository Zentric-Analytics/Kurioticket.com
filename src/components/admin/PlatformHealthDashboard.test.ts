import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createJiti } from "jiti";
import { parsePlatformHealthView, failureRate, searchInvestigationHref } from "@/lib/platformHealthPresentation";
import { platformFixture } from "../../../qa/stage06/fixtures";
import { overviewTrendWindow, buildOverviewSearchTrends } from "@/lib/overviewSearchTrends";
const jiti = createJiti(import.meta.url, { jsx: { runtime: "automatic" }, fsCache: false });
const { PlatformHealthDashboard } = jiti("./PlatformHealthDashboard") as typeof import("./PlatformHealthDashboard");
const { OperationalStatus } = jiti("./OperationalStatus") as typeof import("./OperationalStatus");
const { AppRouterContext } = jiti("next/dist/shared/lib/app-router-context.shared-runtime") as typeof import("next/dist/shared/lib/app-router-context.shared-runtime");
const filtersSource = readFileSync("src/components/admin/PlatformHealthFilters.tsx", "utf8");
const router = { push() { }, replace() { }, refresh() { }, back() { }, forward() { }, prefetch() { } };
function render(unavailable = false, application: "ALL" | "IOS" = "ALL") { return renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: router as never }, createElement(PlatformHealthDashboard, { data: platformFixture(unavailable), hours: 24, period: "today", application }))); }

function relativeLuminance(hex: string) {
    const [red, green, blue] = [1, 3, 5].map(offset => {
        const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

test("health renders separate measures, labels shared scope and retains explicit native UNKNOWN", () => {
    const html = render();
    for (const value of ["Search operations", "Provider calls", "Referral handoffs", "48", "Shared services", "does not filter", "Own last 24 hours", "No reliable installed-app crash evidence", "No Preview release evidence", "Not measured", "Running", "Completed with failure", "Scheduled-job observations table"])
        assert.ok(html.includes(value), value);
    assert.doesNotMatch(html, />0 ms<|crash-free installed applications<\/h|Booking revenue|Active devices/);
    assert.match(html, /name="application"/);
    assert.match(html, /name="window"/);
    assert.match(html, /action="\/admin\/platform-health"/);
    assert.match(html, /Window:/);
    assert.doesNotMatch(html, /Last observed/);
    assert.match(html, /Refresh observations/);
    assert.match(html, /Apply view/);
    assert.match(html, /Shared controls &amp; content/);
    assert.match(html, /href="\/admin\/platforms\/devices"/);
    assert.match(html, /View Platform Metrics/);
    assert.match(html, /No reliable installed-app crash evidence is configured/);
    assert.equal((html.match(/href="\/admin\/platforms\/devices"/g) ?? []).length, 1,
      "Existing native-app health signal owns the single Platform Metrics link");

    assert.match(html, /No installed-client content-consumption acknowledgment is collected/);
    for (const href of ["/admin/settings", "/admin/content", "/admin/logs", "/admin/notifications", "/admin/providers", "/admin/email-delivery"])
        assert.ok(html.includes(href));
    assert.match(html, /href="\/admin\/providers"[^>]*>Open Provider Health/);
    assert.match(html, /overflow-x-auto/);
    assert.match(html, /scope="col"/);
    assert.match(html, /tabIndex="0"/i);
});
test("application selection uses only the activity partition; unavailable cannot become healthy zero", () => {
    const ios = render(false, "IOS");
    assert.match(ios, /iOS activity/);
    assert.match(ios, />12</);
    assert.doesNotMatch(ios, />48</);
    const missing = render(true);
    assert.match(missing, /Monitoring unavailable/);
    assert.match(missing, /Job observations are unavailable/);
    assert.doesNotMatch(missing, />0</);
});
test("strict view parsing, rates and investigation scope preserve truthful windows", () => {
    for (const q of ["hours=24&hours=168", "application=IOS&application=WEB", "hours=25", "hours=1e2", "environment=production", "application=native"])
        assert.equal(parsePlatformHealthView(new URLSearchParams(q)), null);
    assert.deepEqual(parsePlatformHealthView(new URLSearchParams()), { hours: 24, period: "today", application: "ALL" });
    assert.deepEqual(parsePlatformHealthView(new URLSearchParams("hours=24")), {hours:24, period:"rolling", application:"ALL"});
    assert.equal(failureRate({ total: 10, disabled: 2, failed: 2 }), "25.0%");
    assert.equal(failureRate({ total: 0, disabled: 0, failed: 0 }), "Not measured");
    const window = platformFixture().window;
    const url = new URL(searchInvestigationHref(window, "UNKNOWN"), "https://example.invalid");
    assert.equal(url.searchParams.get("applicationSource"), "UNKNOWN");
    assert.equal(url.searchParams.get("from"), window.from);
    assert.equal(url.searchParams.get("range"), "custom");
});
for (const state of ["HEALTHY", "DEGRADED", "FAILING", "DISABLED", "UNKNOWN", "MONITORING_UNAVAILABLE"])
    test(`status ${state} has text independent of color`, () => { assert.equal(renderToStaticMarkup(createElement(OperationalStatus, { state })).replace(/<[^>]+>/g, "").trim(), ({HEALTHY:"Healthy",DEGRADED:"Degraded",FAILING:"Failing",DISABLED:"Disabled",UNKNOWN:"Unknown",MONITORING_UNAVAILABLE:"Monitoring unavailable"} as Record<string,string>)[state]); });
test("empty activity remains UNKNOWN with no invented latency; Overview keeps unverified searches separate from verified Bots", () => {
    const { PlatformActivitySummary } = jiti("./PlatformActivitySummary") as typeof import("./PlatformActivitySummary");
    const empty = renderToStaticMarkup(createElement(PlatformActivitySummary, { label: "Search operations", value: { total: 0, successful: 0, partial: 0, failed: 0, disabled: 0, averageLatencyMs: null, state: "UNKNOWN" }, href: "/admin/searches/activity", linkLabel: "Investigate" }));
    assert.match(empty, /Unknown/);
    assert.match(empty, />0</);
    assert.match(empty, /Not measured/);
    assert.doesNotMatch(empty, />Healthy<|>0 ms</);
    const { PlatformOverviewSummary } = jiti("./PlatformOverviewSummary") as typeof import("./PlatformOverviewSummary");
    const fixture = platformFixture();
    const data = { environment: fixture.environment, window: fixture.window, searches: fixture.activity.data!.searches };
    const performance = { total: 55, success: 31, failed: 9, partial: 15 };
    const handoffs = { total: 9, flights: 4, hotels: 3, cars: 2 };
    const trendWindow = overviewTrendWindow(new Date(data.window.from), new Date(data.window.to), "UTC");
    const trendRows = Object.entries(data.searches.applications).map(([source, metric]) => ({ bucket: 0, kind: "searches", source, status: "SUCCESS", count: metric.total }));
    // This fixture exercises the independent canonical partitions in markup.
    const trends = buildOverviewSearchTrends(data.environment, trendWindow, [
      ...trendRows,
      { bucket: 0, kind: "handoffs", source: "FLIGHT", status: null, count: 4 },
      { bucket: 0, kind: "handoffs", source: "HOTEL", status: null, count: 3 },
      { bucket: 0, kind: "handoffs", source: "CAR", status: null, count: 2 },
    ]);
    const cumulativeFixture = (value: number) => trends.times.map((_, i) => i === 0 ? 0 : value);
    trends.performance = { SUCCESS: cumulativeFixture(31), FAILED: cumulativeFixture(9), PARTIAL: cumulativeFixture(15) };
    const overview = renderToStaticMarkup(createElement(PlatformOverviewSummary, { data, performance, handoffs, trends }));
    assert.match(overview, /^<section aria-labelledby="platform-overview-title" class="h-full min-w-0 rounded-xl border border-\[#334155\] bg-\[#0C1B2B\] p-2 sm:p-3">/);
    for (const label of ["All Platforms", "Website", "iOS", "Android", "Bots", "unverified platform searches"])
        assert.ok(overview.includes(label));
    assert.match(overview, />55</);
    assert.equal((overview.match(/data-trend-final="12"/g) || []).length, 4);
    assert.match(overview, />7</);
    assert.doesNotMatch(overview, /verified search crawler attempts blocked before provider execution/);
    assert.match(overview, /<h2 id="platform-overview-title"[^>]*text-white">Search Activity<\/h2>/);
    for (const label of ["By Platform", "By Performance"]) {
        assert.match(overview, new RegExp(`data-legend-group="${label}"[^>]*><span[^>]*text-white">${label}:</span><dl aria-label="${label}" class="[^"]*\\bflex-col\\b`));
    }
    assert.match(overview, /data-legend-group="Provider Handoffs by product"[^>]*><dl aria-label="Provider Handoffs by product" class="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0\.5"/);
    assert.match(overview, /<h3[^>]*text-white">Provider Handoffs<\/h3>/);
    assert.match(overview, /grid min-w-0 grid-cols-1 gap-y-2/);
    assert.doesNotMatch(overview, /lg:grid-cols-\[minmax\(0,8fr\)_minmax\(0,17fr\)\]/);
    const gutters = Array.from(overview.matchAll(/data-testid="overview-trend-axis-gutter"[^>]*style="width:(\d+)ch;height:\d+px"/g), ([, width]) => width);
    assert.deepEqual(gutters, ["2", "2"]);
    for (const heading of ["Search activity trend", "Handoff trend"]) {
      assert.match(overview, new RegExp("<figcaption[^>]*>" + heading + "</figcaption>"));
    }
    assert.doesNotMatch(overview, /<figcaption[^>]*>Accumulated/);
    assert.equal((overview.match(/data-testid="overview-cumulative-trend"/g) ?? []).length, 2);
    assert.equal((overview.match(/data-trend-category=/g) ?? []).length, 11);
    assert.equal((overview.match(/data-trend-marker=/g) ?? []).length, 8);
    // The fixture's four coincident categories each have 12 searches;
    // Bots has 7 and must remain separate from Unverified.
    assert.match(overview, /data-trend-marker="WEB IOS ANDROID UNKNOWN" data-trend-shared-endpoint="true"/);
    assert.equal((overview.match(/data-trend-overlap="WEB IOS ANDROID UNKNOWN"/g) ?? []).length, 3);
    assert.match(overview, /data-trend-category="BOT" data-trend-final="7"/);
    assert.match(overview, /data-trend-marker="BOT"[^>]*background-color:#25D9ED;border-color:#64748B/);
    assert.doesNotMatch(overview, /data-trend-outline=|box-shadow:0 0 0 1px #E2E8F0|stroke="#E2E8F0" stroke-width="5"/);
    assert.match(overview, /data-trend-category="UNKNOWN" data-trend-final="12"/);
    assert.doesNotMatch(overview, /data-trend-overlap="[^"]*\bBOT\b/);
    for (const density of ["compact", "small", "medium", "wide"]) {
      assert.equal((overview.match(new RegExp('data-trend-axis-density="' + density + '"', "g")) ?? []).length, 2);
    }
    assert.doesNotMatch(overview, /data-trend-label=|viewBox="0 0 12 80"/);
    const accessibleTables = Array.from(overview.matchAll(/<div class="sr-only" data-testid="overview-trend-accessible-data">(<table>[\s\S]*?<\/table>)<\/div>/g));
    assert.equal(accessibleTables.length, 2);
    for (const [, table] of accessibleTables) assert.match(table, /<caption>[^<]+ — accumulated counts at bucket boundaries<\/caption>/);
    assert.doesNotMatch(overview.replace(/<div class="sr-only" data-testid="overview-trend-accessible-data">[\s\S]*?<\/div>/g, ""), /accumulated counts at bucket boundaries/);
    assert.match(overview, /aria-label="Accumulated search activity: By Platform: [^"]+; By Performance: Successful 31, Failed 9, Partial 15; total searches 55"/);
    assert.match(overview, /viewBox="0 0 1000 144"/);
    assert.match(overview, /viewBox="0 0 1000 96"/);
    assert.match(overview, /aria-label="Accumulated handoffs by product: Flights 4, Hotels 3, Cars 2; total 9"/);
    assert.doesNotMatch(overview, /Trend unavailable/);
    assert.doesNotMatch(overview, /data-testid="overview-donut-ring"/);
    assert.equal((overview.match(/<hr\b/g) ?? []).length, 1);
    assert.equal((overview.match(/(?:border-[ltrb]|divide-[xy])(?:-|\s|")/g) ?? []).length, 1);
    assert.match(overview, /<hr class="-mx-2 border-0 border-t border-\[#334155\] sm:-mx-3"\/>/);
    assert.equal((overview.match(/data-testid="overview-(?:search|handoff)-footer"/g) ?? []).length, 2);
    assert.ok(overview.indexOf('aria-label="Accumulated search activity:') < overview.indexOf('data-testid="overview-search-footer"'));
    assert.ok(overview.indexOf('data-testid="overview-search-footer"') < overview.indexOf('aria-label="By Platform"'));
    assert.ok(overview.indexOf('aria-label="By Platform"') < overview.indexOf('aria-label="By Performance"'));
    assert.ok(overview.indexOf('aria-label="By Performance"') < overview.indexOf('aria-label="View Search Activity details"'));
    assert.ok(overview.indexOf("<hr ") < overview.indexOf(">Provider Handoffs</h3>"));
    assert.match(overview, /aria-label="View search activity trend"/);
    assert.match(overview, /aria-label="View handoff trend"/);
    assert.match(overview, /Total searches: <strong class="text-base font-semibold leading-none tabular-nums text-\[#E2E8F0\]">55<\/strong>/);
    assert.match(overview, /Recorded: <strong[^>]*text-\[#E2E8F0\]">9<\/strong>/);
    assert.equal((overview.match(/View details/g) || []).length, 2);
    assert.match(overview, /aria-label="View Provider Handoffs details"/);
    assert.ok(overview.indexOf(">Provider Handoffs</h3>") < overview.indexOf('aria-label="View Provider Handoffs details"'));
    assert.ok(overview.indexOf('aria-label="View handoff trend"') < overview.indexOf('data-testid="overview-handoff-footer"'));
    assert.ok(overview.indexOf('data-testid="overview-handoff-footer"') < overview.indexOf('aria-label="View Provider Handoffs details"'));
    assert.ok(overview.indexOf('aria-label="View search activity trend"') < overview.indexOf('aria-label="View Search Activity details"'));
    assert.ok(overview.indexOf('aria-label="Accumulated search activity:') < overview.indexOf('aria-label="View Search Activity details"'));
    assert.ok(overview.indexOf('aria-label="View Search Activity details"') < overview.indexOf("<hr "));
    assert.ok(overview.indexOf('aria-label="Accumulated handoffs by product:') < overview.indexOf('aria-label="View Provider Handoffs details"'));
    assert.equal((overview.match(/lucide-chevron-right/g) ?? []).length, 2);
    assert.doesNotMatch(overview, /lucide-arrow-up-right/);
    assert.match(overview, /View details/);
    assert.doesNotMatch(overview, /View Search Activity →/);
    assert.doesNotMatch(overview, /Separate from website presence/);
    assert.match(overview, /aria-label="Platform search activity by application"/);
    assert.match(overview, /role="region"/);
    assert.doesNotMatch(overview, /tabindex="0"/);
    assert.doesNotMatch(overview, /overflow-x-auto/);
    assert.doesNotMatch(overview, /data-testid="overview-donut-ring"|data-donut-segment=/);
    assert.equal((overview.match(/data-legend-metric=/g) || []).length, 11);
    const searchMetrics = [
        ["WEB", "Website", 12, "#448BFF"], ["IOS", "iOS", 12, "#BE76FF"], ["ANDROID", "Android", 12, "#FF8A24"],
        ["BOT", "Bots", 7, "#25D9ED"], ["UNKNOWN", "Unverified", 12, "#A4AFBC"],
        ["SUCCESS", "Successful", 31, "#34D06B"], ["FAILED", "Failed", 9, "#FF4599"], ["PARTIAL", "Partial", 15, "#F5DB24"],
    ] as const;
    const handoffMetrics = [
        ["FLIGHT", "Flights", 4, "#60A5FA"], ["HOTEL", "Hotels", 3, "#C084FC"], ["CAR", "Cars", 2, "#22D3EE"],
    ] as const;
    const plots = Array.from(overview.matchAll(/<svg viewBox="0 0 1000 (?:144|96)"[^>]*>([\s\S]*?)<\/svg>/g), match => match[1]);
    const markers = Array.from(overview.matchAll(/data-trend-marker="([^"]+)"[^>]*style="([^"]+)"/g));
    assert.equal(plots.length, 2);
    const background = relativeLuminance("#0C1B2B");
    const contrastOnNavy = (color: string) => (relativeLuminance(color) + 0.05) / (background + 0.05);
    for (const color of ["#FFFFFF", "#E2E8F0", "#CBD5E1", "#93C5FD"]) assert.ok(contrastOnNavy(color) >= 4.5, color);
    for (const [category, label, count, color] of [...searchMetrics, ...handoffMetrics]) {
        const plot = plots[handoffMetrics.some(([product]) => product === category) ? 1 : 0];
        assert.match(plot, new RegExp(`data-trend-category="${category}" data-trend-final="${count}"[^>]*stroke="${color}"`));
        const stops = Array.from(plot.matchAll(new RegExp(`stop-color="${color}" stop-opacity="([^"]+)"`, "g")), match => match[1]);
        assert.deepEqual(stops, ["0.08", "0.008"], category);
        assert.ok(markers.find(([, keys]) => keys.split(" ").includes(category))?.[2].includes(color), category);
        const metric = overview.match(new RegExp(`data-legend-metric="${label}"[^>]*>([\\s\\S]*?)</div>`))?.[1];
        assert.ok(metric, label);
        assert.match(metric, /<dt[^>]*text-\[#E2E8F0\]/);
        assert.match(metric, new RegExp(`style="background-color:${color}"`));
        if (contrastOnNavy(color) < 3) assert.match(metric, /border border-\[#64748B\]/);
        assert.match(metric, new RegExp(`>${label}</(?:span|a></span)></dt><dd[^>]*text-\\[#E2E8F0\\]"[^>]*><span aria-hidden="true">= </span>${count}</dd>$`));
    }
    assert.doesNotMatch(overview, /min-h-\[72px\]|bg-slate-50 p-3/);
    const links = Array.from(overview.matchAll(/href="([^"]+)"/g), ([, href]) =>
        new URL(href.replaceAll("&amp;", "&"), "https://example.invalid"));
    assert.equal(links.length, 9);
    const handoffLinks = links.splice(-2);
    for (const handoffLink of handoffLinks) {
        assert.equal(handoffLink.pathname, "/admin/redirects");
        assert.deepEqual(Object.fromEntries(handoffLink.searchParams), { from: fixture.window.from, to: fixture.window.to });
    }
    assert.equal(handoffLinks[0].href, handoffLinks[1].href);
    for (const url of links) {
        assert.equal(url.pathname, "/admin/searches/activity");
        assert.equal(url.searchParams.get("range"), "custom");
        assert.equal(url.searchParams.get("from"), "2026-11-15T00:00:00.000Z");
        assert.equal(url.searchParams.get("to"), "2026-11-16T00:00:00.000Z");
    }
    assert.deepEqual(links.map(url => url.searchParams.get("applicationSource")), [null, "WEB", "IOS", "ANDROID", "BOT", null, "UNKNOWN"]);
    assert.ok(links.every(url => !url.searchParams.has("tab")));
    assert.equal((overview.match(/<a\b[^>]*>[\s\S]*?<\/a>/g) || []).length, 9);
    assert.doesNotMatch(overview, /<a\b[^>]*>(?:(?!<\/a>)[\s\S])*?<a\b/);

    const verifiedOnly = renderToStaticMarkup(createElement(PlatformOverviewSummary, {
        data: { ...data, searches: {
            combined: { ...data.searches.combined, total: 43 },
            applications: { ...data.searches.applications, UNKNOWN: { ...data.searches.applications.UNKNOWN, total: 0 } },
        } },
        performance: { ...performance, total: 43, success: 19 }, handoffs,
        trends: { ...trends, platforms: { ...trends.platforms, UNKNOWN: cumulativeFixture(0) }, performance: { ...trends.performance, SUCCESS: cumulativeFixture(19) } },
    }));
    assert.match(verifiedOnly, /data-trend-category="BOT" data-trend-final="7"/);
    // Zero Unverified searches stay visible in the chart, but trigger no investigation notice.
    assert.match(verifiedOnly, /data-legend-metric="Unverified"/);
    assert.match(verifiedOnly, /data-trend-zero-category="UNKNOWN" data-trend-final="0"/);
    assert.doesNotMatch(verifiedOnly, /unverified platform searches/);

    const missing = renderToStaticMarkup(createElement(PlatformOverviewSummary, { data: { ...data, searches: null }, performance: null, handoffs: null }));
    assert.match(missing, /^<section[^>]*bg-\[#0C1B2B\]/);
    assert.match(missing, /role="status" class="text-xs text-\[#CBD5E1\]">Combined trend unavailable/);
    assert.match(missing, /role="status" class="text-xs text-\[#CBD5E1\]">Platform activity monitoring is unavailable/);
    assert.match(missing, /role="status" class="text-xs text-\[#CBD5E1\]">Search performance is unavailable/);
    assert.match(missing, /role="status" class="text-xs text-\[#CBD5E1\]">Provider handoffs are unavailable/);
    assert.doesNotMatch(missing, />0<|data-testid="overview-donut-ring"|data-testid="overview-cumulative-trend"/);
    const missingPlatform = renderToStaticMarkup(createElement(PlatformOverviewSummary, { data: { ...data, searches: null }, performance, handoffs }));
    assert.match(missingPlatform, /Platform activity monitoring is unavailable/);
    assert.match(missingPlatform, /data-legend-metric="Successful"/);
    assert.match(missingPlatform, /Combined trend unavailable/);
    assert.doesNotMatch(missingPlatform, /data-legend-metric="Website"|data-trend-category="WEB"/);
    const missingPerformance = renderToStaticMarkup(createElement(PlatformOverviewSummary, { data, performance: null, handoffs }));
    assert.match(missingPerformance, /Search performance is unavailable/);
    assert.match(missingPerformance, /data-legend-metric="Website"/);
    assert.match(missingPerformance, /Combined trend unavailable/);
    assert.doesNotMatch(missingPerformance, /data-legend-metric="Successful"|data-trend-category="SUCCESS"/);
    const missingHandoffs = renderToStaticMarkup(createElement(PlatformOverviewSummary, { data, performance, handoffs: null }));
    assert.match(missingHandoffs, /Provider handoffs are unavailable/);
    assert.match(missingHandoffs, /aria-label="View Provider Handoffs details"/);
    assert.doesNotMatch(missingHandoffs, /data-legend-metric="Flights"|data-trend-category="FLIGHT"/);
    const zeroHandoffs = renderToStaticMarkup(createElement(PlatformOverviewSummary, { data, performance, handoffs: { total: 0, flights: 0, hotels: 0, cars: 0 }, trends: { ...trends, handoffs: { FLIGHT: cumulativeFixture(0), HOTEL: cumulativeFixture(0), CAR: cumulativeFixture(0) } } }));
    assert.match(zeroHandoffs, /aria-label="View handoff trend"/);
    assert.match(zeroHandoffs, /^<section[^>]*bg-\[#0C1B2B\]/);
    assert.match(zeroHandoffs, /Recorded: <strong[^>]*>0<\/strong>/);
    assert.match(zeroHandoffs, /aria-label="View Provider Handoffs details"/);
    assert.match(zeroHandoffs, /data-legend-metric="Flights"/);
    assert.doesNotMatch(zeroHandoffs, /data-trend-category="(?:FLIGHT|HOTEL|CAR)"|data-trend-marker="(?:FLIGHT|HOTEL|CAR)"/);
    assert.match(zeroHandoffs, /aria-label="Accumulated handoffs by product: Flights 0, Hotels 0, Cars 0; total 0"/);
    assert.match(zeroHandoffs, /No recorded activity/);
    assert.match(zeroHandoffs, /<td>0<\/td><td>0<\/td><td>0<\/td>/);
    assert.match(zeroHandoffs, /<figcaption[^>]*>Handoff trend<\/figcaption>/);
    const disagree = renderToStaticMarkup(createElement(PlatformOverviewSummary, { data, performance: { ...performance, total: 56, success: 32 }, handoffs, trends }));
    assert.match(disagree, /Platform total: <strong[^>]*>55<\/strong>/);
    assert.match(disagree, /Performance total: <strong[^>]*>56<\/strong>/);
    assert.doesNotMatch(disagree, /Total searches: <strong/);
    assert.match(disagree, /Trend unavailable/);
    assert.doesNotMatch(disagree, /data-trend-category="WEB"/);
    const mismatched = renderToStaticMarkup(createElement(PlatformOverviewSummary, { data, performance, handoffs, trends: { ...trends, environment: data.environment === "staging" ? "production" : "staging" } }));
    assert.doesNotMatch(mismatched, /data-testid="overview-cumulative-trend"/);
    assert.equal((mismatched.match(/Trend unavailable\./g) ?? []).length, 2);
});

test("Platform Health filter dropdowns use polished accessible Admin selectors with native SSR fallback", () => {
    const directorySource = readFileSync("src/components/admin/AdminDirectorySelect.tsx", "utf8");
    assert.match(filtersSource, /<AdminDirectorySelect/);
    assert.match(filtersSource, /compact attached/);
    assert.match(directorySource, /role="combobox"/);
    assert.match(directorySource, /role="listbox"/);
    assert.match(directorySource, /<select/);
    assert.match(filtersSource, /action="\/admin\/platform-health"/);
    assert.match(filtersSource, /method="get"/);
    for (const value of ["24", "168", "720", "ALL", "WEB", "IOS", "ANDROID", "BOT", "UNKNOWN"]) {
      assert.ok((filtersSource + readFileSync("src/lib/platformHealthPresentation.ts", "utf8")).includes('"' + value + '"'));
    }
    assert.match(filtersSource, /sm:grid-cols-2/);
    assert.match(filtersSource, /lg:grid-cols-/);
    assert.match(filtersSource, /Apply view/);
    const html = render();
    for (const option of ["All Platforms", "Website", "iOS", "Android", "Bots", "Unverified", "Today", "Last 7 days", "Last 30 days"]) {
      assert.ok(html.includes(option), option);
    }
});
