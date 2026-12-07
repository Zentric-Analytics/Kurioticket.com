import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import type { ComponentType, ReactNode } from "react";
import { carFilterCopy, carFilterGroupLabel, carFilterOptionLabel } from "./carFilterCopy";

const requireRoot = createRequire(path.resolve("../../package.json"));
const React = requireRoot("react") as typeof import("react");
const { createRoot } = requireRoot("react-dom/client") as typeof import("react-dom/client");
const { JSDOM } = requireRoot("jsdom") as typeof import("jsdom");
type Result = { id: string };
type Props = Record<string, unknown>;
const results = [{ id: "compact" }, { id: "suv" }, { id: "van" }];
const group = { id: "vehicleType", label: "Vehicle", options: [{ id: "suvs", label: "SUV", count: 1 }] };
const plan = { plan: { key: "search", payload: {} } };

function loadScreen(file: string, bindings: Props) {
  const exports: Props = {};
  const source = readFileSync(`src/features/search/${file}.tsx`, "utf8");
  runInNewContext(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, {
    exports, AbortController, URL, performance, setTimeout, clearTimeout,
    require(name: string) {
      if (name.endsWith(".png")) return 1;
      if (name === "react") return React;
      if (name === "react/jsx-runtime") return requireRoot(name);
      return bindings[name] ?? {};
    },
  });
  return exports[file] as ComponentType;
}

