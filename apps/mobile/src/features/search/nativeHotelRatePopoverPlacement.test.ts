import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { placeHotelRatePopover } from "./nativeHotelRatePopoverPlacement";

test("native Hotel popover anchors next to the tapped info icon and stays inside viewport", () => {
  for (const width of [320, 375, 430]) {
    for (const x of [45, 160, width - 45]) {
      const p = placeHotelRatePopover({ x, y: 250, width: 20, height: 22 }, { width, height: 760 }, 400);
      assert.ok(p.left >= 12, "left viewport padding");
      assert.ok(p.left + p.width <= width - 12, "right viewport padding");
      assert.ok(p.top >= 12, "top viewport padding");
      assert.ok(p.top + 400 <= 760 - 12, "bottom viewport padding");
      assert.ok(p.width <= 304);
    }
  }
});

test("tall supplier details are scrollable within the safe viewport", () => {
  const p = placeHotelRatePopover({ x: 160, y: 720, width: 20, height: 22 }, { width: 375, height: 812 }, 1000);
  assert.equal(p.maxHeight, 788);
  assert.ok(p.top >= 12);
});

test("native rate presentation does not expand the card and keeps mobile web row measurements", () => {
  const source = readFileSync("src/features/search/NativeHotelRatesSection.tsx", "utf8");
  const web = readFileSync("../../src/components/results/hotelDetails/HotelPriceComparisonSection.tsx", "utf8");
  assert.match(web, /min-h-\[76px\]/);
  assert.match(source, /dealCard: \{ minHeight: 76/);
  assert.match(source, /viewDealButton: \{ minHeight: 32/);
  assert.match(source, /priceColumn: \{ flexDirection: "row", alignItems: "baseline"/);
  const detailScreen = readFileSync("src/features/search/HotelDetailsScreen.tsx", "utf8");
  assert.match(detailScreen, /<NativeHotelRatePopover/);
  assert.doesNotMatch(source, /expanded && infoAvailable/);
  assert.doesNotMatch(source, /<Modal|onRequestClose=\{onClose\}/);
  assert.match(source, /pointerEvents="box-none"/);
  assert.match(source, /accessibilityLabel="Close Rate details"/);
});

test("Hotel rate details dismiss outside taps and scroll without blocking the screen", () => {
  const screen = readFileSync("src/features/search/HotelDetailsScreen.tsx", "utf8");
  const rates = readFileSync("src/features/search/NativeHotelRatesSection.tsx", "utf8");
  assert.match(screen, /onStartShouldSetResponderCapture=\{event => \{/);
  assert.match(screen, /if \(!onTrigger && \(pageX < box.left/);
  assert.match(screen, /onScrollBeginDrag=\{closeRateInfo\}/);
  assert.match(screen, /onMomentumScrollBegin=\{closeRateInfo\}/);
  assert.match(screen, /onRateInfo=\{showRateInfo\}/);
  assert.match(rates, /pointerEvents="box-none"/);
  assert.doesNotMatch(rates, /<Modal/);
});

test("Native Hotel View deal uses unchanged label and never disables other valid offers", () => {
  const screen = readFileSync("src/features/search/HotelDetailsScreen.tsx", "utf8");
  const rates = readFileSync("src/features/search/NativeHotelRatesSection.tsx", "utf8");
  assert.doesNotMatch(rates, /Opening…|pendingRateId/);
  assert.match(rates, /disabled=\{!row.actionable\}/);
  assert.match(rates, />View deal<\/Text>/);
  assert.match(screen, /travelApi.hotelRedirect\(selected.offerId, \{ handoff: journeyEvents\.prepareHandoff\(journeyRequestId\), operationalRequestId: journeyRequestId \}\)/);
  assert.match(screen, /await openProviderInApp\(response.url\)/);
});

test("native Hotel rate interactions keep rows independent and the popup data current", () => {
  const screen = readFileSync("src/features/search/HotelDetailsScreen.tsx", "utf8");
  assert.match(screen, /dealsOpeningRef\.current\.has\(rateId\)/);
  assert.match(screen, /dealsOpeningRef\.current\.add\(rateId\)/);
  assert.match(screen, /dealsOpeningRef\.current\.delete\(rateId\)/);
  assert.match(screen, /if \(!onTrigger &&/);
  assert.match(screen, /rateInfoRef\.current\?\.id === row\.id/);
  assert.match(screen, /const visibleRate = rateInfo && activeHotelTab === "deals" \? rateRows\.find\(row => row\.id === rateInfo\.id\) : undefined/);
  assert.match(screen, /row=\{visibleRate\}/);
  assert.match(screen, /pending\.context !== journeyEvents\.captureContext\(\)[\s\S]*?workflowDecision\("RATE_DETAILS_OPENED", journeyRequestId, "\/hotel-details"/);
});
