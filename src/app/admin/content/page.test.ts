import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { homepageCmsListNavigation, faqCmsListNavigation, contentEditorHref } from "@/lib/adminContentNavigation";
import { sortHomepageCmsDirectoryItems } from "@/lib/adminHomepageCms";
import { getAdminWorkspaceSections } from "@/lib/adminNavigation";

const contentPage = readFileSync("src/app/admin/content/page.tsx", "utf8");
const systemPage = readFileSync("src/app/admin/system/page.tsx", "utf8");
const settingsPage = readFileSync("src/components/admin/SettingsFeatureSection.tsx", "utf8");
const homepageFarePage = readFileSync("src/app/admin/homepage-fares/page.tsx", "utf8");
const refreshCard = readFileSync("src/components/admin/HomepageFaresRefreshCard.tsx", "utf8");
const statusApi = readFileSync("src/app/api/admin/homepage-fares/status/route.ts", "utf8");
const refreshApi = readFileSync("src/app/api/admin/homepage-fares/refresh/route.ts", "utf8");

test("public content management exposes homepage and FAQ CMS areas while fare operations stay separate", () => {
  assert.match(contentPage, /<ContentPageFrame title="Content" visuallyHideTitle wide>/);

  for (const section of [
    "Homepage destinations",
    "Flight routes",
    "Hotel destinations",
    "FAQs",
  ]) {
    assert.match(contentPage, new RegExp('title: "' + section + '"'));
  }

  assert.match(contentPage, /getCmsContentScopeSummary/);
  assert.match(contentPage, /getCmsContentMarketOverview/);
  assert.match(contentPage, /title: "FAQs"/);
  assert.match(contentPage, /title: "Homepage destinations"/);
  assert.match(contentPage, /title: "Flight routes"/);
  assert.match(contentPage, /title: "Hotel destinations"/);
  // Technical utilities must not become permanent Content navigation cards.
  // CMS Health alerts remain visible as read-only status without another navigation shortcut.
  assert.doesNotMatch(contentPage, /title: "(?:Homepage CMS overview|Homepage fare operations|CMS Health)"/);
  assert.doesNotMatch(contentPage, /href: "\/admin\/system\/cms-health"|href="\/admin\/system\/cms-health"/);
  assert.match(contentPage, /contentScopeStatus\(destinationSummary\)/);
  assert.match(contentPage, /if \(summary\.needsSetup\) return "Setup required"/);
  assert.match(contentPage, /summary\?\.available && summary\.active \? summary\.publishedInScope/);
  assert.match(contentPage, /contentScopeStatus\(flightSummary\)/);
  assert.match(contentPage, /contentScopeStatus\(hotelSummary\)/);
  assert.match(contentPage, /publishedContentCount\(destinationSummary\)/);
  assert.match(contentPage, /Published records/);
  assert.match(contentPage, /Some homepage content markets need CMS setup/);
  assert.match(contentPage, /role="status"/);
  assert.match(contentPage, /CMS managed/);
  assert.match(contentPage, /Setup required/);
  assert.match(contentPage, /title: "FAQs"/);
  assert.doesNotMatch(contentPage, /HomepageFaresRefreshCard/);
  assert.doesNotMatch(contentPage, /Upload image|Approve content/i);
});

test("Content links to dedicated homepage fare operations through its sidebar", () => {
  assert.doesNotMatch(contentPage, /HomepageFaresRefreshCard/);
  assert.doesNotMatch(systemPage, /HomepageFaresRefreshCard/);
  assert.doesNotMatch(settingsPage, /HomepageFaresRefreshCard/);
  assert.match(settingsPage, /SettingsFeatureSection/);
  assert.doesNotMatch(settingsPage, /Homepage Fare Operations|\/admin\/homepage-fares/);
  assert.match(homepageFarePage, /title="Homepage Fare Operations"/);
  assert.match(homepageFarePage, /HomepageFaresRefreshCard/);
  assert.doesNotMatch(homepageFarePage, /href="\/admin\/content\/homepage"|href="\/admin\/providers\?product=flights"|<Link/);
  const links = getAdminWorkspaceSections("/admin/content", "ADMIN")!.links;
  const destinationsIndex = links.findIndex(link => link.href === "/admin/content/homepage/destinations");
  assert.ok(destinationsIndex >= 0);
  assert.deepEqual(links[destinationsIndex + 1], { href: "/admin/homepage-fares", label: "Homepage Fares" });
  assert.ok(!getAdminWorkspaceSections("/admin/providers", "ADMIN")?.links.some(link => link.href === "/admin/homepage-fares"));
  assert.doesNotMatch(homepageFarePage, /href="\/admin\/flights"|href="\/admin\/settings"/);
  assert.doesNotMatch(contentPage, /\/admin\/homepage-fares/);
});