test("Car Apply commits the latest draft once and preserves the mounted matching rows", async () => {
  const dom = new JSDOM("<main></main>");
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  const handlers = new WeakMap<Element, () => void>();
  function View({ children }: { children?: ReactNode }) { return React.createElement("div", null, children); }
  function Pressable({ children, onPress, accessibilityLabel, accessibilityRole, disabled }: {
    children?: ReactNode | ((state: { pressed: boolean }) => ReactNode);
    onPress: () => void; accessibilityLabel?: string; accessibilityRole?: string; disabled?: boolean;
  }) {
    return React.createElement("button", {
      ref: (element: HTMLButtonElement | null) => { if (element && !disabled) handlers.set(element, onPress); },
      "aria-label": accessibilityLabel, role: accessibilityRole, onClick: onPress, disabled,
    }, typeof children === "function" ? children({ pressed: false }) : children);
  }
  const scroll = { scrollToOffset: () => { listScrolls++; } };
  let listScrolls = 0, searches = 0, mounts = 0;
  const unmounted: string[] = [];
  const decisions: string[] = [];
  const stableRates = {};
  const visibleResults = { results, pending: false, unavailable: false };
  function CarResultCard({ result }: { result: Result }) {
    React.useEffect(() => {
      mounts++;
      return () => { unmounted.push(result.id); };
    }, [result.id]);
    return React.createElement("span", { "data-car": result.id }, result.id);
  }
  const FlatList = React.forwardRef(function FlatList({ data, keyExtractor, renderItem, ListHeaderComponent }: {
    data: Result[]; keyExtractor: (item: Result) => string;
    renderItem: (row: { item: Result; index: number }) => ReactNode; ListHeaderComponent: ReactNode;
  }, ref) {
    React.useImperativeHandle(ref, () => scroll);
    return React.createElement(View, null, ListHeaderComponent, data.map((item, index) =>
      React.createElement(React.Fragment, { key: keyExtractor(item) }, renderItem({ item, index }))));
  });
  const bindings: Props = {
    "react-native": { AppState: { currentState: "active" }, View, Text: View, Pressable, ScrollView: View, FlatList,
      Image: { resolveAssetSource: () => ({ uri: "logo" }) }, Platform: { OS: "android" },
      StyleSheet: { create: (styles: Props) => styles }, useWindowDimensions: () => ({ width: 400 }) },
    "react-native-safe-area-context": { SafeAreaView: View, useSafeAreaInsets: () => ({ bottom: 0 }) },
    "expo-router": { useLocalSearchParams: () => ({}), useFocusEffect: () => undefined, router: {} },
    "expo-crypto": { randomUUID: () => "request" },
    "lucide-react-native": { Check: () => null, ArrowLeft: () => null, ChevronDown: () => null, SlidersHorizontal: () => null, SquarePen: () => null },
    "../../localization/MobileLocalizationProvider": { useMobileLocalization: () => ({ locale: "en", direction: "ltr" }) },
    "../../theme/AppTheme": { useAppTheme: () => ({ theme: {} }) },
    "../../theme/typography": { appFonts: {} },
    "../../api/travelApi": { travelApi: { searchCars: async () => { searches++; return { results, requestId: "request" }; } } },
    "../../storage/useSavedAccount": { useSavedAccountRefresh: () => undefined },
    "../availability/FeatureAvailability": { useFeatureAvailability: () => ({ availability: {} }) },
    "../flow/canonicalResultAcceptance": { acceptCanonicalResults: () => ({ accepted: results }), canonicalResultsWereSilentlyLost: () => false },
    "../flow/travelSearchModel": { buildSearchPlan: () => plan },
    "../privacy/journeyEvents": { journeyEvents: { rememberSearch() {}, workflowDecision(type: string) { decisions.push(type); } } },
    "../privacy/useNativePageViews": { useNativeResultsPage: () => undefined },
    "../privacy/journeyResponseContext": { journeyResponseContext: () => null },
    "../recent/recentSearch": { buildRecentSearch: () => null, recordRecentSearchBestEffort: () => undefined },
    "./CarEditSearchModal": { CarEditSearchModal: () => null }, "./DetailGlassSurface": { DetailGlassSurface: () => null },
    "./CarFilterSheet": { CarFilterSheet: () => null, activeCarFilterCount: () => 0, visibleCarFilterGroups: () => [group] },
    "./CarResultCard": { CarResultCard },
    "./carFilterCopy": { carFilterCopy, carFilterGroupLabel, carFilterOptionLabel },
    "./FlightResultsSheetShell": { FlightResultsSheetShell: ({ children, footer }: { children: ReactNode; footer: ReactNode }) => React.createElement(View, null, children, footer) },
    "./SearchUi": { ui: {}, Empty: () => null }, "./NativeBrandedSearchLoading": { NativeBrandedSearchLoading: () => null },
    "./useCarDisplayCurrency": { useCarDisplayCurrency: () => ({ displayCurrency: "USD", rates: stableRates }) },
    "./useSandboxResults": { useSandboxResultState: (rows: Result[]) => rows.length ? visibleResults : { ...visibleResults, results: rows } },
    "./carImagePrefetch": { prefetchCarImagesInBackground() {} },
    "./searchFailurePresentation": { presentSearchResults: () => ({ status: "ready", message: "" }) },
    "../../../../../src/shared/search/presentationDiagnostics": { createSearchPresentationDiagnostics: () => ({ begin() {}, accepted() {}, published() {} }) },
    "../../../../../src/lib/search-journey": { normalizeJourneySortMode: String, normalizeJourneySortChoice: String },
    "../../../../../src/lib/cars/carFilterPresentation": { carQuickFilterGroupIds: [group.id], carJourneyFilterSelections: () => [] },
    "../../../../../src/lib/cars/carResults": {
      assignCarBadges: () => new Map(), ensureCarProviderCoverage: (rows: Result[]) => rows,
      filterCarResults: (rows: Result[], filters: { vehicleType?: string[] }) => filters.vehicleType?.length ? rows.filter(row => row.id === "suv") : rows,
      sortCarResults: (rows: Result[], sort: string) => sort === "lowestTotal" ? [...rows].reverse() : rows,
    },
    "../../../../../src/lib/search/locationFieldDisplay": { getLocationFieldDisplay: () => ({ primary: "Lagos" }) },
    "../../../../../src/lib/cars/carResultsSummary": { formatCarResultsScheduleSummary: () => "", formatCompactCarResultsScheduleSummary: () => "" },
    "../../../../../src/lib/cars/carResultImage": { resolveCarResultImageSource: () => undefined },
  };
  bindings["./CarResultsQuickFilterSheet"] = { CarResultsQuickFilterSheet: loadScreen("CarResultsQuickFilterSheet", bindings) };
  const Screen = loadScreen("ApprovedCarResultsScreen", bindings);
  const root = createRoot(dom.window.document.querySelector("main")!);
  const button = (label: string) => {
    const found = [...dom.window.document.querySelectorAll("button")].find(node =>
      node.getAttribute("aria-label")?.startsWith(label) || node.textContent?.trim().startsWith(label));
    assert.ok(found, label);
    const handler = handlers.get(found);
    assert.ok(handler, label);
    return handler;
  };
  const displayed = () => [...dom.window.document.querySelectorAll("[data-car]")].map(element => element.getAttribute("data-car"));

  try {
    await React.act(async () => root.render(React.createElement(Screen)));
    assert.deepEqual(displayed(), ["compact", "suv", "van"]);
    await React.act(async () => button("Sort,")());
    const selectSort = button("Total price");
    const applySort = button("Apply");
    await React.act(async () => { selectSort(); for (let tap = 0; tap < 24; tap++) applySort(); });
    assert.deepEqual(displayed(), ["van", "suv", "compact"]);
    assert.equal(mounts, 3);
    assert.deepEqual(unmounted, []);
    assert.deepEqual(decisions, ["SEARCH_SORT_CHANGED"]);

    await React.act(async () => button("Sort,")());
    await React.act(async () => { button("Recommended")(); button("Apply")(); });
    assert.deepEqual(displayed(), ["compact", "suv", "van"]);
    assert.equal(mounts, 3);
    assert.deepEqual(decisions, ["SEARCH_SORT_CHANGED", "SEARCH_SORT_CHANGED"]);

    await React.act(async () => button("Vehicle type")());
    await React.act(async () => { button("SUV")(); button("Apply")(); });
    assert.deepEqual(displayed(), ["suv"]);
    assert.equal(mounts, 3);
    assert.deepEqual(unmounted.sort(), ["compact", "van"]);
    assert.deepEqual(decisions, ["SEARCH_SORT_CHANGED", "SEARCH_SORT_CHANGED", "SEARCH_FILTER_APPLIED"]);
    assert.equal(listScrolls, 3);
    assert.equal(searches, 1);
  } finally {
    await React.act(async () => root.unmount());
    dom.window.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
