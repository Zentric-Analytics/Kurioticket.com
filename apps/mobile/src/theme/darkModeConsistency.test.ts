import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path: string) => readFileSync(path, "utf8");

test("flow theme maps app dark preference to full-screen semantic colors", () => {
  const theme = read("src/features/flow/flowStyles.ts") + read("src/features/flow/flowThemeColors.ts");
  assert.match(theme, /useAppTheme/);
  assert.match(theme, /page: theme\.background/);
  assert.match(theme, /card: theme\.surface/);
  assert.match(theme, /input: theme\.dark \? "#17243A" : flowColors\.white/);
  assert.match(theme, /text: theme\.textPrimary/);
  assert.match(theme, /secondaryText: theme\.muted/);
  assert.match(theme, /placeholder: theme\.muted/);
  assert.match(theme, /overlay: theme\.dark \? "#020617AA" : "#071A4866"/);
});

test("Home, Trips, Explore, and Profile use theme-aware screen and card surfaces", () => {
  const home = read("src/features/flow/HomeFlowScreen.tsx");
  const trips = read("src/features/flow/TabScreens.tsx");
  const explore = read("src/features/explore/ExploreScreen.tsx");
  const profile = read("src/features/profile/ProfileScreen.tsx");
  assert.match(home, /useFlowTheme/);
  assert.match(home, /ft\.styles\.safe/);
  assert.match(home, /ft\.colors\.card/);
  assert.match(trips, /useFlowTheme/);
  assert.match(trips, /ft\.styles\.safe/);
  assert.match(trips, /ft\.styles\.card/);
  assert.match(explore, /useAppTheme/);
  assert.match(explore, /backgroundColor: theme\.background/);
  assert.match(explore, /backgroundColor: theme\.surface/);
  assert.match(explore, /borderColor: theme\.border/);
  assert.match(explore, /color: theme\.textPrimary/);
  assert.match(explore, /color: theme\.textSecondary/);
  assert.match(explore, /color=\{theme\.icon\}/);
  assert.match(explore, /placeholderTextColor=\{theme\.textMuted\}/);
  assert.match(profile, /theme\.background/);
  assert.match(profile, /theme\.surface/);
});

test("Explore destination details and invalid state use semantic theme colors", () => {
  const details = read("src/features/explore/DestinationDetailsScreen.tsx");
  assert.match(details, /useAppTheme/);
  assert.match(details, /backgroundColor: theme\.background/);
  assert.match(details, /backgroundColor: theme\.surface/);
  assert.match(details, /borderBottomColor: theme\.border/);
  assert.match(details, /color: theme\.textPrimary/);
  assert.match(details, /color: theme\.textSecondary/);
  assert.match(details, /color=\{theme\.icon\}/);
  assert.doesNotMatch(details, /const (?:NAVY|MUTED|BORDER) =/);
  assert.doesNotMatch(details, /backgroundColor: (?:"white"|"#FAFBFF"|"#E7ECF5")/);
});

test("Explore region browse, search results, and invalid state use semantic theme colors", () => {
  const region = read("src/features/explore/ExploreRegionScreen.tsx");
  assert.match(region, /useAppTheme/);
  assert.match(region, /backgroundColor: theme\.background/);
  assert.match(region, /backgroundColor: theme\.surface/);
  assert.match(region, /borderColor: theme\.border/);
  assert.match(region, /color: theme\.textPrimary/);
  assert.match(region, /color: theme\.textSecondary/);
  assert.match(region, /color: theme\.textMuted/);
  assert.match(region, /color=\{theme\.icon\}/);
  assert.match(region, /placeholderTextColor=\{theme\.textMuted\}/);
  assert.match(region, /theme\.dark && s\.darkShadow/);
  assert.doesNotMatch(region, /const (?:NAVY|MUTED|BORDER) =/);
  assert.doesNotMatch(region, /backgroundColor: (?:"white"|"#FAFBFF"|"#E7ECF5")/);
});

