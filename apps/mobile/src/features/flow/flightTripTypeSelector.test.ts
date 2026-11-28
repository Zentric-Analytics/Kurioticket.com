import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (file: string) => readFileSync(`src/features/flow/${file}`, "utf8");

test("native Flights exposes the exact three trip selector labels in order", () => {
  const panel = read("FlightSearchPanel.tsx");
  const labels = read("flightTripTypeLabels.ts");
  const roundTrip = panel.indexOf('{ value: "round-trip", label: FLIGHT_TRIP_TYPE_LABELS["round-trip"] }');
  const oneWay = panel.indexOf('{ value: "one-way", label: FLIGHT_TRIP_TYPE_LABELS["one-way"] }');
  const multiCity = panel.indexOf('{ value: "multi-city", label: FLIGHT_TRIP_TYPE_LABELS["multi-city"]');

  assert.ok(roundTrip >= 0);
  assert.ok(roundTrip < oneWay);
  assert.ok(oneWay < multiCity);
  assert.match(labels, /"round-trip": "Round-trip"/);
  assert.match(labels, /"one-way": "One-way"/);
  assert.match(labels, /"multi-city": "Multi-city"/);
  assert.doesNotMatch(labels, /"Round trip"|"One way"|"One way-trip"|"Multi-city trip"/);
  assert.match(panel, /value: "multi-city", label: FLIGHT_TRIP_TYPE_LABELS\["multi-city"\] }/);
  assert.doesNotMatch(panel, /Multi-city search is coming soon/);
});

test("multi-city is a real selectable Flight trip type", () => {
  const panel = read("FlightSearchPanel.tsx");
  const model = read("flightSearchModel.ts");

  assert.doesNotMatch(panel, /if \(tripType === "multi-city"\) return/);
  assert.match(model, /export type FlightTripType = "round-trip" \| "one-way" \| "multi-city"/);
  assert.match(model, /FLIGHT_TRIP_TYPES: FlightTripType\[\] = \["round-trip", "one-way", "multi-city"\]/);
});

test("results modal uses underline tabs while dedicated edit keeps filled tabs", () => {
  const panel = read("FlightSearchPanel.tsx");

  assert.match(panel, /appearance=\{editAppearance && !usesStructuredCards \? "filled" : "default"\}/);
  assert.match(panel, /showBaseline=\{!usesStructuredCards\}/);
});

test("Home uses text-only selection while other default selectors retain underlines", () => {
  const primitives = read("FlowPrimitives.tsx");
  assert.match(primitives, /showBaseline = true/);
  assert.match(primitives, /showBaseline\?: boolean/);
  assert.match(primitives, /const homeTabs = useHomePresentation\(\) && appearance === "default"/);
  assert.match(primitives, /\(!showBaseline \|\| homeTabs\) && styles\.segmentsWithoutBaseline/);
  assert.match(primitives, /selected && !homeTabs && \(appearance === "filled"/);
  assert.match(primitives, /homeTabs && \{ color: selected \? ft\.colors\.textPrimary : ft\.colors\.textSecondary, fontWeight: selected \? "700" : "400" \}/);
  assert.match(primitives, /homeSegmentText: \{ fontSize: 14, lineHeight: 20 \}/);
  assert.match(primitives, /segmentsWithoutBaseline: \{ borderBottomWidth: 0 \}/);
  assert.match(primitives, /segmentActive: \{ borderBottomColor: flowColors\.blue, borderBottomWidth: 2 \}/);
});

test("Segments keeps one horizontal row and disables options accessibly without changing enabled defaults", () => {
  const primitives = read("FlowPrimitives.tsx");

  assert.match(primitives, /disabled\?: boolean/);
  assert.match(primitives, /accessibilityHint\?: string/);
  assert.match(primitives, /accessibilityState=\{\{ selected, disabled: item\.disabled \}\}/);
  assert.match(primitives, /disabled=\{item\.disabled\}/);
  assert.match(primitives, /const selected = !item\.disabled && value === item\.value/);
  assert.match(primitives, /pressed && !item\.disabled && ft\.styles\.pressed/);
  assert.match(primitives, /segments: \{[\s\S]*?flexDirection: "row"/);
  assert.match(primitives, /segment: \{[\s\S]*?flex: 1/);
  assert.doesNotMatch(primitives, /flexDirection: "column"|flexWrap: "wrap"/);
});

test("My Trips segments remain enabled and selectable", () => {
  const tabs = read("TabScreens.tsx");
  for (const option of ["Upcoming", "Past", "Cancelled"]) {
    assert.match(tabs, new RegExp(`label: "${option}"`));
  }
  assert.match(tabs, /<Segments[\s\S]*?onChange=\{changeTab\}/);
  assert.match(tabs, /const changeTab[\s\S]*?if \(next === tab\) return;[\s\S]*?prepareSection\(tripSections\[next\]\);[\s\S]*?setTab\(next\);/);
  assert.doesNotMatch(tabs, /disabled: true/);
});
