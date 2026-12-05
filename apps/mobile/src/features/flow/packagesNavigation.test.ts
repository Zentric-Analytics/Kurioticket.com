import * as assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const source = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

test("home exposes the canonical Packages identity and route in product order", () => {
  const home = source("src/features/flow/HomeFlowScreen.tsx");
  const flights = home.indexOf('{ id: "flights", label: "Flights"');
  const hotels = home.indexOf('{ id: "hotels", label: "Hotels"');
  const cars = home.indexOf('{ id: "cars", label: "Cars"');
  const packages = home.indexOf('{ id: "packages", label: "Packages", route: "/packages", icon: "packages" }');

  assert.ok(flights < hotels && hotels < cars && cars < packages);
  assert.doesNotMatch(home, /label: "Deals"/);
  assert.match(home, /accessibilityRole="tab"/);
  assert.match(home, /accessibilityLabel=\{product\.label\}/);
  assert.match(home, /packages: availability\.deals/);
});

test("Packages icon composes the configurable, decorative canonical mark", () => {
  const icon = source("src/features/flow/PackagesIcon.tsx");

  assert.match(icon, /export function PackagesIcon/);
  assert.match(icon, /Building2/);
  assert.match(icon, /Plane/);
  assert.match(icon, /CarFront/);
  assert.match(icon, /size = 24/);
  assert.match(icon, /color = "#071A48"/);
  assert.match(icon, /rotate: "-12deg"/);
  assert.match(icon, /size \* 0\.68/);
  assert.match(icon, /size \* 0\.58/);
  assert.match(icon, /size \* 0\.5/);
  assert.match(icon, /accessibilityElementsHidden/);
  assert.match(icon, /importantForAccessibility="no-hide-descendants"/);
  assert.doesNotMatch(icon, /\bTag\b|name="deal"/);
});

test("customer and legacy routes share the existing package screen", () => {
  const dealsRoute = source("app/deals.tsx");
  const packagesRoute = source("app/packages.tsx");

  assert.equal(packagesRoute, dealsRoute);
  assert.match(packagesRoute, /DealsScreen as default/);
});

test("package submit has a real canonical results route", () => {
  const form = source("src/features/flow/PackageSearchForm.tsx");
  const route = source("app/package-results.tsx");
  const results = source("src/features/flow/PackageResultsScreen.tsx");
  assert.match(form, /pathname: "\/package-results"/);
  assert.doesNotMatch(form, /pathname: "\/(?:car|hotel|flight)-results"/);
  assert.match(route, /PackageResultsScreen/);
  assert.match(results, /travelApi\.searchPackages/);
  assert.match(results, /value\.components\[stage\]/);
});

test("package destination uses customer-facing copy while preserving internal models", () => {
  const products = source("src/features/flow/ProductScreens.tsx");

  assert.match(products, /title="Packages"/);
  assert.match(products, /Checking package availability…/);
  assert.match(products, /Packages are temporarily unavailable/);
  assert.doesNotMatch(products, /title="Deals"|Checking Deals availability|Deals are temporarily unavailable/);
  assert.match(products, /export function DealsScreen/);
  assert.match(products, /type PackageMode/);
  assert.match(products, /availability\.deals/);
});

test("native package review requires a selection for every included component", () => {
  const results = source("src/features/flow/PackageResultsScreen.tsx");
  const offers = source("src/features/flow/PackageOfferPicker.tsx");
  assert.match(results, /<PackageOfferPicker[^\n]*products=\{visibleProducts\} loadStage=\{loadStage\}/);
  assert.match(results, /journey: "staged", stage/);
  assert.match(offers, /products\.every\(item => selections\[item\]\)/);
  assert.match(offers, /Review your package/);
  assert.match(offers, /results\.slice\(0, limit\)/);
  assert.match(offers, /requestId: component\.requestId/);
  assert.match(offers, /operationalRequestId: requestId/);
  assert.match(results, /rememberSearch\(value\.components\[stage\]\?\.requestId, consentContext\)/);
  assert.match(offers, /result\.providerHandoffAvailable === true/);
  assert.match(offers, /result\.legs[\s\S]*?leg\.departureTime[\s\S]*?leg\.arrivalTime[\s\S]*?leg\.stops/);
});

test("native Package selection keeps exact component attribution and staging admission", () => {
  const offers = source("src/features/flow/PackageOfferPicker.tsx");
  assert.match(offers, /journeyEvents\.offerSelected\(component\.requestId, carOffer\?\.id \?\? result\.id,\s*carOffer\?\.bookingProviderName \?\? \("provider" in result \? result\.provider : undefined\), "\/package-results"\)/);
  assert.match(offers, /stagingHandoff: hasStagingHandoff\(currentProduct, result, component\)/);
  assert.match(offers, /admission\?\.resultId === result\.id && admission\.rateId === rateId/);
  assert.match(offers, /await travelApi\.recordCarHandoff\(result\.id, offer\.id, options\);\s*if \(accepted\?\.accepted\) url = accepted\.url;/);
});