test("flight details themes every booking surface without changing its route or layout", () => {
  const route = read("app/flight-details.tsx");
  const results = read("src/features/search/ApprovedResultsScreen.tsx");
  const details = read("src/features/search/NativeFlightDetails.tsx");
  const searchUi = read("src/features/search/SearchUi.tsx");

  assert.match(route, /ApprovedDetailScreen product="flight"/);
  assert.match(results, /openFlightDetails\(\(\) => buildFlightDetailParams/);
  assert.match(details, /useAppTheme/);
  assert.match(details, /backgroundColor:\s*theme\.background/);
  assert.match(details, /backgroundColor:\s*theme\.surface/);
  assert.match(details, /borderColor:\s*theme\.border/);
  assert.match(details, /borderTopColor:\s*theme\.border/);
  assert.match(details, /color:\s*theme\.textPrimary/);
  assert.match(details, /color:\s*theme\.textSecondary/);
  assert.match(searchUi, /name="bell" color=\{theme\.icon\}/);
  assert.match(details, /backgroundColor:theme\.surface/);
  assert.match(searchUi, /backgroundColor: flightResults \? theme\.background : theme\.surface/);
  assert.match(searchUi, /<FlowIcon name="(?:heart|share)" color=\{theme\.icon\}/);
});

test("the active Flight results journey keeps its semantic surface and text hierarchy", () => {
  const results = read("src/features/search/ApprovedResultsScreen.tsx");
  const searchUi = read("src/features/search/SearchUi.tsx");
  const states = read("src/features/search/FlightResultsState.tsx");

  assert.match(results, /const flightResultsLightCanvas = "#F5F7FB"/);
  assert.match(results, /const flightCanvasColor = theme\.dark \? theme\.background : flightResultsLightCanvas/);
  assert.match(results, /const hotelCanvasColor = theme\.dark \? theme\.background : flightResultsLightCanvas/);
  assert.match(results, /s0\.safe, \{ backgroundColor: flightResults \? \(theme\.dark \? flightCanvasColor : flightResultsColors\.surface\) : hotelCanvasColor \}/);
  assert.match(results, /<HotelResultsHeader[^>]*backgroundColor=\{hotelCanvasColor\}/);
  assert.match(results, /s0\.resultsScroll, \{ backgroundColor: hotelCanvasColor \}/);
  assert.match(results, /s0\.hotelFilterSectionHeader, \{ backgroundColor: hotelCanvasColor \}/);
  assert.match(results, /<FlightResultsHeader[\s\S]*?backgroundColor=\{theme\.dark \? flightCanvasColor : flightResultsColors\.surface\}[\s\S]*?filterRail=\{filterRail\}/); assert.match(results, /s0\.flightHeaderFilterRail[\s\S]*?borderBottomColor: theme\.dark \? theme\.border : "#D8E1EC"/);
  assert.match(results, /s0\.card,[\s\S]*backgroundColor: theme\.surface/);
  assert.match(results, /s0\.airlineName, \{ color: theme\.textPrimary \}/);
  assert.match(results, /const flightSupportText = \{\s*light: "#64748B",\s*dark: "#B8C3D8"/);
  assert.match(results, /s0\.operatingCarrierText, \{ color: supportTextColor \}/);
  assert.match(results, /s0\.time, \{ color: theme\.textPrimary \}/);
  assert.match(results, /s0\.flightMetadataLabel, \{ color: metadataTextColor \}/);
  assert.match(results, /borderTopColor: theme\.dark \? theme\.border : flightResultsColors\.cardDivider/);
  assert.match(results, /<FlightPriceAlert/);
  assert.match(read("src/features/search/HotelPriceAlert.tsx"), /backgroundColor: theme\.priceAlertSurface, borderColor: theme\.priceAlertBorder/);
  assert.match(read("src/theme/AppTheme.tsx"), /priceAlertBorder:/);
  assert.match(read("src/theme/AppTheme.tsx"), /priceAlertAccent:/);
  const sortSheet = read("src/features/search/FlightSortSheet.tsx");
  const shell = read("src/features/search/FlightResultsSheetShell.tsx");
  assert.match(shell, /FLIGHT_RESULTS_LIGHT_CANVAS = "#F5F7FB"/);
  assert.match(shell, /FLIGHT_FILTER_LIGHT_CANVAS = "#F2F4F8"/);
  assert.match(shell, /FLIGHT_FILTER_LIGHT_OUTLINE = "#D8DEE8"/);
  assert.match(shell, /const flightFilterCanvas = theme\.dark \? theme\.background : FLIGHT_FILTER_LIGHT_CANVAS/);
  assert.match(shell, /const sheetBackground = usesFlightFilterCanvas \? flightFilterCanvas : theme\.background/);
  assert.match(sortSheet, /color: theme\.textPrimary/);
  assert.match(sortSheet, /color: theme\.textSecondary/);
  assert.doesNotMatch(sortSheet, /#142B55|#F7FAFF/);
  assert.match(searchUi, /backgroundColor: flightResults \? theme\.background : theme\.surface/);
  assert.match(searchUi, /backgroundColor: theme\.surface/);
  assert.match(searchUi, /theme\.dark \? "#142B55" : flightResultsColors\.dateSelectedSurface/);
  assert.match(searchUi, /nearbyDateInsightText, \{ color: theme\.textSecondary, fontFamily: appFonts\.semibold \}/);
  assert.match(states, /backgroundColor: theme\.surface/);
  assert.match(states, /color: theme\.textPrimary/);
  assert.match(states, /color: theme\.textSecondary/);
});

test("Flight filters, slider, and inline edit sheet have no implicit light text or surface", () => {
  const filter = read("src/features/search/FlightFilterSheet.tsx");
  const slider = read("src/features/search/FlightRangeSlider.tsx");
  const edit = read("src/features/search/FlightEditSearchModal.tsx");

  assert.match(filter, /s\.sectionTitle,[\s\S]*?\{color:theme\.textPrimary\}/);
  assert.match(filter, /s\.control,\{color:theme\.textPrimary\}/);
  assert.match(filter, /s\.subhead,[\s\S]*?\{color:theme\.textPrimary\}/);
  assert.match(filter, /s\.rowText,[\s\S]*?theme\.textPrimary/);
  assert.match(filter, /s\.rowInsight,\{color:theme\.textSecondary\}/);
  assert.match(filter, /<FlightResultsSheetShell/);
  assert.match(filter, /const filterOutline=theme\.border/);
  assert.match(filter, /selected\?ui\.blue:filterOutline/);
  assert.match(slider, /backgroundColor: theme\.border/);
  assert.match(slider, /borderColor: theme\.surface/);
  assert.match(edit, /useFlowTheme/);
  assert.match(edit, /const resultsCanvas = ft\.theme\.dark \? ft\.colors\.page : FLIGHT_RESULTS_LIGHT_CANVAS/);
  assert.match(edit, /backgroundColor: resultsCanvas/);
  assert.doesNotMatch(edit, /borderBottomColor: ft\.colors\.border/);
  assert.match(edit, /color=\{ft\.colors\.icon\}/);
});

test("product search panels and picker sheets have theme-aware inputs, placeholders, and modals", () => {
  for (const file of ["FlightSearchPanel.tsx", "HotelSearchPanel.tsx", "CarSearchPanel.tsx"]) {
    const source = read(`src/features/flow/${file}`);
    assert.match(source, /useFlowTheme/);
  }
  const primitives = read("src/features/flow/FlowPrimitives.tsx");
  assert.match(primitives, /backgroundColor: ft\.colors\.input/);
  assert.match(primitives, /backgroundColor: ft\.colors\.surface/);
  assert.match(primitives, /borderBottomColor: ft\.colors\.border/);
});

test("navigation, status bar, persistence, and light-mode tokens stay connected", () => {
  const root = read("app/_layout.tsx");
  const tabs = read("src/features/tabs/KurioticketTabBar.tsx");
  const provider = read("src/theme/AppTheme.tsx");
  const storage = read("src/storage/preferenceStorage.ts");
  assert.match(root, /StatusBar style=\{theme\.dark \? "light" : "dark"\}/);
  assert.match(tabs, /useAppTheme/);
  assert.match(tabs, /backgroundColor: theme\.surface/);
  assert.match(provider, /readDarkMode\(\)/);
  assert.match(provider, /writeDarkMode\(enabled\)/);
  assert.match(storage, /DARK_MODE_KEY/);
  assert.match(provider, /lightTheme[\s\S]*background: "#FAFBFF"/);
});
