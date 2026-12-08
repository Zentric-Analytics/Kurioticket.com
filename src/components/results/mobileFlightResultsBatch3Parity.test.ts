import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const card = readFileSync(new URL("./MobileFlightCard.tsx", import.meta.url), "utf8");
const desktopCard = readFileSync(new URL("./FlightCard.tsx", import.meta.url), "utf8");
const results = readFileSync(new URL("./FlightResultsClient.tsx", import.meta.url), "utf8");
const state = readFileSync(new URL("./MobileFlightResultsState.tsx", import.meta.url), "utf8");
const loading = readFileSync(new URL("../layout/BrandedLoading.tsx", import.meta.url), "utf8");
const resultsLoadingTransition = readFileSync(new URL("../layout/SearchResultsLoadingTransition.tsx", import.meta.url), "utf8");

test("mobile card uses native geometry and one whole-card details target", () => {
  assert.match(card, /rounded-2xl[^\n]*px-3 py-\[9px\]/);
  assert.match(card, /data-mobile-flight-card/);
  assert.match(card, /Opens Kurioticket flight details/);
  assert.equal((card.match(/<Link data-mobile-flight-card/g) ?? []).length, 1);
  assert.match(card, /<Link data-mobile-flight-card[^\n]*href=\{detailsHref\}[^\n]*onNavigate=\{onNavigate\}>\{content\}<\/Link>/);
  assert.match(desktopCard, /onNavigate=\{onDetailsNavigate\}/);
  assert.match(desktopCard, /const destination = detailsNavigationHref\(resolvedDetailsHref\);\s*if \(destination === resolvedDetailsHref\) return;\s*event\.preventDefault\(\);\s*router\.push\(destination\)/);
  assert.match(card, /active:scale-\[0\.995\][^\n]*active:opacity-90/);
  assert.match(desktopCard, /relative hidden w-full[^\n]*sm:block/);
});

test("mobile identity, journeys, badges, and track match native hierarchy", () => {
  assert.match(card, /flight\.airlineName[\s\S]*flight\.flightNumber[\s\S]*operator\.text/);
  assert.match(card, /Operated by|Includes flight operated by/);
  for (const label of ["Best value", "Cheapest", "Fastest", "OUTBOUND", "RETURN", "FLIGHT "]) assert.match(card, new RegExp(label));
  assert.doesNotMatch(card, /Award|Zap|Tag/);
  assert.match(card, /h-\[7px\][\s\S]*h-\[1\.5px\] flex-1 bg-slate-300[\s\S]*<PlaneTakeoff[\s\S]*h-\[1\.5px\] flex-1 bg-slate-300[\s\S]*h-\[7px\]/);
  assert.match(card, /grid-cols-\[72px_minmax\(46px,1fr\)_72px\]/);
  assert.doesNotMatch(card, /ml-\[46px\]/);
  assert.doesNotMatch(card, /formatLayover|layoverSummaryTemplate|Layover:/);
});

test("mobile metadata and commercial action use native copy and order", () => {
  const baggage = card.indexOf('label={t("baggage")}');
  const cabin = card.indexOf('label={t("cabin")}');
  const fare = card.indexOf('label={t("fareRules")}');
  assert.ok(baggage >= 0 && baggage < cabin && cabin < fare);
  assert.match(card, /Review policy/);
  assert.match(card, /Review fare/);
  assert.match(card, /"Review"/);
  assert.match(card, /View deals/);
  assert.match(card, /ChevronRight/);
  assert.doesNotMatch(card, /View Flight|viewFlight/);
});

test("guided package flights expose the selection action on mobile", () => {
  assert.match(desktopCard, /<MobileFlightCard[\s\S]*?actionLabel=\{actionLabel\}[\s\S]*?actionAriaLabel=\{actionAriaLabel\}/);
  assert.match(card, /actionLabel \?\? "View deals"/);
  assert.match(card, /priceContext\}\. \$\{actionLabel/);
});

test("standalone mobile loading uses the quiet branded status presentation", () => {
  const preparing = results.indexOf("if (resultsUiPreparing) {");
  const guided = results.indexOf("if (guidedMode) return (", preparing);
  const loadingBranch = results.slice(preparing, guided);
  assert.match(loadingBranch, /<SearchResultsLoadingTransition[\s\S]*searchType="flight"/);
  assert.match(loadingBranch, /active=\{resultsUiPreparing\}/);
  assert.doesNotMatch(loadingBranch, /accessibleProgress/);
  assert.match(resultsLoadingTransition, /showProgress=\{false\}/);
  assert.match(resultsLoadingTransition, /searchType=\{searchType\}/);
  assert.match(loading, /searchLoadingPresentation\(searchType, locale\)/);
  assert.match(loading, /role=\{accessibleProgress \? "progressbar" : "status"\}/);
  assert.match(loading, /motion-reduce:animate-none/);
});

test("mobile terminal states are distinct and expose working actions", () => {
  for (const copy of ["No flights match your filters", "Try adjusting or clearing your filters.", "Clear filters", "Adjust filters", "Couldn't load flights", "Something went wrong while loading your results.", "Try again", "Edit search", "No flights found", "We couldn't find flights for this search."]) assert.match(state, new RegExp(copy.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.match(results, /kind="error" onPrimary=\{retryMainInventorySearch\}/);
  assert.match(results, /kind="empty"/);
  assert.match(results, /kind="filtered" onPrimary=\{clearFlightFilters\}/);
  assert.match(results, /openMobileFiltersDrawer\(\)/);
  assert.match(state, /min-h-\[210px\]/);
  assert.match(state, /aria-live="polite"/);
});

test("mobile list renders every sorted result without pagination", () => {
  assert.match(results, /data-mobile-continuous-flight-results/);
  assert.match(results, /items=\{sortedResults\}/);
  assert.doesNotMatch(results, /FlightResultsPagination|resultsDisplayRange|FLIGHT_RESULTS_PAGE_SIZE|data-flight-results-transition-cover/);
  assert.doesNotMatch(results, /FlightResultsPagination|resultsDisplayRange|FLIGHT_RESULTS_PAGE_SIZE|data-flight-results-transition-cover/);
  assert.doesNotMatch(results, /FlightResultsPagination|resultsDisplayRange|FLIGHT_RESULTS_PAGE_SIZE|data-flight-results-transition-cover/);
  assert.doesNotMatch(results, /data-flight-results-transition-cover[\s\S]{0,220}hidden[\s\S]{0,120}sm:block/);
  assert.match(results, /aria-label="Back to top"/);
  assert.match(results, /<Footer variant="brand-legal-only" \/>/);
  const mobileList = results.slice(results.indexOf("data-mobile-continuous-flight-results"), results.indexOf("ref={paginationListRef}"));
  assert.match(mobileList, /items=\{sortedResults\}/);
});

test("Batch 1 and Batch 2 surfaces remain before the card list", () => {
  const nearby = results.indexOf('data-nearby-fare-presentation="mobile"');
  const shortcuts = results.indexOf("data-flight-mobile-results-shortcuts");
  const alert = results.indexOf("<FlightPriceAlertControl");
  const count = results.indexOf("formatMobileFlightResultsFound");
  const list = results.indexOf("data-mobile-continuous-flight-results");
  assert.ok(shortcuts >= 0 && shortcuts < nearby && nearby < alert && alert < count && count < list);
});