test("homepage fare refresh component keeps existing client APIs, scopes, and status messaging", () => {
  assert.ok(refreshCard.includes('fetch("/api/admin/homepage-fares/status"'));
  assert.ok(refreshCard.includes('fetch("/api/admin/homepage-fares/refresh"'));
  assert.match(refreshCard, /Loading homepage fare snapshot status/);
  assert.match(refreshCard, /Could not refresh homepage fares/);
  assert.match(refreshCard, /Run fare refresh/);
  assert.match(refreshCard, /Check latest status/);
  assert.match(refreshCard, /onClick=\{onRefresh\}/);
  assert.match(refreshCard, /onClick=\{onReload\}/);
});

test("homepage fare admin APIs preserve authorization, audit logging, and refresh scope behavior", () => {
  assert.match(statusApi, /requireAdminApiSession\(\)/);
  assert.match(statusApi, /readHomepageFareSnapshotStatus\(\)/);

  assert.match(refreshApi, /requireAdminApiSession\(\)/);
  assert.match(refreshApi, /refreshPhase3AHomepageFareSnapshots/);
  assert.match(refreshApi, /writeAdminAuditLog/);
  assert.match(refreshApi, /HOMEPAGE_FARES_REFRESHED/);
  assert.match(refreshApi, /targetType: AUDIT_TARGET_TYPE/);
  for (const scope of ["popular", "discover", "discover-default", "discover-first-6", "all-phase-3a"]) {
    assert.match(refreshApi, new RegExp(scope));
  }
});

