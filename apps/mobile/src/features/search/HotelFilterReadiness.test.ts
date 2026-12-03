import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { runInNewContext } from "node:vm";
import test from "node:test";
import ts from "typescript";
import type { ReactNode } from "react";
import * as currency from "../currency/displayCurrency";
import * as filtersModel from "./hotelFilters";
import * as sortModel from "./hotelSort";
import { hotelWorkFixture } from "./hotelFilterWork.fixture";

const rootRequire = createRequire(path.resolve("../../package.json"));
const React = rootRequire("react") as typeof import("react");
const { createRoot } = rootRequire("react-dom/client") as typeof import("react-dom/client");
const { JSDOM } = rootRequire("jsdom") as typeof import("jsdom");
type NativeProps = Record<string, unknown> & { children?: ReactNode; onPress?: () => void; onChangeText?: (text: string) => void; onBlur?: () => void };

async function fixture(kind: "full" | "price" | "facilities" | "stars" | "roomTypes" | "sort", initialFilters = filtersModel.emptyHotelFilters()) {
  const dom = new JSDOM("<main></main>");
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key)); Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  const nativeProps = new WeakMap<Element, NativeProps>();
  const host = (name: string) => function Host(props: NativeProps) {
    if (name === "modal" && props.visible === false) return null;
    const tag = name === "input" ? "input" : props.onPress || props.accessibilityRole === "button" ? "button" : "div";
    return React.createElement(tag, {
      ref: (element: Element | null) => { if (element) nativeProps.set(element, props); },
      "data-native": name, "data-slider": name === "slider" ? JSON.stringify({ available: props.available, selected: props.selected }) : undefined,
      role: props.accessibilityRole as string, "aria-label": props.accessibilityLabel as string,
      "aria-disabled": (props.accessibilityState as { disabled?: boolean } | undefined)?.disabled,
      disabled: props.disabled as boolean, value: name === "input" ? props.value as string : undefined,
      onChange: name === "input" ? () => {} : undefined, onClick: props.onPress, onBlur: props.onBlur,
    }, name === "input" ? undefined : props.children);
  };
  const View = host("view"), Text = host("text"), Pressable = host("pressable");
  const shell = ({ children, footer, onClose, closeLabel }: NativeProps & { footer?: ReactNode; onClose?: () => void; closeLabel?: string }) =>
    React.createElement(View, null, React.createElement(Pressable, { accessibilityLabel: closeLabel, onPress: onClose }, "Close"), children, footer);
  const bindings: Record<string, unknown> = {
    react: React, "react/jsx-runtime": rootRequire("react/jsx-runtime"),
    "react-native": { View, Text, Pressable, TextInput: host("input"), ScrollView: host("scroll"), Modal: host("modal"), KeyboardAvoidingView: View,
      Platform: { OS: "android" }, StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 } },
    "react-native-safe-area-context": { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
    "lucide-react-native": { Check: () => null, X: () => null },
    "../../theme/AppTheme": { useAppTheme: () => ({ theme: { dark: false, textPrimary: "#000", textSecondary: "#333", border: "#ccc", surface: "#fff" } }) },
    "../../theme/typography": { appFonts: {} }, "./SearchUi": { ui: { blue: "#147" } },
    "../currency/displayCurrency": currency, "./hotelFilters": filtersModel, "./hotelSort": sortModel,
    "./FlightRangeSlider": { FlightRangeSlider: host("slider") },
    "./FlightResultsSheetShell": { FlightResultsSheetShell: shell, FLIGHT_FILTER_LIGHT_CANVAS: "#fff", FLIGHT_FILTER_LIGHT_OUTLINE: "#ccc" },
  };
  function load(file: string) {
    const exported: Record<string, unknown> = {};
    runInNewContext(ts.transpileModule(readFileSync(`src/features/search/${file}.tsx`, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText, { exports: exported, require(name: string) { assert.ok(name in bindings, name); return bindings[name]; } });
    return exported;
  }
  bindings["./HotelFilterOptionsStatus"] = load("HotelFilterOptionsStatus");
  const component = (kind === "full" ? load("HotelFilterSheet").HotelFilterSheet : load("HotelResultsQuickFilterSheet").HotelResultsQuickFilterSheet) as import("react").ComponentType<Record<string, unknown>>;
  let props: Record<string, unknown> = { visible: true, section: "all", kind, sort: "cheapest", options: null, displayCurrency: "USD", rates: { USD: 1, EUR: 0.8 }, stayNights: 4, totalCount: 8, matchingCount: 8 };
  let applied = initialFilters, changes = 0, closed = 0, retried = 0, sorted = "cheapest";
  const root = createRoot(dom.window.document.querySelector("main")!);
  function Parent() {
    const [filters, setFilters] = React.useState(initialFilters); applied = filters;
    return React.createElement(component, { ...props, filters,
      onChange: (next: import("react").SetStateAction<filtersModel.HotelFilters>) => { changes++; setFilters(next); },
      onClose: () => { closed++; }, onRetryOptions: () => { retried++; }, onSortChange: (value: string) => { sorted = value; } });
  }
  async function render(update: Record<string, unknown> = {}) { props = { ...props, ...update }; await React.act(async () => root.render(React.createElement(React.StrictMode, null, React.createElement(Parent)))); }
  await render();
  const document = dom.window.document;
  return {
    document, render, text: () => document.body.textContent ?? "", filters: () => applied, changes: () => changes, closed: () => closed, retried: () => retried, sort: () => sorted,
    button(text: string) { const found = [...document.querySelectorAll("button")].find(node => node.textContent === text || node.getAttribute("aria-label") === text); assert.ok(found, text); return found; },
    input(label: string) { const found = [...document.querySelectorAll("input")].find(node => node.getAttribute("aria-label") === label); assert.ok(found, label); return found; },
    handler(element: Element) { const handler = nativeProps.get(element)?.onPress; assert.ok(handler); return handler; },
    async press(element: HTMLButtonElement) { await React.act(async () => element.click()); },
    async edit(element: HTMLInputElement, value: string) { await React.act(async () => nativeProps.get(element)?.onChangeText?.(value)); },
    async blur(element: HTMLInputElement) { await React.act(async () => nativeProps.get(element)?.onBlur?.()); },
    async invoke(callback: () => void) { await React.act(async () => callback()); },
    async dispose() { await React.act(async () => root.unmount()); dom.window.close(); for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key); } },
  };
}
async function mounted(kind: Parameters<typeof fixture>[0], run: (value: Awaited<ReturnType<typeof fixture>>) => Promise<void>, initialFilters?: filtersModel.HotelFilters) {
  const value = await fixture(kind, initialFilters); try { await run(value); } finally { await value.dispose(); }
}
const options = () => filtersModel.buildHotelFilterOptions(hotelWorkFixture(8), "Paris", { USD: 1, EUR: 0.8 });

