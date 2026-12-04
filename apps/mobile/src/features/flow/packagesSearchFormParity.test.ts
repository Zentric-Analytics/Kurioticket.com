import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const form = readFileSync("src/features/flow/PackageSearchForm.tsx", "utf8");
const model = readFileSync("src/features/flow/packageSearchModel.ts", "utf8");
const primitives = readFileSync("src/features/flow/FlowPrimitives.tsx", "utf8");
const screen = readFileSync("src/features/flow/ProductScreens.tsx", "utf8");

test("Packages is one owned form with one CTA and no embedded product stack", () => {
  assert.equal((form.match(/label="Search package"/g) ?? []).length, 1);
  assert.doesNotMatch(screen, /<FlightSearchPanel embedded|<HotelSearchPanel embedded|<CarSearchPanel embedded/);
  assert.doesNotMatch(screen, />\s*(Flights|Hotels|Cars)\s*</);
  assert.match(screen, /<PackageSearchForm presentation=\{presentation\}/);
  assert.equal((form.match(/styles\.homeFieldCard, /g) ?? []).length, 3);
  assert.match(form, /homeFieldCard:\{borderWidth:1,borderRadius:13,overflow:"hidden",marginTop:10\}/);
  assert.match(form, /const fieldAppearance = isHome \? "resultsModalCard" : "default"/);
  assert.match(form, /isHome \? styles\.homeFields : \[styles\.fields/);
});

test("compact package selector is a horizontally scrolling accessible selection group", () => {
  assert.match(form, /accessibilityRole="radiogroup"/);
  assert.match(form, /<ScrollView horizontal showsHorizontalScrollIndicator=\{false\}/);
  assert.match(form, /accessibilityRole="radio" accessibilityState=\{\{ checked: selected, selected \}\}/);
  assert.match(form, /borderBottomColor/);
  assert.match(form, /presentation === "home" && styles\.homeRail/);
  assert.match(form, /presentation === "home" && styles\.homeMode/);
  assert.match(form, /homeRail:\{borderBottomWidth:0\},homeMode:\{height:50,borderBottomWidth:0\}/);
  assert.match(form, /homeModeText:\{fontSize:14,lineHeight:20\}/);
  assert.match(form, /presentation === "home" && \{ color: selected \? ft\.colors\.textPrimary : ft\.colors\.textSecondary, fontWeight: selected \? "700" : "400" \}/);
});

test("package fields expose one destination, date and coordinated party definition", () => {
  assert.equal((form.match(/label="Destination"/g) ?? []).length, 1);
  assert.equal((form.match(/label="Travel dates"/g) ?? []).length, 1);
  assert.match(form, /"Travelers & Rooms"/);
  assert.doesNotMatch(form, /Round-trip|One way-trip|Multi-city trip|packages\/results/);
  assert.match(form, /pathname: "\/package-results"/);
});

test("package origin uses the shared default service without replacing user-controlled state", () => {
  assert.match(form, /import \{ fetchHomepageDefaultOrigin \} from "\.\.\/home\/homepageDefaultOrigin"/);
  assert.match(form, /void fetchHomepageDefaultOrigin\(\)\.then\(airport =>/);
  assert.match(form, /const origin = `\$\{airport\.city\} \(\$\{airport\.code\}\)`/);
  assert.match(form, /return \{ \.\.\.current, origin, originCode: airport\.code \}/);
  assert.match(form, /if \(!active \|\| !airport \|\| userControlsOrigin\.current\) return/);
  assert.match(form, /if \(current\.origin\.trim\(\) \|\| current\.originCode\.trim\(\) \|\| userControlsOrigin\.current\) return current/);
  assert.match(form, /onPress=\{\(\) => \{ userControlsOrigin\.current = true; setAirportField\("origin"\); \}\}/);
  assert.match(form, /if \(airportField === "origin"\) userControlsOrigin\.current = true/);
  assert.doesNotMatch(form, /expo-location|react-native-geolocation|ACCESS_(?:FINE|COARSE)_LOCATION/);
  assert.match(form, /value=\{search\.origin \|\| "City or airport"\}/);
});

test("package destination uses the exact empty copy and preserves picker routing", () => {
  const destinationField = form.match(/<CompactSearchField label="Destination"[^\n]+/)?.[0] ?? "";

  assert.match(destinationField, /value=\{search\.destination \|\| "Where to\?"\}/);
  assert.doesNotMatch(destinationField, /Select destination/);
  assert.match(destinationField, /muted=\{!search\.destination\}/);
  assert.match(destinationField, /included\.flight \? setAirportField\("destination"\) : setHotelDestinationOpen\(true\)/);
});

test("package origin remains limited to modes that include flights", () => {
  assert.match(form, /\{included\.flight \? <View style=\{styles\.originBoundary\}>[\s\S]*?<CompactSearchField label="Origin"[\s\S]*?<Pressable[\s\S]*?<\/View> : null\}/);
});

test("flight package routes expose one accessible, unclipped swap control", () => {
  const flightRoute = form.match(/\{included\.flight \? <View style=\{styles\.originBoundary\}>[\s\S]*?<\/View> : null\}/)?.[0] ?? "";

  assert.equal((form.match(/accessibilityLabel="Swap origin and destination"/g) ?? []).length, 1);
  assert.match(flightRoute, /accessibilityRole="button" accessibilityLabel="Swap origin and destination"/);
  assert.match(flightRoute, /<ArrowRightLeft accessible=\{false\}/);
  assert.match(form, /swapTarget:\{position:"absolute",left:"50%",bottom:-22,transform:\[\{translateX:-22\}\],width:44,height:44/);
  assert.doesNotMatch(form.match(/swapTarget:\{[^}]+\}/)?.[0] ?? "", /right:12/);
  assert.match(form, /swapCircle:\{width:36,height:36,borderRadius:18/);
  assert.match(form, /originBoundary:\{position:"relative"/);
  assert.doesNotMatch(form, /fields:\{[^}]*overflow:"hidden"/);
});

test("swapping takes ownership of origin before updating package route state", () => {
  const handler = form.match(/const swapAirports = \(\) => \{[\s\S]*?\n  \};/)?.[0] ?? "";

  assert.match(handler, /userControlsOrigin\.current = true;\s*setSearch\(current => swapPackageAirports\(current\)\)/);
});

test("package traveler summary derives from committed party state with singular grammar", () => {
  assert.match(form, /const travelerCount = search\.adults \+ search\.children \+ search\.infants/);
  assert.match(form, /travelerCount === 1 \? "traveler" : "travelers"/);
  assert.doesNotMatch(form, /2 travelers/);
});

test("package party draft copies committed state when the sheet opens", () => {
  assert.match(form, /useState\(search\)/);
  assert.match(form, /if \(visible\) setDraft\(search\)/);
  assert.doesNotMatch(form, /setDraft\(createPackageSearch/);
});


test("Packages shares the compact search field presentation", () => {
  assert.match(form, /import \{ CompactSearchField, PickerSheetHeader, PrimaryButton \} from "\.\/FlowPrimitives"/);
  assert.equal((form.match(/<CompactSearchField /g) ?? []).length, 4);
  assert.doesNotMatch(form, /function CompactField/);
  assert.match(primitives, /export function CompactSearchField/);
});

test("Package form hides car-time presentation while retaining times in canonical Package context", () => {
  assert.doesNotMatch(form, /label="Pick-up \/ Return time"|rentalTimesSummary|CarTimeRangeSheet|timesOpen|setTimesOpen/);
  assert.match(form, /params: \{ \.\.\.packageRouteParams\(search\), submissionId: randomUUID\(\) \}/);
  assert.match(model, /carPickupTime: search\.carPickupTime/);
  assert.match(model, /carReturnTime: search\.carReturnTime/);
});

test("package suggestion presentation preserves shared destination architecture and linkage", () => {
  assert.match(form, /<AirportSheet[\s\S]*?mode=\{search\.mode\}/);
  assert.match(form, /suggestionIcons=\{PACKAGE_SUGGESTION_ICONS\[search\.mode\]\}/);
  assert.match(form, /useRetainedPickerContext\(visible,\{title,mode\}\)/);
  assert.match(form, /PACKAGE_SUGGESTION_ICONS\[context\.mode\]/);
  assert.doesNotMatch(form, /CarLocationSheet/);
  assert.match(form, /applyPackageDestination\(current, destination\)/);
});
