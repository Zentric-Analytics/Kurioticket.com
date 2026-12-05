import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { compile } from "tailwindcss";
import { overviewPeriodHref, resolveOverviewRange } from "@/lib/adminOverviewRange";

const page = readFileSync("src/app/admin/page.tsx", "utf8");
const dashboard = readFileSync("src/components/admin/AdminOverviewDashboard.tsx", "utf8");
const platformSummary = readFileSync("src/components/admin/PlatformOverviewSummary.tsx", "utf8");
const controls = readFileSync("src/components/admin/AdminOverviewControls.tsx", "utf8");
const service = readFileSync("src/services/adminOverviewService.ts", "utf8");
const providersPage = readFileSync("src/app/admin/providers/page.tsx", "utf8");
const core = readFileSync("src/services/providerOperationalStatusCore.ts", "utf8");
const adminData = readFileSync("src/lib/admin-data.ts", "utf8");
const display = dashboard.slice(dashboard.indexOf("export function AdminOverviewDashboard("));

function segmentSource(name: string): string {
  const start = display.indexOf("const " + name + " = [");
  assert.ok(start >= 0, name + " must exist");
  const end = display.indexOf("];", start);
  assert.ok(end > start, name + " must close");
  return display.slice(start, end + 2);
}

function sectionSource(title: string): string {
  const source = display;
  const start = source.indexOf('<Section title="' + title + '"');
  assert.ok(start >= 0, title + " section must exist");
  const end = source.indexOf("</Section>", start);
  assert.ok(end > start, title + " section must close");
  return source.slice(start, end + "</Section>".length);
}

test("Overview continues to use canonical authenticated, real data services", () => {
  assert.match(page, /getAdminOverview\(query, reporting\.period\.range === "custom" \? timeZone : undefined\)/);
  assert.match(page, /getAdminAlertSnapshot\(undefined, new Date\(\), \{ forceRefreshCandidates: false \}\)\.catch\(\(\) => null\)/);
  assert.match(page, /incidents=\{incidents\}/);
  assert.match(page, /getSafeSystemStatus\(\)/);
  assert.match(page, /getRecentAdminActivity\(\{ timeZone \}\)/);
  assert.match(page, /overview\.status === "ok"/);
  assert.match(page, /No fallback or mocked operational totals are shown/);
  assert.match(page, /<AdminOverviewSecondary system=\{system\} activity=\{activity\} \/>/);
  assert.match(service, /requireAdminApiSession\(\)/);
  assert.match(service, /getPublicEnvironment\(\)/);
  assert.match(service, /environment !== hostEnvironment/);
  assert.match(service, /journeys\.status !== "ok" \|\| !providers/);
});

test("the single reporting filter precedes the unified top Search Activity card", () => {
  const selectors = Array.from(page.matchAll(/<AdminOverviewRangeSelect\b/g));
  assert.equal(selectors.length, 1);
  assert.ok(selectors[0].index < page.indexOf("<AdminOverviewDashboard"));
  assert.ok(selectors[0].index < page.indexOf("{charts}</div>"));
  assert.ok(page.indexOf("<PlatformOverviewSummary") < page.indexOf("<AdminOverviewDashboard"));
  assert.equal((page.match(/<PlatformOverviewSummary\b/g) ?? []).length, 1);
  assert.doesNotMatch(page, /<ProviderHandoffsSummary/);
  assert.match(page, /handoffs=\{overview\.status === "ok" \? overview\.data\.journeys\.operationalHandoffs : null\}/);
  assert.match(page, /performance=\{overview\.status === "ok" \? overview\.data\.journeys\.operationalSearches : null\}/);
  assert.doesNotMatch(display, /<AdminOverviewRangeSelect/);
});

test("Operations Snapshot retains account and visitor metrics without duplicate top handoffs", () => {
  const snapshot = display.slice(display.indexOf('aria-label="Operations Snapshot"'), display.indexOf("<AdminOverviewSecondary system={system} activity={activity} />"));
  const accountGroup = snapshot.slice(snapshot.indexOf('aria-label="Account snapshot"'));
  for (const [label, value] of [
    ["Total accounts", "data.users.total"],
    ["Online Users", "<OnlineUsersValue initial={data.onlinePresence} />"],
    ["Active Bot", "<ActiveBotValue />"],
  ]) {
    assert.ok(accountGroup.includes('label="' + label + '" value={' + value + "}"), label);
  }
  assert.equal((snapshot.match(/<SnapshotLink /g) ?? []).length, 3);
  assert.match(snapshot, /<SnapshotLink href="\/admin\/users" label="Total accounts"/);
  assert.match(snapshot, /<SnapshotLink href="\/admin\/users\/online" label="Online Users"/);
  assert.doesNotMatch(snapshot, /<SnapshotLink href="\/admin\/users" label="Online Users"/);
  assert.match(snapshot, /aria-label="Account snapshot" className="grid min-w-0 grid-cols-1 items-stretch gap-2"/);
  assert.doesNotMatch(snapshot, /label="Recorded searches"|label="Customer journeys"/);
  assert.match(snapshot, /<Section title="Visitor Activity"/);
  assert.doesNotMatch(snapshot, /<Section title="Provider Handoffs"/);
});

test("Operations Snapshot account metrics stack beneath Attention Required", () => {
  const snapshot = display.slice(display.indexOf('aria-label="Operations Snapshot"'), display.indexOf("<AdminOverviewSecondary system={system} activity={activity} />"));
  const accounts = snapshot.indexOf('aria-label="Account snapshot"');
  const attention = snapshot.indexOf('aria-label="Attention Required"');
  assert.ok(attention >= 0 && accounts > attention, "account cards must follow Attention Required");
  assert.match(snapshot, /grid min-w-0 gap-2/);
  assert.match(display, /data-testid="overview-top-layout" className="grid min-w-0 items-start gap-3 lg:grid-cols-2"/);
  assert.doesNotMatch(display, /<h2[^>]*>Operations Snapshot<\/h2>/);
});

test("compact snapshot links keep cards equal height and explanatory text readable", () => {
  const card = dashboard.slice(dashboard.indexOf("function SnapshotLink("), dashboard.indexOf("function AttentionLink("));
  assert.match(card, /bg-white/);
  assert.doesNotMatch(card, /hover:(?:bg|border)-/);
  assert.match(card, /group-hover:underline/);
  assert.match(card, /focus-ring/);
  assert.match(card, /flex h-full min-w-0 flex-col/);
  assert.match(card, /px-3 py-2/);
  assert.match(card, /mt-1 min-w-0 break-words/);
  assert.match(card, /mt-0\.5 min-w-0 break-words text-\[22px\]/);
  assert.match(card, /mt-1 min-w-0 break-words text-\[11px\] leading-4/);
  assert.doesNotMatch(card, /truncate|whitespace-nowrap|overflow-hidden/);
});