test("pending/error full filters keep Close/Reset/local retry and never expose empty facets or zero price controls", async () => mounted("full", async value => {
  assert.match(value.text(), /Updating filters/); assert.doesNotMatch(value.text(), /No facilities|No matching stays|Hotel class/);
  assert.equal(value.document.querySelectorAll("[data-slider],input[aria-label='Minimum estimated stay total']").length, 0);
  assert.equal(value.button("Updating filters").disabled, true);
  await value.press(value.button("Close filters")); assert.equal(value.closed(), 1);
  await value.press(value.button("Reset hotel filters")); assert.deepEqual(value.filters(), filtersModel.emptyHotelFilters());
  await value.render({ optionsError: true }); await value.press(value.button("Retry hotel filters")); assert.equal(value.retried(), 1); assert.equal(value.button("Filters unavailable").disabled, true);
  await value.render({ options: options(), optionsError: false }); assert.match(value.text(), /Hotel class|Facilities/); assert.equal(value.button("View all 8 stays").disabled, false);
}, { ...filtersModel.emptyHotelFilters(), minimumPrice: 100, facilities: ["pool"] }));

test("pending quick filters disable Apply and reset only their applied group without a supplier retry", async () => mounted("facilities", async value => {
  assert.equal(value.button("Apply").disabled, true); assert.doesNotMatch(value.text(), /No facilities/);
  await value.press(value.button("Apply")); assert.equal(value.changes(), 0);
  await value.press(value.button("Reset hotel filter")); assert.deepEqual(Array.from(value.filters().facilities), []); assert.equal(value.filters().minimumPrice, 100);
  await value.render({ optionsError: true }); await value.press(value.button("Retry hotel filters")); assert.equal(value.retried(), 1);
  await value.press(value.button("Close filters")); assert.equal(value.closed(), 1);
}, { ...filtersModel.emptyHotelFilters(), minimumPrice: 100, facilities: ["pool"] }));

test("quick drafts remount on a new options generation and disposed Apply handlers cannot apply old choices", async () => mounted("facilities", async value => {
  await value.render({ options: options() }); const pool = [...value.document.querySelectorAll("button")].find(node => node.textContent?.startsWith("Pool")); assert.ok(pool);
  await value.press(pool); const oldApply = value.handler(value.button("Apply"));
  await value.render({ options: options() }); await value.invoke(oldApply); assert.equal(value.changes(), 0);
  await value.press(value.button("Apply")); assert.deepEqual(Array.from(value.filters().facilities), []);
}));