test("Content Overview is a read-only four-card summary, not a duplicate navigation menu", () => {
  assert.match(contentPage, /<section aria-label="Content publication overview"/);
  assert.match(contentPage, /grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4/);
  assert.equal((contentPage.match(/title: "(?:Homepage destinations|Flight routes|Hotel destinations|FAQs)"/g) ?? []).length, 4);
  assert.match(contentPage, /<article[\s\S]*key=\{area\.title\}/);
  assert.match(contentPage, /min-w-0 flex-col justify-between gap-4/);
  assert.match(contentPage, /break-words text-\[14px\]/);
  assert.match(contentPage, /text-\[24px\]/);
  assert.match(contentPage, /flex flex-wrap items-baseline gap-x-2\.5 gap-y-1/);
  assert.match(contentPage, /area\.value/);
  assert.match(contentPage, /area\.status !== "CMS managed"/);
  assert.doesNotMatch(contentPage, /<Link|<nav|<button|href=|href:|ArrowUpRight|cursor-pointer|group-hover|focus-visible:outline-\[#6D28D9\]/);
  assert.doesNotMatch(contentPage, /area\.scope|scope: "US market"|scope: "Global"|scope: "English"/);
});

test("Content hub uses full available workspace width without squeezing its four cards", () => {
  assert.match(contentPage, /<div className="w-full pt-2">/);
  assert.doesNotMatch(contentPage, /100dvh-160px/);
  const shell = readFileSync("src/components/admin/AdminHorizontalShell.tsx", "utf8");
  assert.match(shell, /contentLanding = pathname === "\/admin\/content"/);
  assert.match(shell, /headerRef = useRef<HTMLElement>\(null\)/);
  assert.match(shell, /import \{ useEffect, useLayoutEffect, useRef, useState \} from "react"/);
  assert.match(shell, /useLayoutEffect\(\(\) => \{\s*if \(!headerRef\.current \|\| !workspaceRef\.current/);
  assert.match(shell, /getBoundingClientRect\(\)\.height/);
  assert.match(shell, /new ResizeObserver\(updateHeaderHeight\)/);
  assert.match(shell, /observer\.observe\(header\)/);
  assert.match(shell, /observer\.disconnect\(\)/);
  assert.match(shell, /workspace\.style\.removeProperty\("--admin-header-height"\)/);
  assert.match(contentPage, /w-full min-w-0 space-y-4/);
  assert.match(contentPage, /xl:grid-cols-4/);
  assert.match(contentPage, /<ContentPageFrame title="Content" visuallyHideTitle wide>/);
  assert.doesNotMatch(contentPage, /min-h-\[178px\]|max-w-\[1100px\]/);
});

test("FAQ directory has no redundant counters before search and status filters", () => {
  const faq = readFileSync("src/app/admin/content/faqs/page.tsx", "utf8");
  assert.doesNotMatch(faq, /ContentMetric/);
  assert.match(faq, /<ContentDirectoryToolbar/);
  assert.match(faq, /<FaqCmsListClient/);
  assert.match(faq, /actions=\{summary\.active \? <CmsCreateLink/);
});

test("Content Add actions use subdued styling and preserve selected filters", () => {
  const create = readFileSync("src/components/admin/CmsCreateLink.tsx", "utf8");
  assert.match(create, /useSearchParams/);
  assert.match(create, /query = searchParams\.toString\(\)/);
  assert.match(create, /href=\{path \+ \(query \? "\?" \+ query : ""\)\}/);
  assert.match(create, /<Plus size=\{15\}/);
  assert.match(create, /bg-\[#111827\]/);
  assert.doesNotMatch(create, /bg-\[#3154EF\]|variant="primary"/);
});

test("Content published count uses the published scope, not a draft's scope", () => {
  const cms = readFileSync("src/services/cmsContentService.ts", "utf8");
  assert.match(cms, /publishedInScope/);
  assert.match(cms, /db\.cmsContentItem\.count\(\{/);
  assert.match(cms, /publishedMarket: parsedMarket\.data/);
  assert.match(cms, /publishedLocale: parsedLocale\.data/);
  assert.match(cms, /publishedPayload: \{ not: Prisma\.DbNull \}/);
  assert.match(contentPage, /summary\.publishedInScope/);
  assert.match(contentPage, /getCmsContentMarketOverview\("HOMEPAGE_DESTINATION", homepageCmsMarkets, homepageCmsLocale\)/);
  assert.match(contentPage, /getCmsContentMarketOverview\("FLIGHT_ROUTE", homepageCmsMarkets, homepageCmsLocale\)/);
});

test("Content returns to the actual source and only retains allowlisted filters", () => {
  const direct = homepageCmsListNavigation("destinations", { market: "US", status: "PUBLISHED", q: "Paris", cursor: "page_one" });
  assert.equal(direct.backHref, "/admin/content");
  assert.equal(direct.listHref, "/admin/content/homepage/destinations?market=US&status=PUBLISHED&q=Paris");
  assert.equal(contentEditorHref("/admin/content/homepage/destinations/new", direct.query),
    "/admin/content/homepage/destinations/new?market=US&status=PUBLISHED&q=Paris");

  const fromOverview = homepageCmsListNavigation("flight-routes", { market: "US", from: "overview" });
  assert.equal(fromOverview.backHref, "/admin/content/homepage");
  assert.equal(fromOverview.backLabel, "Back to homepage content");
  assert.equal(fromOverview.listHref, "/admin/content/homepage/flight-routes?market=US&from=overview");

  const unsafe = homepageCmsListNavigation("hotel-destinations", {
    market: "invalid", status: "not-valid", cursor: "https://example.com", from: "https://example.com",
  });
  assert.equal(unsafe.listHref, "/admin/content/homepage/hotel-destinations?market=GLOBAL");
  assert.equal(unsafe.backHref, "/admin/content");

  const faq = faqCmsListNavigation({ status: "DRAFT", cursor: "next-2", q: "how to fly", category: "General" });
  assert.equal(faq.listHref, "/admin/content/faqs?status=DRAFT&cursor=next-2&q=how+to+fly");
  assert.equal(homepageCmsListNavigation("hotel-destinations", { country: "United Kingdom" }).query, "market=GLOBAL&country=United+Kingdom");
  assert.equal(faqCmsListNavigation({ status: "invalid", cursor: "../admin/system" }).listHref, "/admin/content/faqs");
});

test("Homepage and flight CMS open on real All markets and retain explicit market filters", () => {
  const destination = homepageCmsListNavigation("destinations", {});
  const flight = homepageCmsListNavigation("flight-routes", { from: "overview" });
  assert.equal(destination.market, "ALL");
  assert.equal(destination.listHref, "/admin/content/homepage/destinations?market=ALL");
  assert.equal(flight.market, "ALL");
  assert.equal(flight.listHref, "/admin/content/homepage/flight-routes?market=ALL&from=overview");
  assert.equal(homepageCmsListNavigation("destinations", { market: "NG" }).market, "NG");
  assert.equal(homepageCmsListNavigation("flight-routes", { market: "US" }).market, "US");
  assert.equal(homepageCmsListNavigation("flight-routes", { market: "invalid" }).market, "ALL");
  assert.equal(homepageCmsListNavigation("hotel-destinations", { market: "ALL" }).market, "GLOBAL");

  const listPage = readFileSync("src/app/admin/content/homepage/[section]/page.tsx", "utf8");
  const toolbar = readFileSync("src/components/admin/ContentDirectoryToolbar.tsx", "utf8");
  const service = readFileSync("src/services/cmsContentService.ts", "utf8");
  assert.match(listPage, /defaultMarket = section === "hotel-destinations" \? "GLOBAL" : "ALL"/);
  assert.match(listPage, /allowedMarket === "ALL" \? undefined : allowedMarket/);
  assert.match(listPage, /getCmsContentMarketOverview\(config\.type, homepageCmsMarkets, homepageCmsLocale\)/);
  assert.match(toolbar, /value: "ALL", label: "All markets"/);
  assert.match(toolbar, /value: "ALL", label: "All markets"/);
  assert.match(service, /scope\.market \? \{ market: scope\.market \} : \{\}/);
  assert.match(service, /scope\.market\) predicates\.push/);
  assert.match(listPage, /market=\{section !== "hotel-destinations" \? allowedMarket : undefined\}/);
});

test("New CMS drafts require a valid market but preserve chosen filtered market context", () => {
  const newPage = readFileSync("src/app/admin/content/homepage/[section]/new/page.tsx", "utf8");
  const editor = readFileSync("src/components/admin/HomepageCmsEditor.tsx", "utf8");
  const service = readFileSync("src/services/cmsContentService.ts", "utf8");
  assert.match(newPage, /: "ALL"/);
  assert.match(newPage, /initialMarket=\{market === "ALL" \? "" : market\}/);
  assert.match(newPage, /getCmsContentMarketOverview\(config\.type, homepageCmsMarkets, homepageCmsLocale\)/);
  assert.match(editor, /\{ value: "", label: "Select market" \}/);
  assert.match(editor, /validMarket = section === "hotel-destinations" \|\| markets\.includes\(market\)/);
  assert.match(editor, /if \(!validMarket\) clientErrors.market/);
  assert.match(editor, /validateCmsEditor\(sectionType\[section\], currentPayload, sortOrder\)/);
  assert.match(editor, /&& routeValidation\.valid;/);
  assert.match(service, /Choose a supported market before creating this content/);
  assert.match(editor, /<CmsEditorActions/);
  assert.match(editor, /validDraft=\{validDraft\}/);
  assert.equal(homepageCmsListNavigation("flight-routes", { market: "NG", q: "Lagos" }).query, "market=NG&q=Lagos");
});

test("Content's nested pages use the preserved return context", () => {
  const files = [
    "src/app/admin/content/homepage/[section]/page.tsx",
    "src/app/admin/content/homepage/[section]/new/page.tsx",
    "src/app/admin/content/homepage/[section]/[id]/page.tsx",
    "src/app/admin/content/faqs/page.tsx",
    "src/app/admin/content/faqs/new/page.tsx",
    "src/app/admin/content/faqs/[id]/page.tsx",
  ].map(path => readFileSync(path, "utf8"));
  for (const content of files) assert.match(content, /nav\.(?:listHref|query)|backHref=/);
  const homepageEditor = readFileSync("src/components/admin/HomepageCmsEditor.tsx", "utf8");
  const faqEditor = readFileSync("src/components/admin/FaqCmsEditor.tsx", "utf8");
  assert.match(homepageEditor, /listQuery \? "\?" \+ listQuery/);
  assert.match(faqEditor, /listQuery \? "\?" \+ listQuery/);
  const directory = readFileSync("src/components/admin/ContentDirectoryToolbar.tsx", "utf8");
  assert.match(directory, /router\.replace\(url, \{ scroll: false \}\)/);
  assert.match(directory, /window\.addEventListener\("popstate"/);
  assert.doesNotMatch(directory, /window\.setTimeout/);
  assert.match(directory, /<AdminDirectorySelect/);
  assert.match(directory, /Apply filters/);
  for (const path of ["src/components/admin/HomepageCmsListClient.tsx", "src/components/admin/FaqCmsListClient.tsx"]) {
    const list = readFileSync(path, "utf8");
    assert.doesNotMatch(list, /Search this page|Search questions, answers or categories/);
    assert.match(list, /ContentRecordsTable/);
  }
  assert.match(readFileSync("src/components/admin/CmsCreateLink.tsx", "utf8"), /useSearchParams/);
});

test("Only Content editors retain navigation back links; the four directories use the sidebar", () => {
  const frame = readFileSync("src/components/admin/ContentWorkspace.tsx", "utf8");
  assert.match(frame, /ArrowLeft size=\{14\}/);
  assert.match(frame, /href=\{backHref\}/);
  assert.match(frame, /visuallyHideTitle \? "sr-only"/);
  assert.match(frame, /max-w-\[1138px\]/);
  assert.match(frame, /max-w-\[1500px\]/);
  assert.match(frame, /export function ContentSectionHeading/);
  const directories = [
    "src/app/admin/content/homepage/[section]/page.tsx",
    "src/app/admin/content/faqs/page.tsx",
  ];
  for (const page of directories) {
    const source = readFileSync(page, "utf8");
    assert.match(source, /<ContentPageFrame/);
    assert.doesNotMatch(source, /backHref=|backLabel=/);
    assert.doesNotMatch(source, /<AdminLinkButton[^>]*>Back/);
  }
  const editorPages = [
    "src/app/admin/content/homepage/[section]/new/page.tsx",
    "src/app/admin/content/homepage/[section]/[id]/page.tsx",
    "src/app/admin/content/faqs/new/page.tsx",
    "src/app/admin/content/faqs/[id]/page.tsx",
  ];
  for (const page of editorPages) {
    const source = readFileSync(page, "utf8");
    assert.match(source, /<ContentPageFrame/);
    assert.match(source, /backHref=/);
  }
  const homepageSummary = readFileSync("src/app/admin/content/homepage/page.tsx", "utf8");
  assert.match(homepageSummary, /backHref="\/admin\/content"/);
  const home = readFileSync("src/components/admin/HomepageCmsEditor.tsx", "utf8");
  const faq = readFileSync("src/components/admin/FaqCmsEditor.tsx", "utf8");
  for (const source of [home, faq]) {
    assert.match(source, /ContentSectionHeading/);
    assert.match(source, /lg:grid-cols-\[minmax\(0,1fr\)_320px\]/);
    assert.match(source, /ContentStatusPill/);
    assert.doesNotMatch(source, /<AdminSectionCard/);
  }
});

test("Content lists search the whole CMS dataset with one explicit Apply", () => {
  const home = readFileSync("src/app/admin/content/homepage/[section]/page.tsx", "utf8");
  const faq = readFileSync("src/app/admin/content/faqs/page.tsx", "utf8");
  const service = readFileSync("src/services/cmsContentService.ts", "utf8");
  const api = readFileSync("src/app/api/admin/content/route.ts", "utf8");
  const toolbar = readFileSync("src/components/admin/ContentDirectoryToolbar.tsx", "utf8");
  for (const source of [home, faq]) {
    assert.match(source, /<ContentPageFrame\s+wide/);
    assert.match(source, /<ContentDirectoryToolbar/);
    assert.match(source, /search: one\(raw\.q\) \|\| undefined/);
    assert.doesNotMatch(source, /<AdminButton[^>]*type="submit">Apply/);
  }
  assert.doesNotMatch(faq, /listAdminCmsFaqCategories|category=|category: one\(raw\.category\)/);
  assert.match(faq, /faqSearchOnly/);
  assert.match(home, /listAdminCmsHotelCountries\(\)/);
  assert.match(home, /filterCmsHotelsByCountry\(listing\.items, country\)/);
  assert.match(toolbar, /role="search"/);
  assert.match(toolbar, /method="get"/);
  assert.match(toolbar, /name="status" value=\{status\}/);
  assert.match(toolbar, /name="from" value="overview"/);
  assert.match(toolbar, /<noscript>/);
  assert.equal((toolbar.match(/<form\b/g) ?? []).length, 1);
  assert.equal((toolbar.match(/<\/form>/g) ?? []).length, 1);
  assert.match(toolbar, /aria-label="Content publication status"/);
  assert.doesNotMatch(toolbar, /onValueChange=\{next => navigate/);
  assert.match(toolbar, /onValueChange=\{setDraftMarket\}/);
  assert.match(toolbar, /onValueChange=\{setDraftCountry\}/);
  assert.match(toolbar, /function submitSearch\(event: FormEvent<HTMLFormElement>\)/);
  assert.match(toolbar, /data-testid="cms-content-filter-row"/);
  assert.doesNotMatch(toolbar, /overflow-x-auto|overflow-x-scroll|2xl:flex-row|Clear filters|clearFilters/);
  assert.match(toolbar, /onClick=\{applyFilters\}/);
  assert.match(toolbar, /const loading = isPending;/);
  assert.match(toolbar, /<AdminDirectorySelect/);
  assert.match(service, /db\.\$queryRaw/);
  assert.match(service, /jsonb_each_text/);
  assert.match(service, /Prisma\.join\(predicates, " AND "\)/);
  assert.match(service, /scope\.search/);
  assert.match(service, /scope\.category/);
  assert.match(service, /encodeCmsListCursor\(scope/);
  assert.match(api, /search: url\.searchParams\.get\("q"\)/);
  assert.match(api, /category: url\.searchParams\.get\("category"\)/);
});

test("Content search and filters appear above publication tabs with a real Apply control", () => {
  const toolbar = readFileSync("src/components/admin/ContentDirectoryToolbar.tsx", "utf8");
  const faq = readFileSync("src/app/admin/content/faqs/page.tsx", "utf8");
  assert.match(toolbar, /data-testid="cms-content-filter-row"/);
  assert.match(toolbar, /lg:grid-cols-\[minmax\(0,2fr\)_minmax\(0,1fr\)_120px\]/);
  assert.match(toolbar, /lg:grid-cols-\[minmax\(0,1fr\)_120px\]/);
  assert.match(toolbar, /data-testid="cms-content-status-row"/);
  assert.ok(toolbar.indexOf('data-testid="cms-content-filter-row"') < toolbar.indexOf('data-testid="cms-content-status-row"'));
  assert.match(toolbar, /onClick=\{applyFilters\}/);
  assert.match(toolbar, /if \(isPending\) return/);
  assert.match(toolbar, /function submitSearch\(event: FormEvent<HTMLFormElement>\) \{\s*event.preventDefault\(\)/);
  assert.match(toolbar, /aria-label="Content publication status"/);
  assert.doesNotMatch(toolbar, /Clear filters|clearFilters|overflow-x-auto|overflow-x-scroll/);
  assert.match(faq, /faqSearchOnly/);
  assert.doesNotMatch(faq, /categories=|category=|listAdminCmsFaqCategories/);
});

test("Content landing aggregates distinct published snapshots from every supported CMS market", () => {
  const cms = readFileSync("src/services/cmsContentService.ts", "utf8");
  const helper = cms.slice(
    cms.indexOf("export async function getCmsContentMarketOverview"),
    cms.indexOf("export async function getCmsContentScopeSummary"),
  );
  const homepage = readFileSync("src/services/homepageCmsService.ts", "utf8");
  assert.match(homepage, /homepageCmsMarkets = HOMEPAGE_REFRESH_MARKET_CODES/);
  assert.match(helper, /normalizedMarkets = \[\.\.\.new Set\(markets\)\]/);
  assert.match(helper, /cmsContentScope\.count\(\{/);
  assert.match(helper, /cmsContentItem\.count\(\{/);
  assert.match(helper, /status: "PUBLISHED"/);
  assert.match(helper, /publishedMarket: \{ in: normalizedMarkets \}/);
  assert.match(helper, /publishedLocale: parsedLocale\.data/);
  assert.match(helper, /publishedPayload: \{ not: Prisma\.DbNull \}/);
  assert.match(helper, /needsSetup: scopeCount < normalizedMarkets\.length/);
  assert.match(contentPage, /Some homepage content markets need CMS setup/);
  assert.doesNotMatch(contentPage, /getCmsContentScopeSummary\("HOMEPAGE_DESTINATION", "US"/);
  assert.doesNotMatch(contentPage, /getCmsContentScopeSummary\("FLIGHT_ROUTE", "US"/);
  assert.match(contentPage, /getCmsContentScopeSummary\("HOTEL_DESTINATION", "GLOBAL"/);
  assert.match(contentPage, /getCmsContentScopeSummary\("FAQ", faqCmsScope\.market, faqCmsScope\.locale\)/);
  assert.match(contentPage, />Published records<\/span>/);
});


test("homepage CMS controls share the public personal-details border and focus treatment", () => {
  const profile = readFileSync("src/components/dashboard/DashboardGrid.tsx", "utf8");
  const editor = readFileSync("src/components/admin/HomepageCmsEditor.tsx", "utf8");
  const control = editor.match(/const editorControlClass = "([^"]+)";/)?.[1];
  const selector = readFileSync("src/components/admin/AdminDirectorySelect.tsx", "utf8");
  const marketControl = selector.match(/const fieldClass = "([^"]+)";/)?.[1];
  assert.ok(control, "The homepage CMS should keep one shared control style");
  assert.ok(marketControl, "The custom CMS market field should retain the same control style");

  for (const token of [
    "border border-slate-300",
    "hover:border-slate-400",
    "focus:border-[#004BB8]/40",
    "focus:ring-2",
    "focus:ring-[#004BB8]/15",
  ]) {
    assert.ok(profile.includes(token), `Public personal details must contain ${token}`);
    assert.ok(control.includes(token), `Homepage CMS must match the public treatment: ${token}`);
    assert.ok(marketControl.includes(token), `The CMS market field must match the public treatment: ${token}`);
  }

  assert.doesNotMatch(control, /border-2|border-\[#94A3B8\]|focus:border-\[#6D28D9\]|focus:ring-\[#EDE9FE\]/);
  assert.match(editor, /<AdminInput className=\{editorControlClass\}/);
  assert.match(editor, /<AdminDirectorySelect\s+label="Market"/);
  assert.match(editor, /\s+field\s+attached\s+required\s+disabled=\{pending \|\| archived\}/);
  assert.match(editor, /<AdminTextarea className=\{\`\$\{editorControlClass\}/);
  // Existing compact widths and grouped fields must not be rearranged.
  assert.match(editor, /grid max-w-\[512px\] gap-4 sm:grid-cols-3/);
  assert.match(editor, /className="max-w-\[320px\]"/);
  assert.match(editor, /lg:grid-cols-\[minmax\(0,1fr\)_320px\]/);
});

test("Homepage and flight directories show all records grouped by market then Order", () => {
  const page = readFileSync("src/app/admin/content/homepage/[section]/page.tsx", "utf8");
  const navigation = readFileSync("src/lib/adminContentNavigation.ts", "utf8");

  const records = [
    { market: "NG", sortOrder: 4, key: "lagos-four" },
    { market: "US", sortOrder: 0, key: "new-york" },
    { market: "NG", sortOrder: 0, key: "lagos-zero" },
    { market: "NG", sortOrder: 4, key: "lagos-alpha" },
    { market: "GB", sortOrder: 2, key: "london" },
  ];
  const original = [...records];
  assert.deepEqual(sortHomepageCmsDirectoryItems(records).map((item) => item.key), [
    "lagos-zero", "lagos-alpha", "lagos-four", "london", "new-york",
  ]);
  assert.deepEqual(records, original, "Sorting must not mutate CMS records");

  const service = readFileSync("src/services/cmsContentService.ts", "utf8");
  assert.match(page, /listAdminCmsContentDirectory\(listInput\)/);
  assert.match(service, /listAdminCmsContentDirectory/);
  assert.match(service, /Prisma\.TransactionIsolationLevel\.RepeatableRead/);
  assert.match(service, /await listAdminCmsContent\(pageInput, tx\)/);
  assert.match(service, /while \(nextCursor\)/);
  assert.match(service, /await listAdminCmsContent\(\{ \.\.\.pageInput, cursor: nextCursor \}, tx\)/);
  assert.match(service, /reader \?\? getOptionalPrisma\(\)/);
  assert.match(page, /items: sortHomepageCmsDirectoryItems\(section === "hotel-destinations"/);
  assert.match(page, /filterCmsHotelsByCountry\(listing\.items, country\)/);
  assert.match(page, /: listing\.items\)/);
  assert.match(page, /nextCursor: null/);
  assert.doesNotMatch(page, /Next page|function nextHref|<Link\s/);

  assert.equal(homepageCmsListNavigation("flight-routes", {
    market: "NG", status: "PUBLISHED", q: "Lagos", cursor: "old_cursor",
  }).listHref, "/admin/content/homepage/flight-routes?market=NG&status=PUBLISHED&q=Lagos");
  assert.equal(homepageCmsListNavigation("destinations", {
    market: "GB", cursor: "old_cursor",
  }).listHref, "/admin/content/homepage/destinations?market=GB");
  assert.match(navigation, /params\.delete\("cursor"\)/);
});

test("Homepage and flight drag ordering edits complete market drafts without auto-publishing", () => {
  const page = readFileSync("src/app/admin/content/homepage/[section]/page.tsx", "utf8");
  const list = readFileSync("src/components/admin/HomepageCmsListClient.tsx", "utf8");
  const reorder = readFileSync("src/components/admin/CmsCardReorder.tsx", "utf8");
  const route = readFileSync("src/app/api/admin/content/reorder/route.ts", "utf8");
  const service = readFileSync("src/services/cmsHardeningService.ts", "utf8");

  assert.match(page, /allowedMarket !== "ALL"/);
  assert.match(page, /!status/);
  assert.match(page, /!one\(raw\.q\)\.trim\(\)/);
  assert.match(list, /<CmsCardReorder/);
  assert.match(list, /section !== "hotel-destinations"/);
  assert.match(reorder, /onPointerDown=\{event => onDragStart\(event, id\)\}/);
  assert.match(reorder, /document\.elementFromPoint/);
  assert.match(reorder, /onPointerMove=\{onDragMove\}/);
  assert.match(reorder, /window\.scrollBy\(0, step\)/);
  assert.match(reorder, /window\.requestAnimationFrame\(autoScrollWhileDragging\)/);
  assert.match(reorder, /window\.cancelAnimationFrame\(scrollFrame\.current\)/);
  assert.match(reorder, /onPointerCancel=\{stopDragging\}/);
  assert.match(reorder, /onKeyDown=\{event => onHandleKeys\(event, id\)\}/);
  assert.match(reorder, /event\.key === "ArrowUp" \|\| event\.key === "ArrowDown"/);
  assert.match(reorder, /Save draft order/);
  assert.match(reorder, /row\.status !== "ARCHIVED"/);
  assert.match(reorder, /router\.refresh\(\)/);
  assert.match(route, /requireAdminApiSession\(\)/);
  assert.match(route, /reorderCmsDraftCards\(body/);
  assert.match(service, /cmsCardReorderSchema/);
  assert.match(service, /z\.enum\(\["HOMEPAGE_DESTINATION", "FLIGHT_ROUTE"\]\)/);
  assert.match(service, /status: \{ not: "ARCHIVED" \}/);
  assert.match(service, /current\.length !== input\.items\.length/);
  assert.match(service, /SELECT "id" FROM "CmsContentItem"/);
  assert.match(service, /ORDER BY "id"\s+FOR UPDATE/);
  assert.match(service, /Lock EVERY participating row/);
  assert.match(service, /byId\.get\(id\)\?\.version !== version/);
  assert.match(service, /Prisma\.TransactionIsolationLevel\.Serializable/);
  assert.match(service, /action: "ORDER_NORMALIZED"/);
  assert.match(service, /CMS_DRAFT_CARDS_REORDERED/);
  const reorderSection = service.slice(service.indexOf("export async function reorderCmsDraftCards"), service.indexOf("export async function setCmsLegacyFallbackRetired"));
  assert.doesNotMatch(reorderSection, /publishedSortOrder:\s*nextOrder|publishedPayload:\s*item\.draftPayload/);
  assert.doesNotMatch(reorder, /action:\s*"publish"/);
});


test("all four content directories and editors present one-based Order without migrating CMS records", () => {
  const homepageList = readFileSync("src/components/admin/HomepageCmsListClient.tsx", "utf8");
  const faqList = readFileSync("src/components/admin/FaqCmsListClient.tsx", "utf8");
  const homepageEditor = readFileSync("src/components/admin/HomepageCmsEditor.tsx", "utf8");
  const faqEditor = readFileSync("src/components/admin/FaqCmsEditor.tsx", "utf8");
  const reorder = readFileSync("src/components/admin/CmsCardReorder.tsx", "utf8");
  const homePreview = readFileSync("src/components/admin/HomepageDestinationDraftPreview.tsx", "utf8");
  const otherPreview = readFileSync("src/components/admin/CmsRouteHotelDraftPreview.tsx", "utf8");
  const conversion = readFileSync("src/lib/cmsOrderPresentation.ts", "utf8");
  const backend = readFileSync("src/services/cmsHardeningService.ts", "utf8");

  for (const directory of [homepageList, faqList]) {
    assert.match(directory, /cmsOrderForDisplay\(item\.sortOrder\)/);
  }
  for (const editor of [homepageEditor, faqEditor]) {
    assert.match(editor, /cmsOrderForDisplay\(initialItem\?\.sortOrder \?\? 0\)/);
    assert.match(editor, /sortOrder !== String\(cmsOrderForDisplay\(item\.sortOrder\)\)/);
    assert.match(editor, /sortOrder: cmsOrderForStorage\(sortOrder\)/);
    assert.match(editor, /cmsOrderForDisplay\(body\.item\.sortOrder/);
  }
  assert.match(homepageEditor, /type="number" min=\{1\} max=\{CMS_DISPLAY_ORDER_MAX\}/);
  assert.match(faqEditor, /min=\{1\}/);
  assert.match(faqEditor, /max=\{CMS_DISPLAY_ORDER_MAX\}/);
  assert.match(faqEditor, /Order \{sortOrder \|\| "1"\}/);
  assert.match(reorder, /\{index \+ 1\}<\/span>/);
  assert.match(homePreview, /\{order \|\| "1"\}/);
  assert.match(otherPreview, /\{order \|\| "1"\}/);
  assert.match(conversion, /return storedOrder \+ 1/);
  assert.match(conversion, /return Number\(displayOrder\) - 1/);
  assert.match(backend, /sortOrder: nextOrder/);
});

test("CMS image upload is authenticated, size-limited, durable and draft-only", () => {
  const editor = readFileSync("src/components/admin/HomepageCmsEditor.tsx", "utf8");
  const field = readFileSync("src/components/admin/CmsImageUploadField.tsx", "utf8");
  const post = readFileSync("src/app/api/admin/content/image-upload/route.ts", "utf8");
  const get = readFileSync("src/app/api/cms/images/[filename]/route.ts", "utf8");
  const storage = readFileSync("src/services/cmsImageStorage.ts", "utf8");
  const validation = readFileSync("src/lib/cmsContentValidation.ts", "utf8");

  assert.equal((editor.match(/<CmsImageUploadField/g) ?? []).length, 3);
  assert.match(editor, /<CmsImageUploadField optional/);
  assert.match(editor, /<CmsExpandingTextField label="Image alt text"/);
  assert.match(field, /type="file"/);
  assert.match(field, /accept="image\/jpeg,image\/png,image\/webp"/);
  assert.match(field, /CMS_IMAGE_MAX_BYTES/);
  assert.match(field, /fetch\("\/api\/admin\/content\/image-upload"/);
  assert.match(field, /onChange\(result\.url\)/);
  assert.match(field, /Save your draft, then publish/);

  assert.match(post, /requireAdminApiSession\(\)/);
  assert.match(post, /if \(!isSameOriginRequest\(request\)\)/);
  assert.match(post, /getCmsImageStorageConfig\(\)/);
  assert.match(post, /readLimitedBody\(request\)/);
  assert.match(post, /validateCmsImageFile/);
  assert.match(post, /storeCmsImage\(filename, bytes\)/);
  assert.match(post, /writeAdminAuditLog/);
  assert.match(post, /CMS_IMAGE_UPLOADED/);
  assert.match(post, /if \(!logged\) \{/);
  assert.match(post, /await deleteCmsImage\(filename\)/);
  assert.match(post, /\[cms:image-upload-rollback-failed\]/);
  assert.match(storage, /method: "PUT" \| "GET" \| "DELETE"/);
  assert.match(storage, /method: "DELETE"/);
  assert.doesNotMatch(post, /publishCmsContent|action:\s*"publish"/);

  assert.match(get, /cmsImageContentType\(filename\)/);
  assert.match(get, /loadCmsImage\(filename\)/);
  assert.match(get, /nosniff/);
  assert.match(storage, /CMS_R2_ACCOUNT_ID/);
  assert.match(storage, /CMS_R2_SECRET_ACCESS_KEY/);
  assert.match(storage, /r2\.cloudflarestorage\.com/);
  assert.match(storage, /AWS4-HMAC-SHA256/);
  assert.doesNotMatch(storage, /writeFile|mkdir|public\/images|AWS_SECRET_ACCESS_KEY/);
  assert.match(validation, /cmsImageContentType\(value\.slice\(uploadedPrefix\.length\)\)/);
});
