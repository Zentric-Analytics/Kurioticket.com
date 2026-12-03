import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync("src/features/search/ApprovedResultsScreen.tsx", "utf8");

test("native Hotel sort owns local state and resets only for a new Hotel search", () => {
  assert.match(source, /const \[hotelSort, setHotelSort\] = useState<HotelSortMode>\(defaultHotelSort\)/);
  const resetEffect = source.slice(source.indexOf("if (flightResults || !plan.plan?.key) return"), source.indexOf("useFocusEffect", source.indexOf("if (flightResults || !plan.plan?.key) return")));
  assert.match(resetEffect, /previousHotelSearchKey\.current !== plan\.plan\.key[\s\S]*setHotelSort\(defaultHotelSort\)/);
});

test("filtered Hotel results use selected sort without provider refresh", () => {
  const derivation = source.slice(source.indexOf("const synchronousFilteredHotels"), source.indexOf("const flightHighlights"));
  assert.match(derivation, /filterHotels\(results as HotelResult\[\], hotelFilters, hotelFilterEvaluation\)/);
  assert.match(derivation, /sortHotelsForResults\(filteredHotelResults, hotelSort, currencyState\?\.rates\)/);
  assert.doesNotMatch(derivation, /travelApi|load\(/);
});

test("Cheapest badge follows the actual lowest comparable filtered price, not list position", () => {
  assert.match(source, /getLowestPricedHotelId\(filteredHotelResults, currencyState\?\.rates\)/);
  assert.match(source, /showCheapestBadge=\{item\.id === cheapestHotelId\}/);
  assert.doesNotMatch(source, /HOTEL_RESULTS_PAGE_SIZE \+ i === 0/);
});

test("priced Hotel results wait for currency context before exposing their initial order", () => {
  assert.match(source, /const hotelCurrencyPending = product === "hotel"[\s\S]*some\(hasHotelPrice\)[\s\S]*!currencyState/);
  assert.match(source, /if \(status === "loading" \|\| hotelCurrencyPending\) return <NativeBrandedSearchLoading product=\{product\} includeTopInset=\{false\} \/>/);
});

test("changed Sort Apply updates ordering state and resets scroll position without network work", () => {
  const sheet = source.slice(source.indexOf("<HotelResultsQuickFilterSheet"), source.indexOf("/> : null", source.indexOf("<HotelResultsQuickFilterSheet")));
  assert.match(sheet, /sort=\{hotelSort\}/);
  assert.match(sheet, /onSortChange=\{\(next\) => \{ if\(next===hotelSort\)return;journeyEvents\.workflowDecision\("SEARCH_SORT_CHANGED", resultsRequestId, "\/hotel-results", \{ sortMode: normalizeJourneySortMode\(next\), sortChoice: normalizeJourneySortChoice\(next\) \}\);setHotelSort\(next\);startHotelResultsTransition\(\); \}\}/);
  const sortAction = sheet.slice(sheet.indexOf("onSortChange="), sheet.indexOf("onChange="));
  assert.doesNotMatch(sortAction, /setHotelPage|setHotelFilters|travelApi|retry|setResults/);
  assert.match(sheet, /onRetryOptions=\{hotelOptionsState\.retry\}/);
  const transition = source.slice(source.indexOf("const startHotelResultsTransition"), source.indexOf("const transitionHotelFilters"));
  assert.doesNotMatch(transition, /setHotelPage/);
  assert.match(transition, /scrollToHotelResultsBeginning\(animated\)/);
});
