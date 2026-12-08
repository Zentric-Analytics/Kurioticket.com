import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const results = readFileSync("src/components/results/FlightResultsClient.tsx", "utf8");
const control = readFileSync("src/components/results/FlightPriceAlertControl.tsx", "utf8");
const hotel = readFileSync("src/components/results/HotelPriceAlertControl.tsx", "utf8");

test("Flight Results passes unfiltered provider inventory into its one alert control", () => {
  assert.equal(results.match(/<FlightPriceAlertControl/g)?.length, 1);
  assert.match(results, /<FlightPriceAlertControl query=\{mobileFlightPriceAlertQuery\} results=\{providerResults\} desktopPortalTarget=\{desktopFlightPriceAlertTarget\} searchRequestId=\{priceAlertSearchRequestId\}/);
  assert.match(results, /const priceAlertSearchRequestId = visibleJourneyRequestId && body && mobileFlightPriceAlertQuery\s+&& sameFlightPriceAlertSearch/);
  assert.doesNotMatch(results, /results=\{filtered|results=\{sortedResults/);
});

test("Flight switch opens a target editor without creating an alert", () => {
  assert.match(control, /if \(next\) \{ openEditor\(surface\); return; \}/);
  assert.match(control, /setOpenSurface\(surface\)/);
  assert.match(control, /buildFlightPriceAlertPayload/);
  assert.doesNotMatch(control, /buildAutomaticFlightPriceAlertPayload/);
  assert.match(control, /Save price alert/);
  assert.match(control, /role="dialog"/);
});

test("Flight target editor exposes the approved defaults, bounds, prices and accessible slider", () => {
  assert.match(control, /FLIGHT_ALERT_DEFAULT_DROP_PERCENT/);
  assert.match(control, /min=\{FLIGHT_ALERT_MIN_DROP_PERCENT\} max=\{surface === "mobile" \? HOTEL_ALERT_MAX_DROP_PERCENT : FLIGHT_ALERT_MAX_DROP_PERCENT\} step=\{1\}/);
  assert.match(control, /aria-label="Price drop" aria-valuetext/);
  assert.match(control, />Current price</);
  assert.match(control, />Drops by</);
  assert.match(control, />Target price</);
});

test("Flight target save preserves canonical query and provider currency", () => {
  assert.match(control, /targetPrice: alertTarget,[\s\S]*currency: baseline\.currency,[\s\S]*query: alertQuery/);
  assert.match(control, /selectAutomaticFlightBaseline\(results, searchQuery\.currency\)/);
  assert.match(control, /\{ \.\.\.searchQuery, currency: baseline\.currency \}/);
});

test("Flight target records are preferred while active legacy automatic records remain pausable", () => {
  assert.match(control, /matchingTargetFlightPriceAlert\(alerts, alertQuery\)/);
  assert.match(control, /matchingFlightPriceAlertForControl\(alerts, alertQuery\)/);
  assert.match(control, /patchStatus\(activeAlert, "PAUSED", intent\)/);
  assert.match(control, /preservedPausedTarget/);
});

test("duplicate target creation reconciles authoritative active or paused records", () => {
  assert.match(control, /response\.status === 409 && body\.alert && targetFlightPriceAlertMatchesQuery/);
  assert.match(control, /body\.alert\.status === "PAUSED" \? await patchStatus\(body\.alert, "ACTIVE", intent\) : body\.alert/);
});

test("authoritative failures leave tracking unchanged and authentication preserves Results URL", () => {
  assert.match(control, /if \(!saved\) \{ showFeedback\("error-pause"\); return; \}/);
  assert.match(control, /\/auth\/signin\?callbackUrl=\$\{encodeURIComponent\(location\.pathname \+ location\.search\)\}/);
  assert.match(control, /aria-checked=\{tracking\}/);
});

test("Flight editor dismissal and stale request protections are explicit", () => {
  assert.match(control, /mutationRef/);
  assert.match(control, /requestRef/);
  assert.match(control, /event\.key === "Escape"/);
  assert.match(control, /document\.body\.style\.overflow = "hidden"/);
  assert.match(control, />Cancel</);
  assert.match(control, /\.current\?\.focus\(\)/);
});

test("Flight feedback is accessible, portaled, and never claims tracking before save", () => {
  assert.match(
    control,
    /role=\{feedback\.startsWith\("error"\) \? "alert" : "status"\}[\s\S]*?aria-live="polite"/,
  );
  assert.match(control, /const feedbackToast = feedback && feedback !== "error-save"/);
  assert.match(
    control,
    /feedbackToast && typeof document !== "undefined"[\s\S]*?createPortal\(feedbackToast, document\.body\)/,
  );
  assert.match(control, /Price alert saved/);
  assert.match(control, /Price alert paused/);
  assert.doesNotMatch(control, /Price tracking is on/);
});

test("desktop Flight alert uses the compact sidebar treatment without helper copy", () => {
  assert.match(control, /data-flight-price-alert-sidebar/);
  assert.match(control, /h-10[^"]*rounded-xl border border-\[#CFE0F8\] bg-\[#EEF6FF\][^"]*px-3/);
  assert.match(results, /data-flight-price-alert-sidebar-slot[\s\S]{0,120}className="min-h-\[40px\]"/);
  assert.doesNotMatch(control, /min-h-\[48px\]/);
  assert.doesNotMatch(results, /data-flight-price-alert-sidebar-slot[\s\S]{0,120}min-h-\[48px\]/);
  assert.match(control, />Track flight price</);
  assert.match(control, /surface === "desktop" \? "h-6 w-11" : "h-7 w-12"/);
  assert.match(control, /window\.matchMedia\("\(min-width: 1024px\)"\)/);
  assert.match(control, /desktopSidebarActive && desktopPortalTarget[\s\S]*?createPortal\(desktopControl, desktopPortalTarget\)/);
  assert.match(control, /hidden sm:block lg:hidden/);
  assert.equal(control.slice(control.indexOf("const desktopEditor")).match(/Choose a target and we’ll notify you if the price drops\./g)?.length, 1);
});

test("Hotel alert implementation remains isolated from Flight target work", () => {
  assert.doesNotMatch(hotel, /FLIGHT_ALERT_|matchingTargetFlightPriceAlert|flightAlertDesiredPrice/);
});


test("desktop Flight Track Price uses the Hotel-style modal interaction", () => {
  assert.match(control, /const desktopDialogRef = useRef<HTMLDialogElement>\(null\)/);
  assert.match(control, /if \(openSurface !== "desktop"\) return;[\s\S]*dialog\.showModal\(\)/);
  assert.match(control, /document\.body\.style\.overflow = "hidden"/);
  assert.match(control, /const trigger = desktopSwitchRef\.current/);
  assert.match(control, /trigger\?\.focus\(\{ preventScroll: true \}\)/);
  assert.match(control, /onCancel=\{\(event\) => \{[\s\S]*event\.preventDefault\(\);[\s\S]*closeEditor\(\)/);
  assert.match(control, /getBoundingClientRect\(\)[\s\S]*closeEditor\(\)/);
  assert.match(control, /backdrop:bg-slate-950\/50/);
  assert.doesNotMatch(
    control,
    /openSurface === "desktop" \? <div className="mt-4 grid max-w-xl/,
  );
});

 test("mobile Flight target uses Hotel's range while desktop keeps its original bounds", () => {
  assert.match(control, /HOTEL_ALERT_MAX_DROP_PERCENT/);
  assert.match(control, /surface === "mobile" \? HOTEL_ALERT_MAX_DROP_PERCENT : FLIGHT_ALERT_MAX_DROP_PERCENT/);
});
