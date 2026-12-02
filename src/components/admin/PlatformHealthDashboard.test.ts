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
    for (const label of ["All Platforms", "Website", "iOS", "Android", "Bots", "unverified platform searches"])
        assert.ok(overview.includes(label));
    assert.match(overview, />55</);
    assert.equal((overview.match(/data-trend-final="12"/g) || []).length, 4);
    assert.match(overview, />7</);
    assert.doesNotMatch(overview, /verified search crawler attempts blocked before provider execution/);
    assert.match(overview, />Search Activity</);
    assert.match(overview, />By Platform</);
    assert.match(overview, />By Performance</);
    assert.match(overview, />Provider Handoffs</);
    assert.match(overview, /grid min-w-0 grid-cols-1 gap-y-2/);
    assert.equal((overview.match(/class="grid min-w-0 items-center gap-x-4 gap-y-2 lg:grid-cols-\[minmax\(0,8fr\)_minmax\(0,17fr\)\]"/g) ?? []).length, 2);
    const gutters = Array.from(overview.matchAll(/data-testid="overview-trend-axis-gutter"[^>]*style="width:(\d+)ch;height:\d+px"/g), ([, width]) => width);
    assert.deepEqual(gutters, ["2", "2"]);
    for (const heading of ["Search activity trend", "Handoff trend"]) {
      assert.match(overview, new RegExp("<figcaption[^>]*>" + heading + "</figcaption>"));
    }
    assert.doesNotMatch(overview, /<figcaption[^>]*>Accumulated/);
    assert.equal((overview.match(/data-testid="overview-cumulative-trend"/g) ?? []).length, 2);
    assert.equal((overview.match(/data-trend-category=/g) ?? []).length, 11);
    assert.equal((overview.match(/data-trend-marker=/g) ?? []).length, 11);
    for (const density of ["compact", "small", "medium", "wide"]) {
      assert.equal((overview.match(new RegExp('data-trend-axis-density="' + density + '"', "g")) ?? []).length, 2);
    }
    assert.doesNotMatch(overview, /data-trend-label=|viewBox="0 0 12 80"/);
    const accessibleTables = Array.from(overview.matchAll(/<div class="sr-only" data-testid="overview-trend-accessible-data">(<table>[\s\S]*?<\/table>)<\/div>/g));
    assert.equal(accessibleTables.length, 2);
    for (const [, table] of accessibleTables) assert.match(table, /<caption>[^<]+ — accumulated counts at bucket boundaries<\/caption>/);
    assert.doesNotMatch(overview.replace(/<div class="sr-only" data-testid="overview-trend-accessible-data">[\s\S]*?<\/div>/g, ""), /accumulated counts at bucket boundaries/);
    for (const category of ["WEB", "IOS", "ANDROID", "BOT", "UNKNOWN", "SUCCESS", "FAILED", "PARTIAL", "FLIGHT", "HOTEL", "CAR"]) {
      assert.ok(overview.includes('data-trend-category="' + category + '"'), category);
    }
    assert.match(overview, /aria-label="Accumulated search activity: By Platform: [^"]+; By Performance: Successful 31, Failed 9, Partial 15; total searches 55"/);
    assert.match(overview, /viewBox="0 0 1000 208"/);
    assert.match(overview, /data-trend-category="SUCCESS"[^>]*stroke="#0891B2"/);
    assert.match(overview, /aria-label="Accumulated handoffs by product: Flights 4, Hotels 3, Cars 2; total 9"/);
    assert.doesNotMatch(overview, /Trend unavailable/);
    assert.equal((overview.match(/class="flex min-w-0 flex-col items-start gap-1"/g) ?? []).length, 3);
    assert.equal((overview.match(/class="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0\.5"/g) ?? []).length, 3);
    const footerPattern = /<div data-testid="overview-details-footer" class="-mx-1\.5 mt-1 flex justify-end border-t border-\[#CBD5E1\] px-1\.5 pt-1 sm:-mx-2 sm:px-2">/g;
    const footers = Array.from(overview.matchAll(footerPattern));
    assert.equal(footers.length, 2);
    const searchFooter = footers[0].index!;
    const handoffFooter = footers[1].index!;
    assert.doesNotMatch(overview, /<hr\b/);
    assert.equal((overview.match(/(?:border-[ltrb]|divide-[xy])(?:-|\s|")/g) ?? []).length, 2);
    assert.ok(overview.indexOf(">By Platform</h3>") < overview.indexOf(">By Performance</h3>"));
    assert.ok(overview.indexOf(">By Performance</h3>") < searchFooter);
    assert.ok(searchFooter < overview.indexOf(">Provider Handoffs</h3>"));
    assert.ok(overview.indexOf(">Provider Handoffs</h3>") < handoffFooter);
    assert.match(overview, /aria-label="View search records by platform: 55 total"/);
    assert.match(overview, /aria-label="View search records by performance: 55 total"/);
    assert.match(overview, /aria-label="View provider handoffs: 9 recorded"/);
    assert.equal((overview.match(/View details/g) || []).length, 2);
    assert.match(overview, /aria-label="View Provider Handoffs details"/);
    assert.ok(overview.indexOf(">Provider Handoffs</h3>") < overview.indexOf('aria-label="View Provider Handoffs details"'));
    assert.ok(overview.indexOf('aria-label="View provider handoffs: 9 recorded"') < overview.indexOf('aria-label="View Provider Handoffs details"'));
    assert.ok(overview.indexOf('aria-label="View search records by performance: 55 total"') < overview.indexOf('aria-label="View Search Activity details"'));
    assert.ok(searchFooter < overview.indexOf('aria-label="View Search Activity details"'));
    assert.ok(overview.indexOf('aria-label="View Search Activity details"') < overview.indexOf(">Provider Handoffs</h3>"));
    assert.ok(handoffFooter < overview.indexOf('aria-label="View Provider Handoffs details"'));
    assert.ok(overview.indexOf('aria-label="Accumulated search activity:') < searchFooter);
    assert.ok(overview.indexOf('aria-label="Accumulated handoffs by product:') < handoffFooter);
    assert.equal((overview.match(/lucide-chevron-right/g) ?? []).length, 2);
    assert.doesNotMatch(overview, /lucide-arrow-up-right/);
    assert.match(overview, /View details/);
    assert.doesNotMatch(overview, /View Search Activity →/);
    assert.doesNotMatch(overview, /Separate from website presence/);
    assert.match(overview, /aria-label="Platform search activity by application"/);
    assert.match(overview, /role="region"/);
    assert.doesNotMatch(overview, /tabindex="0"/);
    assert.doesNotMatch(overview, /overflow-x-auto/);
    assert.match(overview, /data-testid="overview-donut-ring"/);
    assert.equal((overview.match(/width="88" height="88"/g) || []).length, 3);
    assert.equal((overview.match(/data-testid="overview-donut-ring"/g) || []).length, 3);
    assert.equal((overview.match(/data-donut-segment=/g) || []).length, 11);
    for (const label of ["Successful", "Failed", "Partial", "Flights", "Hotels", "Cars"]) assert.ok(overview.includes('data-donut-segment="' + label + '"'));
    assert.match(overview, /data-donut-segment="Unverified"/);
    assert.doesNotMatch(overview, /min-h-\[72px\]|bg-slate-50 p-3/);
    const links = Array.from(overview.matchAll(/href="([^"]+)"/g), ([, href]) =>
        new URL(href.replaceAll("&amp;", "&"), "https://example.invalid"));
    assert.equal(links.length, 10);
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
    assert.deepEqual(links.map(url => url.searchParams.get("applicationSource")), [null, "WEB", "IOS", "ANDROID", "BOT", "UNKNOWN", null, null]);
    assert.ok(links.every(url => !url.searchParams.has("tab")));
    assert.equal((overview.match(/<a\b[^>]*>[\s\S]*?<\/a>/g) || []).length, 10);
    assert.doesNotMatch(overview, /<a\b[^>]*>(?:(?!<\/a>)[\s\S])*?<a\b/);

    const missing = renderToStaticMarkup(createElement(PlatformOverviewSummary, { data: { ...data, searches: null }, performance: null, handoffs: null }));
    assert.match(missing, /Platform activity monitoring is unavailable/);
    assert.match(missing, /Search performance is unavailable/);
    assert.match(missing, /Provider handoffs are unavailable/);
    assert.doesNotMatch(missing, />0<|data-testid="overview-donut-ring"|data-testid="overview-cumulative-trend"/);
    const missingPlatform = renderToStaticMarkup(createElement(PlatformOverviewSummary, { data: { ...data, searches: null }, performance, handoffs }));
    assert.match(missingPlatform, /Platform activity monitoring is unavailable/);
    assert.match(missingPlatform, /data-donut-segment="Successful"/);
    assert.match(missingPlatform, /Combined trend unavailable/);
    assert.doesNotMatch(missingPlatform, /data-donut-segment="Website"|data-trend-category="WEB"/);
    const missingPerformance = renderToStaticMarkup(createElement(PlatformOverviewSummary, { data, performance: null, handoffs }));
    assert.match(missingPerformance, /Search performance is unavailable/);
    assert.match(missingPerformance, /data-donut-segment="Website"/);
    assert.match(missingPerformance, /Combined trend unavailable/);
    assert.doesNotMatch(missingPerformance, /data-donut-segment="Successful"|data-trend-category="SUCCESS"/);
    const missingHandoffs = renderToStaticMarkup(createElement(PlatformOverviewSummary, { data, performance, handoffs: null }));
    assert.match(missingHandoffs, /Provider handoffs are unavailable/);
    assert.match(missingHandoffs, /aria-label="View Provider Handoffs details"/);
    assert.doesNotMatch(missingHandoffs, /data-donut-segment="Flights"|data-trend-category="FLIGHT"/);
    const zeroHandoffs = renderToStaticMarkup(createElement(PlatformOverviewSummary, { data, performance, handoffs: { total: 0, flights: 0, hotels: 0, cars: 0 }, trends: { ...trends, handoffs: { FLIGHT: cumulativeFixture(0), HOTEL: cumulativeFixture(0), CAR: cumulativeFixture(0) } } }));
    assert.match(zeroHandoffs, /aria-label="View provider handoffs: 0 recorded"/);
    assert.match(zeroHandoffs, /aria-label="View Provider Handoffs details"/);
    assert.doesNotMatch(zeroHandoffs, /data-donut-segment="Flights"/);
    assert.doesNotMatch(zeroHandoffs, /data-trend-category="(?:FLIGHT|HOTEL|CAR)"|data-trend-marker="(?:FLIGHT|HOTEL|CAR)"/);
    assert.match(zeroHandoffs, /aria-label="Accumulated handoffs by product: Flights 0, Hotels 0, Cars 0; total 0"/);
    assert.match(zeroHandoffs, /title="[^"]*Flights: 0[^"]*Hotels: 0[^"]*Cars: 0/);
    assert.match(zeroHandoffs, /<figcaption[^>]*>Handoff trend<\/figcaption>/);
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