test("Overview shared sections and metric cards are compact without sacrificing text hierarchy", () => {
  const section = dashboard.slice(dashboard.indexOf("function Section("), dashboard.indexOf("function SnapshotLink("));
  const donut = readFileSync("src/components/admin/OverviewDonut.tsx", "utf8");
  const snapshot = dashboard.slice(dashboard.indexOf("function SnapshotLink("), dashboard.indexOf("function AttentionLink("));

  assert.match(section, /rounded-xl border border-slate-200 bg-white p-3 sm:p-4/);
  assert.match(section, /mb-2 flex flex-wrap items-center justify-between gap-2/);
  assert.match(section, /text-\[15px\] font-semibold/);
  assert.match(section, /mt-0\.5 text-xs leading-\[18px\] text-slate-600/);
  assert.match(section, /focus-ring/);
  assert.match(section, /bg-white p-1\.5 sm:p-2/);
  assert.match(donut, /size-\[88px\]/);
  assert.match(donut, /text-xs leading-4 text-slate-600/);
  assert.match(donut, /text-xs font-semibold leading-4 tabular-nums/);
  assert.doesNotMatch(donut, /truncate|overflow-hidden|whitespace-nowrap/);
  assert.doesNotMatch(dashboard, /function MiniMetric\(/);
  assert.match(snapshot, /px-3 py-2\b/);
  assert.doesNotMatch(snapshot, /hover:(?:bg|border)-/);
  assert.match(snapshot, /text-\[22px\] font-semibold leading-\[26px\]/);
  assert.match(display, /className="min-w-0 space-y-3"/);
  assert.match(display, /grid min-w-0 items-stretch gap-3 lg:grid-cols-3/);
});

test("Four-column Platform Health and recent activity remain compact and complete", async () => {
  const platform = dashboard.slice(dashboard.indexOf("function PlatformSummary("), dashboard.indexOf("function RecentActivity("));
  const audit = dashboard.slice(dashboard.indexOf("function RecentActivity("), dashboard.indexOf("export function AdminOverviewSecondary("));

  const grid = platform.match(/className="(grid gap-2 sm:grid-cols-2 min-\[56\.25rem\]:grid-cols-4)"/);
  assert.ok(grid, "wide Overview must display four Platform Health statuses in one row");
  const engine = await compile("@theme { --breakpoint-sm: 40rem; } @tailwind utilities;");
  const generatedCss = engine.build(grid[1].split(/\s+/));
  const twoColumns = generatedCss.indexOf(".sm\\:grid-cols-2");
  const fourColumns = generatedCss.indexOf(".min-\\[56\\.25rem\\]\\:grid-cols-4");
  assert.ok(twoColumns >= 0 && fourColumns > twoColumns, "four-column platform rule must win Tailwind cascade");
  assert.match(platform, /px-3 py-2/);
  assert.match(platform, /min-w-0 break-words text-\[12px\] leading-\[18px\]/);
  assert.match(platform, /Configured, not tested/);
  assert.match(platform, /Key present, not tested/);
  assert.match(audit, /activity\.items\.slice\(0, 3\)/);
  assert.match(audit, /gap-1 py-1\.5 sm:flex-row/);
  assert.match(audit, /item\.timestamp/);
  assert.match(dashboard, /className="mt-3 grid gap-3"/);
});

test("Online Users is a current presence estimate with independent authenticated refresh", () => {
  const value = readFileSync("src/components/admin/OnlineUsersValue.tsx", "utf8");
  const route = readFileSync("src/app/api/admin/overview/online-presence/route.ts", "utf8");
  assert.match(display, /label="Online Users" value=\{<OnlineUsersValue initial=\{data\.onlinePresence\}/);
  assert.match(display, /label="How Online Users are counted"/);
  assert.match(display, /data\.onlinePresence\.windowSeconds/);
  assert.match(display, /guest sessions/i);
  assert.doesNotMatch(display, /websitePresence|visitorActivity\.observedVisitorIdentities/);
  assert.match(value, /"Unavailable"/);
  assert.match(value, /"Not configured"/);
  assert.match(value, /numberFormat\.format\(snapshot\.total\)/);
  assert.match(value, /fetch\("\/api\/admin\/overview\/online-presence"/);
  assert.match(value, /nextRefreshAt = performance\.now\(\) \+ onlinePresenceHeartbeatMs/);
  assert.match(value, /document\.visibilityState === "visible"/);
  assert.match(route, /await requireAdminApiSession\(\)/);
  assert.match(route, /getOnlinePresenceSnapshot\(getPublicEnvironment\(\), new Date\(\), referrer\)/);
  assert.match(route, /"Cache-Control": "private, no-store"/);
  assert.doesNotMatch(route, /getAdminOverview|searchParams/);
});

test("Attention Required separates actionable conditions from setup and waiting work", () => {
  assert.match(display, /summarizeAttentionRequired\(data\)/);
  assert.match(display, /summarizePlatformIncidents\(incidents\.alerts\)/);
  assert.match(display, /platformIssues\?\.total \?\? "Unknown"/);
  assert.doesNotMatch(display, /Alert monitoring unavailable; not zero/);
  for (const [label, link] of [
    ["Platform issues", "/admin/settings/notifications"],
    ["Provider health issues", "/admin/providers"],
    ["Support needs action", "/admin/support"],
    ["Deletion reviews", "/admin/account-deletions"],
  ]) {
    assert.ok(display.includes('href="' + link + '" label="' + label + '"'), label);
  }
  for (const field of ["providerHealthIssues", "supportNeedsAction", "deletionReviews"]) {
    assert.match(display, new RegExp("attention\\." + field));
  }
  assert.equal((display.match(/<AttentionLink /g) ?? []).length, 4);
  assert.doesNotMatch(display, /supportAttention = data\\.support\\.open/);
  assert.doesNotMatch(display, /deletionAttention = data\\.deletions\\.pending/);
});

test("Visitor Activity donut retains exactly four consented action-event counts and labels their sum as events", () => {
  const visitor = sectionSource("Visitor Activity");
  const segments = segmentSource("visitorSegments");
  for (const [label, stage] of [
    ["Search events", "SEARCH_COMPLETED"],
    ["Results views", "RESULTS_VIEWED"],
    ["Offer selections", "OFFER_SELECTED"],
    ["Provider handoffs", "PROVIDER_HANDOFF_STARTED"],
  ]) {
    assert.ok(segments.includes('label: "' + label + '", value: stages.' + stage + ".events"), label);
  }
  assert.equal((segments.match(/\{ label:/g) ?? []).length, 4);
  assert.match(visitor, /<OverviewDonut total=\{visitorSegments\.reduce\(\(sum, item\) => sum \+ item\.value, 0\)\} totalLabel="Events"/);
  assert.match(visitor, /segments=\{visitorSegments\}/);
  assert.match(visitor, /href="\/admin\/journeys" fill compact>/);
  assert.doesNotMatch(visitor, /iconOnly/);
  assert.match(dashboard, /View details <ChevronRight/);
  assert.match(visitor, /chartLink=\{\{ href: "\/admin\/journeys", label: "View visitor activity" \}\}/);
  assert.doesNotMatch(visitor, /unique visitors|<MiniMetric /);
});

test("all recorded searches are separate from consented search events in one Search Activity card", () => {
  assert.match(platformSummary, />Search Activity<\/h2>/);
  assert.match(platformSummary, /<MetricLegend label="By Platform"/);
  assert.match(platformSummary, /<MetricLegend label="By Performance"/);
  assert.doesNotMatch(platformSummary, /OverviewDonut/);
  assert.equal((platformSummary.match(/View details <ChevronRight/g) ?? []).length, 2);
  assert.match(platformSummary, /<Total label="Total searches" value=\{searches\.combined\.total\}/);
  assert.match(platformSummary, /searches\.combined\.total === performance\.total/);
  for (const [label, key] of [
    ["Successful", "success"], ["Failed", "failed"], ["Partial", "partial"],
  ]) {
    assert.ok(platformSummary.includes('label: "' + label + '", value: performance.' + key), label);
  }
  assert.match(platformSummary, /searchInvestigationHref\(window, "ALL"\)/);
  assert.match(platformSummary, /grid min-w-0 grid-cols-1 gap-y-2/);
  assert.match(platformSummary, /border-\[#334155\] bg-\[#0C1B2B\] p-2 sm:p-3/);
  assert.equal((platformSummary.match(/data-testid="overview-(?:search|handoff)-footer"/g) ?? []).length, 2);
  assert.doesNotMatch(platformSummary, /Includes unattributed searches|success does not guarantee offers|partialWithResults|partialWithoutResults/);
  assert.match(readFileSync("src/app/admin/searches/activity/page.tsx", "utf8"), /AdminPageShell/);
});

test("provider handoffs remain recorded redirects with only the product breakdown in the unified card", () => {
  const handoffs = platformSummary.slice(platformSummary.indexOf(">Provider Handoffs</h3>"));
  assert.match(handoffs, /handoffs\.total/);
  for (const [label, key] of [["Flights", "flights"], ["Hotels", "hotels"], ["Cars", "cars"]]) {
    assert.ok(platformSummary.includes('label: "' + label + '", value: handoffs.' + key), label);
  }
  assert.match(handoffs, /segments=\{handoffSegments\}/);
  assert.match(handoffs, /<Total label="Recorded" value=\{handoffs\.total\}/);
  assert.match(handoffs, /<MetricLegend label="Provider Handoffs by product" total=\{handoffs\.total\} segments=\{handoffSegments\}/);
  assert.match(handoffs, /<Link href=\{handoffReturnHref\(\{ from: window\.from, to: window\.to \}\)\} prefetch=\{false\}/);
  assert.match(handoffs, /aria-label="View Provider Handoffs details">\s*View details <ChevronRight/);
  assert.match(handoffs, /<Link href=\{handoffReturnHref\(\{ from: window\.from, to: window\.to \}\)\} prefetch=\{false\} aria-label="View handoff trend"/);
  assert.doesNotMatch(handoffs, /supplementary=|inConsentedJourneys|withoutVisitorIdentity|In consented journeys|Without visitor identity|<MiniMetric /);
  assert.match(handoffs, /Provider handoffs are unavailable/);
  assert.doesNotMatch(dashboard, /ProviderHandoffsSummary/);
  assert.match(page, /handoffs=\{overview\.status === "ok" \? overview\.data\.journeys\.operationalHandoffs : null\}/);
  const contract = readFileSync("src/services/adminJourneyCore.ts", "utf8");
  assert.match(contract, /totalRedirects !== inConsentedJourneys \+ outsideConsentedJourneys/);
  assert.match(contract, /r\."type"::text = 'FLIGHT'/);
  assert.match(contract, /r\."type"::text = 'HOTEL'/);
  assert.match(contract, /r\."type"::text = 'CAR'/);
  const prismaSchema = readFileSync("prisma/schema.prisma", "utf8");
  assert.match(prismaSchema, /enum RedirectType \{\s*FLIGHT\s*HOTEL\s*CAR\s*\}/);
});

test("Overview omits duplicate Provider Health and distinguishes health from setup", () => {
  assert.doesNotMatch(display, /<Section title="Provider Health"/);
  assert.doesNotMatch(dashboard, /function ProviderSummary\(|function StatusBadge\(|function operationalTone\(|function operationalLabel\(/);
  assert.match(display, /summarizeAttentionRequired\(data\)/);
  assert.match(display, /<AttentionLink href="\/admin\/providers" label="Provider health issues" value=\{attention\.providerHealthIssues\}/);
  assert.doesNotMatch(display, /attention\.providerSetupIssues/);
  assert.match(providersPage, /getProviderOperationalStatuses\(monitoringHours, undefined, monitoringRange \?\? undefined\)/);
  assert.match(providersPage, /provider\.serviceBreakdown\.map/);
  assert.match(providersPage, /formatProviderFailureRatePct\(provider\.failureRatePct, provider\.failedCalls\)/);
  assert.match(core, /Math\.round\(1000 \* counts\.failed \/ n\) \/ 10/);
});

test("complete provider diagnostics remain on the linked Providers page", () => {
  assert.match(providersPage, /getProviderOperationalStatuses\(monitoringHours, undefined, monitoringRange \?\? undefined\)/);
  assert.match(providersPage, /provider\.serviceBreakdown\.map/);
  assert.match(providersPage, /service\.failureReasons\.map/);
  assert.match(providersPage, /provider\.averageLatencyMs/);
  assert.match(providersPage, /provider\.lastSuccessAt/);
  assert.match(providersPage, /provider\.lastFailureAt/);
  assert.match(providersPage, /formatProviderFailureRatePct\(provider\.failureRatePct, provider\.failedCalls\)/);
  assert.doesNotMatch(dashboard, /errorMessage/);
});

test("Preview keeps Attention Required and account cards before a shared Visitor Activity and Workload row", () => {
  const snapshot = display.slice(display.indexOf('aria-label="Operations Snapshot"'), display.indexOf("<AdminOverviewSecondary system={system} activity={activity} />"));
  const attentionPair = snapshot.indexOf("{/* Account and live activity totals stack beneath Attention Required. */}");
  const activityPair = snapshot.indexOf("{/* Visitor Activity remains date-sensitive; workloads are current status counts. */}");
  assert.ok(attentionPair >= 0 && activityPair > attentionPair);
  const attention = snapshot.slice(attentionPair, activityPair);
  const activity = snapshot.slice(activityPair);
  assert.match(attention, /grid min-w-0 gap-2/);
  assert.ok(attention.indexOf('aria-label="Attention Required"') < attention.indexOf('aria-label="Account snapshot"'));
  assert.equal((attention.match(/<SnapshotLink /g) ?? []).length, 3);
  assert.match(activity, /grid min-w-0 items-stretch gap-3 lg:grid-cols-3/);
  assert.match(activity, /lg:col-span-2/);
  assert.match(activity, /<Section title="Visitor Activity"[\s\S]*<Section title="Workload"/);
  assert.equal((activity.match(/<OverviewDonut /g) ?? []).length, 3);
  assert.equal((activity.match(/<Section title=/g) ?? []).length, 2);
  assert.equal((activity.match(/<AdminOverviewRangeSensitive fill>/g) ?? []).length, 1);
  assert.ok(activity.indexOf("</AdminOverviewRangeSensitive>") < activity.indexOf('<Section title="Workload"'));
  assert.ok(page.indexOf("<PlatformOverviewSummary") < page.indexOf("<AdminOverviewDashboard"));
  assert.doesNotMatch(display, /<Section title="(?:Search Performance|Support Workload|Deletion Workload|Provider Handoffs)"/);
  assert.doesNotMatch(display, /overflow-x-auto|overflow-x-scroll|whitespace-nowrap/);
});

test("Attention Required is compact and vertically stacked in its own card", () => {
  const start = display.indexOf('<section aria-label="Attention Required"');
  const end = display.indexOf("</section>", start);
  assert.ok(start >= 0 && end > start);
  const attention = display.slice(start, end);
  assert.match(attention, /<div className="grid gap-1\.5">/);
  assert.doesNotMatch(attention, /md:grid-cols-3|lg:grid-cols-3|grid-cols-3/);
  assert.equal((attention.match(/<AttentionLink /g) ?? []).length, 4);
  assert.match(attention, /Provider health issues/);
  assert.doesNotMatch(attention, /not ready \(setup, not failures\)/);
  assert.doesNotMatch(attention, / detail=\{/);

  const link = dashboard.slice(dashboard.indexOf("function AttentionLink("), dashboard.indexOf("function PlatformSummary("));
  assert.match(link, /px-3 py-2/);
  assert.match(link, /min-w-0 flex-1/);
  assert.match(link, /tabular-nums/);
});

test("combined Workload preserves independent displayed status totals and has one support details link", () => {
  const workload = sectionSource("Workload");
  const support = segmentSource("supportSegments");
  const deletion = segmentSource("deletionSegments");
  for (const [label, key] of [["Open", "open"], ["Waiting on team", "waitingOnTeam"], ["Waiting on user", "waitingOnUser"]]) {
    assert.ok(support.includes('label: "' + label + '", value: data.support.' + key), label);
  }
  for (const [label, key] of [["Pending", "pending"], ["Ready for review", "readyForReview"], ["Completed", "completed"]]) {
    assert.ok(deletion.includes('label: "' + label + '", value: data.deletions.' + key), label);
  }
  assert.equal((support.match(/\{ label:/g) ?? []).length, 3);
  assert.equal((deletion.match(/\{ label:/g) ?? []).length, 3);
  assert.doesNotMatch(support, /resolvedOrClosed/);
  assert.doesNotMatch(deletion, /cancelled/);
  assert.match(workload, /<Section title="Workload" href="\/admin\/support" fill compact>/);
  assert.match(workload, />Support<\/h3>/);
  assert.match(workload, />Account Deletion<\/h3>/);
  assert.match(workload, /<OverviewDonut total=\{supportSegments\.reduce\(\(sum, item\) => sum \+ item\.value, 0\)\} totalLabel="Active tickets"/);
  assert.match(workload, /<OverviewDonut total=\{deletionSegments\.reduce\(\(sum, item\) => sum \+ item\.value, 0\)\} totalLabel="Total shown"/);
  assert.match(workload, /segments=\{supportSegments\} chartLink=\{\{ href: "\/admin\/support", label: "View support workload" \}\}/);
  assert.match(workload, /segments=\{deletionSegments\} chartLink=\{\{ href: "\/admin\/account-deletions", label: "View account deletion workload" \}\}/);
  assert.equal((workload.match(/<OverviewDonut /g) ?? []).length, 2);
  assert.doesNotMatch(workload, /<Link|<ArrowUpRight|iconOnly|<MiniMetric /);
});

test("platform readiness shows four concise indicators without claiming auth or email works", () => {
  const health = dashboard.slice(dashboard.indexOf("function PlatformSummary("), dashboard.indexOf("function RecentActivity("));
  for (const field of ["system.databaseConnected", "system.databaseConfigured", "system.authConfigured", "system.sessionConfigured", "system.emailConfigured", "system.providerCredentialsPresent"]) {
    assert.ok(health.includes(field), field);
  }
  assert.match(health, /Configured, not tested/);
  assert.match(health, /Key present, not tested/);
  assert.match(health, /Not connected/);
  assert.match(health, /items\.map/);
  assert.match(dashboard, /<Section title="System Health" href="\/admin\/system"/);
});

test("audit summary limits display to three latest actions, retaining full records in Logs", () => {
  const audit = dashboard.slice(dashboard.indexOf("function RecentActivity("), dashboard.indexOf("export function AdminOverviewSecondary("));
  assert.match(audit, /activity\.items\.slice\(0, 3\)/);
  assert.match(audit, /humanize\(item\.title\)/);
  assert.match(audit, /item\.detail/);
  assert.match(audit, /item\.timestamp/);
  assert.match(audit, /activity\.status === "unavailable"/);
  assert.match(audit, /recent\.length === 0/);
  assert.doesNotMatch(dashboard, /Latest three actions across all dates/);
  assert.match(dashboard, /href="\/admin\/logs"/);
  assert.match(adminData, /take: limit/);
  assert.match(adminData, /formatViewerTimestamp\(log\.createdAt, timeZone\)/);
  assert.match(audit, /dateTime=\{item\.timestampIso\}/);
});

test("all summary destinations have actual administrator pages", () => {
  const destinations = [
    "/admin/users",
    "/admin/searches/activity",
    "/admin/journeys",
    "/admin/redirects",
    "/admin/providers",
    "/admin/support",
    "/admin/account-deletions",
    "/admin/system",
    "/admin/logs",
  ];
  for (const href of destinations) {
    assert.ok(existsSync("src/app" + href + "/page.tsx"), href + " destination must exist");
    if (href === "/admin/searches/activity") {
      const links = readFileSync("src/lib/platformHealthPresentation.ts", "utf8");
      assert.match(links, /return "\/admin\/searches\/activity\?"/);
      assert.match(platformSummary, /href=\{searchInvestigationHref\(window, "ALL"\)\}/);
    } else if (href === "/admin/redirects") {
      const workspace = readFileSync("src/app/admin/searches/activity/page.tsx", "utf8");
      assert.match(workspace, /redirect\(legacySearchHandoffHref\(/);
      assert.match(platformSummary, /handoffReturnHref\(/);
    } else {
      assert.ok(dashboard.includes('href="' + href + '"'), href + " must be linked from Overview");
    }
  }
  assert.match(dashboard, /aria-label=\{"View " \+ title \+ " details"\}/);
  assert.match(dashboard, /focus-ring/);
});

test("no fake totals, old full-report panels, or hidden full diagnostics remain on Overview", () => {
  assert.doesNotMatch(dashboard, /Full provider details|<FunnelStep|<DetailRow|<WorkloadCard|<ActivityFeed/);
  assert.doesNotMatch(dashboard, /provider\.serviceBreakdown\.map|service\.failureReasons\.map/);
  assert.doesNotMatch(dashboard, /AdminSectionCard|AdminEmptyState|<Card/);
  assert.doesNotMatch(dashboard, /<details|display:\s*none|hidden\s+aria-label/);
  assert.doesNotMatch(dashboard, /QuickActions|All admin modules|Admin shortcuts and modules/);
  assert.doesNotMatch(page, /adminNavigation\.filter|modules=\{modules\}/);
  assert.match(page, /<AdminOverviewSecondary system=\{system\} activity=\{activity\} \/>/);
});

test("the compact grid remains responsive without horizontal scrolling or cramped desktop cards", () => {
  assert.match(display, /grid min-w-0 grid-cols-1 items-stretch gap-2/);
  assert.match(platformSummary, /grid min-w-0 grid-cols-1 gap-y-2/);
  assert.match(display, /<div className="grid gap-1\.5">/);
  assert.match(display, /grid min-w-0 items-stretch gap-3 lg:grid-cols-3/);
  assert.match(display, /lg:col-span-2/);
  assert.match(display, /grid min-w-0 items-stretch gap-x-8 gap-y-3 sm:grid-cols-2/);
  assert.match(dashboard, /flex flex-wrap items-center justify-between gap-2/);
  assert.doesNotMatch(dashboard, /overflow-x-auto|overflow-x-scroll|whitespace-nowrap/);
});

test("Overview fills its workspace while preserving the shared header and summary refresh", () => {
  const shell = readFileSync("src/components/admin/AdminPageShellHistorical.tsx", "utf8");
  const horizontalShell = readFileSync("src/components/admin/AdminHorizontalShell.tsx", "utf8");
  assert.match(page, /title="Operations Dashboard"/);
  assert.match(page, /hideHeader/);
  assert.match(shell, /hideHeader = false/);
  assert.match(shell, /<h1 className="sr-only">\{title\}<\/h1>/);
  assert.doesNotMatch(page, /AdminSectionCard/);
  assert.match(page, /<AdminPageShell title="Operations Dashboard" hideHeader>\s*<AdminOverviewRangeTransitionProvider/);
  assert.match(horizontalShell, /const isOverview = pathname === "\/admin" \|\| pathname === "\/admin\/"/);
  assert.match(horizontalShell, /<main className=\{"mx-auto w-full max-w-\[1920px\] " \+ \(isOverview \? "admin-overview-workspace px-4 py-5 sm:px-6 lg:px-10"/);
  assert.match(horizontalShell, /whiteWorkspace \? "bg-white" : "bg-\[#f1f5fb\]"/);
  assert.match(horizontalShell, /isOverview \? " admin-overview-shell" : ""/);
  assert.match(page, /<AdminOverviewAutoRefresh \/>/);
  assert.match(controls, /!isUpdating && document\.visibilityState === "visible"\) router\.refresh\(\)/);
  assert.match(controls, /60_000/);
});

test("Overview uses an off-white canvas and compact gutters only while its controls are visible", () => {
  const css = readFileSync("src/app/globals.css", "utf8");
  const shell = readFileSync("src/components/admin/AdminHorizontalShell.tsx", "utf8");
  assert.match(page, /<div data-admin-overview-controls\b[^>]*>[\s\S]*?<AdminOverviewRangeSelect/);
  assert.match(shell, /<main\b[^>]*>\s*<div>\s*\{!isOverview[\s\S]*?: \(\s*<>\{children\}<\/>\s*\)\}/);
  const workspace = css.match(/\.admin-overview-workspace:has\(> div:not\(\[hidden\]\) \[data-admin-overview-controls\]\)\s*\{([^}]+)\}/)?.[1];
  assert.ok(workspace);
  assert.match(workspace, /max-width:\s*none;/);
  assert.match(workspace, /margin:\s*0;/);
  assert.match(workspace, /padding:\s*8px;/);
  assert.doesNotMatch(workspace, /background|border|border-radius|box-shadow/);
  const canvas = css.match(/\.admin-overview-shell:has\(> \.admin-overview-workspace > div:not\(\[hidden\]\) \[data-admin-overview-controls\]\)\s*\{([^}]+)\}/)?.[1];
  assert.ok(canvas);
  assert.equal(canvas.trim(), "background-color: #0c1b2b;");
  const visibleOverview = String.raw`\.admin-overview-shell > \.admin-overview-workspace > div:not\(\[hidden\]\) \[data-admin-overview-controls\]`;
  assert.match(css, new RegExp(String.raw`html:has\(${visibleOverview}\),\s*body:has\(${visibleOverview}\)\s*\{\s*background-color: #0c1b2b;\s*\}`));
  assert.match(css, new RegExp(String.raw`body:has\(${visibleOverview}\)\s*\{\s*overscroll-behavior-y: none;\s*\}`));
  assert.match(css, new RegExp(String.raw`body:has\(${visibleOverview}\) \.admin-overview-shell\s*\{\s*flex: 1 0 auto;\s*min-height: 100dvh;\s*\}`));
  assert.match(css, /body:has\(\.admin-overview-shell\) \[data-staging-build\]\[hidden\]\s*\{\s*display: none !important;\s*\}/);
  assert.match(css, /@media \(min-width: 640px\)\s*\{\s*\.admin-overview-workspace:has\(> div:not\(\[hidden\]\) \[data-admin-overview-controls\]\)\s*\{\s*padding:\s*12px;\s*\}\s*\}/);
  // Keep the original max-width, centered inset and background fallback
  // for shell views without the Overview controls.
  assert.match(shell, /isOverview \? "admin-overview-workspace px-4 py-5 sm:px-6 lg:px-10" : "px-4 py-5 sm:px-5 lg:px-6"/);
  assert.doesNotMatch(page, /AdminSectionCard|<Card\b/);
});

test("changing reporting ranges consistently exposes a shared loading indicator", () => {
  assert.match(page, /<AdminOverviewRangeTransitionProvider period=\{reporting\.period\}>/);
  assert.match(controls, /const RangeTransitionContext = createContext/);
  assert.match(controls, /setRequestedPeriod\(nextPeriod\)/);
  assert.match(controls, /router\.push\(nextHref\)/);
  assert.match(controls, /transition\.selectPeriod\(\{ range: nextRange \}\)/);
  assert.match(controls, /if \(isUpdating \|\| isPending \|\| nextHref === href\) return/);
  assert.match(controls, /disabled=\{pending\}/);
  assert.match(controls, /aria-busy=\{pending \|\| undefined\}/);
  assert.match(controls, /LoaderCircle size=\{14\}/);
  assert.match(controls, /role="status" aria-live="polite"/);
  assert.match(controls, /role="alert"/);
  assert.match(controls, /setFailedPeriod\(requestedPeriod\)/);
});

test("loading state covers the unified Search Activity card and Visitor Activity", () => {
  assert.match(controls, /export function AdminOverviewRangeSensitive/);
  assert.match(controls, /data-range-updating=\{updating \? "true" : "false"\}/);
  assert.match(controls, /inert=\{updating\}/);
  assert.match(controls, /motion-safe:animate-pulse/);
  assert.match(controls, /navy = false/);
  assert.match(controls, /navy \? "opacity-80" : "opacity-45"/);
  assert.match(controls, /navy \? " rounded-xl bg-\[#0C1B2B\]" : ""/);
  assert.match(controls, /navy \? "bg-\[#0C1B2B\]\/10" : "bg-slate-100\/20"/);
  assert.equal((display.match(/<AdminOverviewRangeSensitive(?: fill)?>/g) ?? []).length, 1);
  assert.equal((page.match(/<AdminOverviewRangeSensitive fill navy>/g) ?? []).length, 1);
  assert.match(page, /<AdminOverviewRangeSensitive fill navy>\s*<PlatformOverviewSummary/);
  assert.match(display, /<AdminOverviewRangeSensitive fill>\s*<Section title="Visitor Activity"/);
  assert.doesNotMatch(display, /<AdminOverviewRangeSensitive fill>\s*<Section title="Workload"/);
  assert.ok(display.indexOf("</AdminOverviewRangeSensitive>") < display.indexOf('<Section title="Workload"'));
  assert.doesNotMatch(display, /<AdminOverviewRangeSensitive fill>\s*<SnapshotLink/);
  assert.match(platformSummary, /Search performance is unavailable/);
  assert.match(platformSummary, /Provider handoffs are unavailable/);
});

test("the graph tooltip uses the same navy surface and preserves readable category details", () => {
  const tooltip = readFileSync("src/components/admin/OverviewTrendHover.tsx", "utf8");
  assert.match(tooltip, /data-testid="overview-trend-tooltip"[\s\S]*?role="tooltip"[\s\S]*?border border-\[#334155\] bg-\[#0C1B2B\]/);
  assert.match(tooltip, /text-\[#FFFFFF\]">\{timeLabels\[active\.selection\.index\]\}/);
  assert.match(tooltip, /text-\[#CBD5E1\]">Cumulative through this boundary/);
  assert.match(tooltip, /border-t border-\[#334155\]/);
  assert.match(tooltip, /backgroundColor: item\.color/);
  assert.match(tooltip, /text-\[#E2E8F0\]">\{numberFormat\.format\(item\.value\)\}/);
});

test("reporting presets and custom UTC dates resolve to their exact bounds", () => {
  const now = new Date("2026-11-18T12:30:00.000Z");
  for (const [range, from, href] of [
    ["today", "2026-11-18T00:00:00.000Z", "/admin"],
    ["24h", "2026-11-17T12:30:00.000Z", "/admin?range=24h"],
    ["7d", "2026-11-11T12:30:00.000Z", "/admin?range=7d"],
    ["30d", "2026-10-19T12:30:00.000Z", "/admin?range=30d"],
  ]) {
    const reporting = resolveOverviewRange({ range }, now);
    assert.equal(reporting.from.toISOString(), from);
    assert.equal(reporting.to.toISOString(), now.toISOString());
    assert.equal(overviewPeriodHref(reporting.period), href);
  }
  assert.equal(resolveOverviewRange(undefined, now).period.range, "today");
  assert.equal(resolveOverviewRange({ range: ["7d", "30d"] }, now).period.range, "today");

  const historical = resolveOverviewRange({ range: "custom", from: "2026-11-01", to: "2026-11-01" }, now);
  assert.equal(historical.from.toISOString(), "2026-11-01T00:00:00.000Z");
  assert.equal(historical.to.toISOString(), "2026-11-02T00:00:00.000Z");
  assert.equal(overviewPeriodHref(historical.period), "/admin?range=custom&from=2026-11-01&to=2026-11-01");
  const today = resolveOverviewRange({ range: "custom", from: "2026-11-17", to: "2026-11-18" }, now);
  assert.equal(today.from.toISOString(), "2026-11-17T00:00:00.000Z");
  assert.equal(today.to.toISOString(), now.toISOString());
});

test("invalid or overly wide custom reports fall back to Today in the reporting zone with a visible error", () => {
  const now = new Date("2026-11-18T12:30:00Z");
  for (const [from, to] of [
    ["2026-02-30", "2026-03-01"],
    ["2026-11-18", "2026-11-19"],
    ["2026-11-04", "2026-11-03"],
    ["2026-08-19", "2026-11-17"],
    [["2026-11-04", "2026-11-05"], "2026-11-06"],
    ["", "2026-11-18"],
  ]) {
    const result = resolveOverviewRange({ range: "custom", from, to }, now, "Africa/Lagos");
    assert.equal(result.period.range, "today");
    assert.equal(result.from.toISOString(), "2026-11-17T23:00:00.000Z");
    assert.equal(result.invalidCustom, true);
  }
  assert.match(page, /reporting\.invalidCustom[\s\S]*role="alert"/);
});

test("the Overview and platform report use the same bounds while live operational reads use their own clocks", () => {
  assert.match(page, /const timeZone = await getAdminViewerTimeZone\(session.user.id\)/);
  assert.match(page, /resolveOverviewRange\(await searchParams, now, timeZone\)/);
  assert.match(page, /timeZoneLabel=\{timeZoneLabel\}/);
  assert.match(page, /const query = new URLSearchParams\(\{ from: reporting\.from\.toISOString\(\), to: reporting\.to\.toISOString\(\) \}\)/);
  assert.match(page, /readPlatformSearchActivity\(reporting\.from, reporting\.to\)/);
  assert.match(page, /readOverviewSearchTrends\(reporting\.from, reporting\.to, timeZone\)/);
  assert.match(page, /trends=\{trends\}/);
  assert.match(controls, /role="listbox"/);
  assert.match(controls, /aria-haspopup="listbox"/);
  assert.match(controls, /aria-expanded=\{open\}/);
  assert.match(controls, /aria-describedby=\{zoneLabelId\}/);
  assert.match(service, /getProviderOperationalStatuses\(24, environment\)/);
  assert.match(service, /getOnlinePresenceSnapshot\(environment, now\)/);
});

test("backend metrics retain strict account, audit, queue and environment validation", () => {
  assert.match(service, /by: \["status", "role"\]/);
  assert.match(service, /adminUserId: \{ not: null \}/);
  assert.match(service, /summarizeAccountStatusRows\(lifecycle.userGroups\)/);
  assert.match(service, /summarizeWorkflowStatusRows\(/);
  assert.match(service, /supportCount\.OPEN/);
  assert.match(service, /deletionCount\.PENDING/);
  assert.match(service, /getPublicEnvironment/);
  assert.match(adminData, /source: log\.adminUserId \? "human" as const : "system" as const/);
  const journeyCore = readFileSync("src/services/adminJourneyCore.ts", "utf8");
  assert.match(journeyCore, /totalRedirects !== inConsentedJourneys \+ outsideConsentedJourneys/);
  assert.match(journeyCore, /"resultCount" > 0/);
  assert.match(journeyCore, /"resultCount" <= 0/);
});

test("the required CI gate validates overview integrity and both presence contracts", () => {
  const workflow = readFileSync(".github/workflows/pr-required-gates.yml", "utf8");
  const metrics = readFileSync("src/services/adminOverviewMetrics.ts", "utf8");
  const presence = readFileSync("src/services/websitePresenceService.ts", "utf8");
  assert.match(workflow, /Validate Admin Overview metrics and presence/);
  for (const path of ["src/services/adminOverviewMetrics.test.ts", "src/lib/website-presence.test.ts",
    "src/lib/onlinePresenceRoute.test.ts", "src/lib/websiteOnlinePresenceClient.test.ts", "src/app/admin/page.test.ts"]) {
    assert.ok(workflow.includes(path), path);
  }
  assert.match(metrics, /Unknown admin Overview workflow status/);
  assert.match(presence, /if \(!row\) return unavailable\(\)/);
  assert.match(presence, /checkedPresenceCount\(registeredAccounts \+ guestIdentities\)/);
});

test("Active Bot shares the live row, uses existing named bot evidence, and refreshes independently", () => {
  const value = readFileSync("src/components/admin/ActiveBotValue.tsx", "utf8");
  const route = readFileSync("src/app/api/admin/overview/active-bot/route.ts", "utf8");
  assert.match(display, /aria-label="Live activity snapshot" className="grid min-w-0 grid-cols-2 items-stretch gap-2"/);
  assert.match(display, /<SnapshotLink href="\/admin\/users\/online\?tab=active-bot&period=now" label="Active Bot" value=\{<ActiveBotValue \/>\}/);
  assert.match(display, /label="How Active Bot is counted"/);
  assert.match(value, /fetch\("\/api\/admin\/overview\/active-bot"/);
  assert.match(value, /onlinePresenceHeartbeatMs/);
  assert.match(value, /document\.visibilityState === "visible"/);
  assert.match(value, /activeRequest\?\.abort\(\)/);
  assert.match(value, /Number\.isSafeInteger\(snapshot\.total\)/);
  assert.match(value, /total === "unavailable" \? "Unavailable"/);
  assert.ok(route.indexOf("await requireAdminApiSession()") < route.indexOf("await readActiveBotTotal(now)"));
  assert.match(route, /windowSeconds = onlinePresenceWindowSeconds/);
  assert.match(route, /"Cache-Control": "private, no-store"/);
  assert.match(route, /status: 503/);
});

test("the two cumulative graphs share the left half of the workspace on desktop", () => {
  assert.match(page, /const charts = \(\s*<AdminOverviewRangeSensitive fill navy>\s*<PlatformOverviewSummary/);
  assert.match(page, /<AdminOverviewDashboard[^>]*charts=\{charts\}/);
  assert.match(display, /data-testid="overview-top-layout" className="grid min-w-0 items-start gap-3 lg:grid-cols-2"/);
  assert.ok(display.indexOf("{charts}") < display.indexOf('aria-label="Operations Snapshot"'));
  assert.match(platformSummary, /grid min-w-0 grid-cols-1 gap-y-2/);
  assert.match(platformSummary, /const trendAxisWidth = overviewTrendAxisWidth\(\[chartSegments, performanceSegments, handoffSegments\]\)/);
  assert.equal((platformSummary.match(/axisWidth=\{trendAxisWidth\} fullWidth/g) ?? []).length, 2);
  assert.equal((platformSummary.match(/<OverviewCumulativeTrend /g) ?? []).length, 2);
  assert.doesNotMatch(platformSummary, /OverviewDonut|OverviewCategoryBars/);
});

test("Search Activity stacks both compact metric lists beneath the graph and retains the details links", () => {
  assert.equal((platformSummary.match(/<MetricLegend /g) ?? []).length, 3);
  assert.match(platformSummary, /<MetricLegend label="By Platform" total=\{searches\.combined\.total\} segments=\{chartSegments\} stacked/);
  assert.match(platformSummary, /<MetricLegend label="By Performance" total=\{performance\.total\} segments=\{performanceSegments\} stacked/);
  assert.match(platformSummary, /data-testid="overview-search-footer"[^>]*grid-cols-2[^>]*>\s*<div className="col-span-2 grid min-w-0 grid-cols-2 items-start gap-y-1\.5"/);
  assert.match(platformSummary, /text-base font-semibold leading-none tabular-nums/);
  for (const [name, heading, details] of [
    ["search", "Search activity trend", "View Search Activity details"],
    ["handoff", "Handoff trend", "View Provider Handoffs details"],
  ]) {
    const chart = platformSummary.indexOf('heading="' + heading + '"');
    const footer = platformSummary.indexOf('data-testid="overview-' + name + '-footer"');
    const link = platformSummary.indexOf('aria-label="' + details + '"');
    assert.ok(chart >= 0 && chart < footer && footer < link);
    assert.ok(platformSummary.slice(footer, link).includes("<MetricLegend"));
  }
  assert.match(platformSummary, /flex min-w-0 flex-wrap items-end justify-between gap-x-3 gap-y-1/);
  assert.equal((platformSummary.match(/focus-visible:outline-\[#93C5FD\] (?:col-start-2 )?ml-auto inline-flex shrink-0[^"\n]*text-\[#93C5FD\]/g) ?? []).length, 2);
  assert.match(platformSummary, /trends\.environment === data\.environment && trends\.window\.from === window\.from && trends\.window\.to === window\.to/);
  assert.match(platformSummary, /comparison=\{\{ total: performance\.total, segments: performanceSegments, series: scopedTrends\?\.performance \?\? null \}\}/);
  assert.equal((platformSummary.match(/<hr\b/g) ?? []).length, 1);
  assert.match(platformSummary, /<hr className="-mx-2 border-0 border-t border-\[#334155\] sm:-mx-3" \/>/);
  assert.ok(platformSummary.indexOf('aria-label="View Search Activity details"') < platformSummary.indexOf("<hr "));
  assert.ok(platformSummary.indexOf("<hr ") < platformSummary.indexOf(">Provider Handoffs</h3>"));
  assert.doesNotMatch(platformSummary, /ArrowUpRight/);
  assert.equal((platformSummary.match(/(?:border-[ltrb]|divide-[xy])(?:-|\s|")/g) ?? []).length, 1);
  assert.equal((platformSummary.match(/<section\b/g) ?? []).length, 1);
});

test("combined Workload chart groups still use whitespace only without internal dividers", () => {
  const workload = sectionSource("Workload");
  assert.match(workload, /grid min-w-0 items-stretch gap-x-8 gap-y-3 sm:grid-cols-2/);
  for (const title of ["Support", "Account Deletion"]) {
    assert.match(workload, new RegExp('className="min-w-0">\\s*<h3[^>]*>' + title + '</h3>'));
  }
  assert.doesNotMatch(workload, /(?:border-[ltrb]|divide-[xy])(?:-|\s|")/);
  assert.equal((workload.match(/<Section\b/g) ?? []).length, 1);
});

test("Overview details use bottom-right blue chevrons and preserve full-card destinations", () => {
  const section = dashboard.slice(dashboard.indexOf("function Section("), dashboard.indexOf("function SnapshotLink("));
  const snapshot = dashboard.slice(dashboard.indexOf("function SnapshotLink("), dashboard.indexOf("function AttentionLink("));
  assert.match(section, /\{children\}\s*<div className="mt-auto flex justify-end pt-1">\s*<Link href=\{href\}/);
  assert.match(section, /View details <ChevronRight/);
  assert.match(snapshot, /mt-auto flex items-center justify-end gap-1 pt-1 text-xs font-semibold text-\[#004BB8\]/);
  assert.match(snapshot, /View details <ChevronRight/);
  assert.doesNotMatch(dashboard, /ArrowUpRight|iconOnly/);
  assert.match(dashboard.slice(dashboard.indexOf("function AttentionLink("), dashboard.indexOf("function PlatformSummary(")), /<ChevronRight/);
});

test("Search Activity keeps all five platform legends and three performance legends, including zero values", () => {
  assert.match(platformSummary, /const chartSegments = searches\s*\? \[\.\.\.segments, \{ category: "UNKNOWN"/);
  // The investigation notice is allowed to appear only when there are unverified searches.
  // The *chart categories*, however, must always contain Unverified even at zero.
  const chartConstruction = platformSummary.slice(
    platformSummary.indexOf("const chartSegments ="),
    platformSummary.indexOf("const performanceSegments ="),
  );
  assert.doesNotMatch(chartConstruction, /unverifiedSearches > 0\s*\?/);
  for (const category of ["SUCCESS", "FAILED", "PARTIAL"]) {
    assert.match(platformSummary, new RegExp('category: "' + category + '" as const'));
  }
  assert.match(platformSummary, /comparison=\{\{ total: performance\.total, segments: performanceSegments/);
});

test("trend time-label density uses actual chart container width rather than viewport breakpoints", async () => {
  const trend = readFileSync("src/components/admin/OverviewCumulativeTrend.tsx", "utf8");
  assert.match(trend, /relative col-start-2 h-4 @container/);
  assert.doesNotMatch(trend, /hidden xl:block|markerIndices/);
  const engine = await compile("@theme { --container-xs: 20rem; } @tailwind utilities;");
  const css = engine.build(["@container", "@min-[16rem]:block", "@min-[16rem]:hidden", "@min-[24rem]:block", "@min-[24rem]:hidden", "@min-[42rem]:block", "@min-[42rem]:hidden"]);
  assert.match(css, /container-type:\s*inline-size/);
  for (const size of ["16rem", "24rem", "42rem"]) {
    assert.match(css, new RegExp("@container\\s*\\(width\\s*>=\\s*" + size + "\\)"));
  }
});

test("only the Support donut opts into a medium-width legend; Visitor Activity and Account Deletion retain the original default alignment", () => {
  const visitor = sectionSource("Visitor Activity");
  const workload = sectionSource("Workload");
  assert.doesNotMatch(visitor, /sideLegendWidth=/);
  assert.equal((dashboard.match(/sideLegendWidth=/g) ?? []).length, 1);
  assert.match(workload, /segments=\{supportSegments\} chartLink=\{\{ href: "\/admin\/support", label: "View support workload" \}\} sideLegendWidth="medium"/);
  assert.match(workload, /segments=\{deletionSegments\} chartLink=\{\{ href: "\/admin\/account-deletions", label: "View account deletion workload" \}\} \/>/);
  assert.doesNotMatch(platformSummary, /sideLegendWidth=/);
});