test("pending to ready price controls initialize from current applied bounds and new FX resets a dirty draft", async () => mounted("price", async value => {
  assert.equal(value.document.querySelectorAll("input,[data-slider]").length, 0);
  await value.render({ options: options() }); assert.equal(value.input("Minimum estimated stay total").value, "100");
  await value.edit(value.input("Minimum estimated stay total"), "999"); assert.equal(value.input("Minimum estimated stay total").value, "999");
  await value.render({ displayCurrency: "EUR", rates: { USD: 1, EUR: 0.5 } }); assert.equal(value.input("Minimum estimated stay total").value, "50");
}, { ...filtersModel.emptyHotelFilters(), minimumPrice: 100, maximumPrice: 300 }));

test("full price drafts cannot carry old currency text into a new FX snapshot", async () => mounted("full", async value => {
  await value.render({ options: options() }); await value.edit(value.input("Minimum estimated stay total"), "999");
  await value.render({ displayCurrency: "EUR", rates: { USD: 1, EUR: 0.5 } }); assert.equal(value.input("Minimum estimated stay total").value, "50");
  await value.blur(value.input("Minimum estimated stay total")); assert.equal(value.filters().minimumPrice, 100);
}, { ...filtersModel.emptyHotelFilters(), minimumPrice: 100, maximumPrice: 300 }));

test("sort remains available independently of pending hotel facets", async () => mounted("sort", async value => {
  assert.doesNotMatch(value.text(), /Updating filters|Filters are unavailable/); assert.equal(value.button("Apply").disabled, false);
  const topRated = [...value.document.querySelectorAll("button")].find(node => node.textContent?.startsWith("Top rated")); assert.ok(topRated);
  await value.press(topRated); await value.press(value.button("Apply")); assert.equal(value.sort(), "topRated");
}));

test("an unapplied sort choice survives facet completion, progressive options and unrelated FX generations", async () => mounted("sort", async value => {
  const topRated = [...value.document.querySelectorAll("button")].find(node => node.textContent?.startsWith("Top rated")); assert.ok(topRated);
  await value.press(topRated);
  await value.render({ options: options(), generation: {} });
  await value.render({ options: options(), generation: {}, displayCurrency: "EUR", rates: { USD: 1, EUR: 0.5 } });
  await value.press(value.button("Apply")); assert.equal(value.sort(), "topRated");
}));

test("price-filtered inventory uses current evaluation without waiting for facet bounds", () => {
  const hotels = hotelWorkFixture(8), filters = { ...filtersModel.emptyHotelFilters(), minimumPrice: 500, maximumPrice: 510 };
  const first = filtersModel.filterHotels(hotels, filters, { price: { valueForResult: filtersModel.createHotelPriceEvaluator({ USD: 1, EUR: 0.8 }) } });
  assert.deepEqual(first.map(hotel => hotel.id), ["rate-1", "rate-3", "rate-5", "rate-7"]);
  assert.equal(filtersModel.filterHotels(hotels, filters, { price: { valueForResult: filtersModel.createHotelPriceEvaluator({ USD: 1, EUR: 0.5 }) } }).length, 0);
  assert.deepEqual(hotels.map(hotel => hotel.id), Array.from({ length: 8 }, (_, index) => `rate-${index}`));
});

test("presentation continuation preserves a non-price draft but new search and FX invalidate old Apply", async () => mounted("facilities", async value => {
  const generation = {};
  await value.render({ options: options(), generation, preserveFacetDraft: true });
  const pool = [...value.document.querySelectorAll("button")].find(node => node.textContent?.startsWith("Pool")); assert.ok(pool);
  await value.press(pool);
  await value.render({ options: options(), optionsUpdating: true });
  assert.match(value.text(), /Updating filter counts/);
  await value.press(value.button("Apply")); assert.deepEqual(Array.from(value.filters().facilities), ["pool"]);
  const oldApply = value.handler(value.button("Apply"));
  await value.render({ generation: {} }); await value.invoke(oldApply); assert.equal(value.changes(), 1);
  const beforeFx = value.handler(value.button("Apply"));
  await value.render({ rates: { USD: 1, EUR: .5 } }); await value.invoke(beforeFx); assert.equal(value.changes(), 1);
}));

test("pending presentation never labels old matches as a current zero-count result", async () => mounted("full", async value => {
  await value.render({ options: options(), matchingCount: 0, matchingPending: true, optionsUpdating: true });
  assert.equal(value.button("View results").disabled, false);
  assert.doesNotMatch(value.text(), /View 0|No matching stays/);
  await value.render({ matchingPending: false });
  assert.equal(value.button("No matching stays").disabled, true);
}));
