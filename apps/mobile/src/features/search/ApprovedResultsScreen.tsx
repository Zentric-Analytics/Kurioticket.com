import { abortTravelRequest } from "../../api/travelTransportFailure";
import { createSearchPresentationDiagnostics } from "../../../../../src/shared/search/presentationDiagnostics";
import { nativeHotelPerformance } from "../../diagnostics/nativeHotelPerformance";
import { randomUUID } from "expo-crypto";
import { hasDisplayOnlyInventory } from "../../../../../src/shared/presentation/sandboxInventory";
import { useSandboxResultState } from "./useSandboxResults";
import { presentSearchResults, searchUnavailableMessage, hotelDestinationReselectionMessage, hotelSearchRequiresDestinationReselection } from "./searchFailurePresentation";
import { memo, useCallback, useEffect, useMemo, useRef, useState, useTransition, type ReactNode, type SetStateAction } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  AppState,
  Image,
  Linking,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  SectionList,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import {
  Armchair,
  ArrowLeft,
  Bell,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FileText,
  Luggage,
  MapPin,
  PlaneTakeoff,
  Share2,
  SlidersHorizontal,
  SquarePen,
  X,
} from "lucide-react-native";
import { Heart } from "lucide-react-native";
import { androidFavoriteColors } from "../home/AndroidFavoriteButton";
import {
  travelApi,
  TravelApiError,
  type FlightResult,
  type HotelResult,
  type MobilePriceAlert,
} from "../../api/travelApi";
import {
  buildSearchPlan,
  safeCanonicalHotelResult,
  validFlight,
} from "../flow/travelSearchModel";
import {
  acceptCanonicalResults,
  canonicalResultsWereSilentlyLost,
} from "../flow/canonicalResultAcceptance";
import { FlowIcon } from "../flow/FlowIcon";
import {
  Badge,
  Button,
  DateStrip,
  Empty,
  Pill,
  clock,
  money,
  s,
  ui as sharedUi,
} from "./SearchUi";
import { visualFlights, visualHotels } from "./visualFixtures";
import { useFeatureAvailability } from "../availability/FeatureAvailability";
import { journeyEvents } from "../privacy/journeyEvents";
import { nativeChangedJourneySearchFields } from "../privacy/journeyEventCoordinator";
import { useNativeResultsPage } from "../privacy/useNativePageViews";
import { normalizeJourneySortMode, normalizeJourneySortChoice, boundedJourneyFilterSelections } from "../../../../../src/lib/search-journey";
import { shareNativeResult } from "../privacy/nativeShareTracking";
import { journeyResponseContext } from "../privacy/journeyResponseContext";
import { flightEditSearchParams, flightSearchRouteParamPatch } from "../flow/flightSearchModel";
import { hotelSearchRouteParamPatch } from "../flow/hotelSearchModel";
import { FlightEditSearchModal } from "./FlightEditSearchModal";
import { HotelEditSearchModal } from "./HotelEditSearchModal";
import {
  activeFlightFilterCount,
  clearFlightQuickFilterGroup,
  emptyFlightFilters,
  filterAndSortFlights,
  flightFilterOptions,
  resolveFlightPriceComparisonContext,
  type FlightQuickFilterGroup,
  type FlightSort,
  type FlightFilters,
} from "./flightFilters";
import { FlightFilterSheet, type FlightFilterSectionName } from "./FlightFilterSheet";
import { FlightResultsQuickControls } from "./FlightResultsQuickControls";
import { DetailGlassSurface } from "./DetailGlassSurface";
import { FlightSortSheet } from "./FlightSortSheet";
import { readCurrencyPreference } from "../../storage/preferenceStorage";
import { subscribeSession } from "../../storage/sessionStorage";
import {
  convertAmount,
  currencyMarketSymbol,
  displayPrice,
  formatMarketCurrency,
  resolveDisplayCurrencyContext,
  type DisplayCurrencyResolution,
  type DisplayPrice,
  type ExchangeRates,
} from "../currency/displayCurrency";
import { type HotelDisplayPriceSnapshot } from "./hotelDetailCurrency";
import { hotelVisiblePrices } from "./hotelVisiblePrices";
import { formatCabinClass, summarizeBaggage, summarizeFareRules } from "./flightCardSummaries";
import { isSavedHotel, useSavedActions, useSavedSelection } from "../../storage/useCanonicalSaved";
import { useSavedAccountRefresh } from "../../storage/useSavedAccount";
import { AirlineLogo } from "./AirlineLogo";
import { useFlightResultsTheme as useAppTheme, useFlightResultsUi, FlightResultsPresentationProvider } from "./FlightResultsPresentationContext";
import { flightResultsColors } from "./flightResultsPresentation";
import { NativeBrandedSearchLoading } from "./NativeBrandedSearchLoading";
import { appFonts } from "../../theme/typography";
import { colors } from "../../theme/tokens";
import { buildFlightDetailParams } from "./flightDetailNavigation";
import { useFlightDetailsNavigation } from "./useFlightDetailsNavigation";
import { withinFlightLoadingDeadline } from "./flightLoadingDeadline";
import { logFlightSearchCheckpoint, startFlightSearchEventLoopMonitor } from "./flightSearchDiagnostics";
import { flightMainPriceBasis, flightProviderFarePresentation } from "./flightPriceBasis";
import { buildRecentSearch, recordRecentSearchBestEffort } from "../recent/recentSearch";
import {
  calendarIsoFromTimestamp,
  rememberVerifiedDateFares,
  verifiedDateFareContextKey,
  type DateStripPriceCandidate,
  type DateStripPrice,
  type VerifiedDateFareMemory,
} from "./dateStripModel";
import {
  buildNearbyFarePayload,
  freshNearbyFare,
  getNearbyFareDates,
  nearbyFareCacheKey,
  preserveRoundTripDuration,
  prioritizeNearbyDates,
  runNearbyFareQueue,
  selectNearbyFareResult,
  type NearbyFareState,
} from "./nearbyFareModel";
import { flightResultCountLabel } from "./flightResultCount";
import { flightCardJourneys, flightCardJourneyAccessibility, type FlightCardLeg } from "./flightCardLegs";
import { flightOperatingCarrierPresentation } from "./flightOperatingCarrier";
import { deriveFlightResultHighlights, type FlightResultHighlight } from "./flightResultHighlights";
import { FlightResultsState } from "./FlightResultsState";
import { flightResultsOwnedBy, resolveFlightResultsState, resolveFlightSearchFailure, resolveFlightFailureKind, type FlightFailureKind } from "./flightResultsStateModel";
import { flightInventoryCounts } from "./flightInventoryDiagnostics";
import { HotelFilterSheet, type HotelFilterSectionName } from "./HotelFilterSheet";
import { useHotelFilterOptions } from "./useHotelFilterOptions";
import { useHotelFilterState } from "./useHotelFilterState";
import { useHotelOptionsRollout } from "./useHotelOptionsRollout";
import { useHotelDetailsNavigation } from "./useHotelDetailsNavigation";
import { useHotelPresentation, type HotelPresentationObservation } from "./useHotelPresentation";
import { useHotelFacetSnapshot } from "./useHotelFacetSnapshot";
import { activeHotelFilterCount, buildHotelFilterOptions, createHotelPriceEvaluator, emptyHotelFilters, filterHotels, type HotelFilterOptions, type HotelFilters } from "./hotelFilters";
import { HotelCardAmenityList } from "./HotelCardAmenityList";
import { defaultHotelSort, hotelSortLabel, sortHotelsForResults, type HotelSortMode } from "./hotelSort";
import { HotelResultsQuickFilterSheet, type HotelResultsQuickFilterKind } from "./HotelResultsQuickFilterSheet";
import { getLowestPricedHotelId, hasHotelPrice } from "@/lib/hotels/hotelResultAvailability";
import { hasGoogleMapsDiscovery } from "./hotelResultsPresentation";
import { HOTEL_RESULTS_REVEAL_COUNT, HOTEL_RESULTS_RENDER_WINDOW, HOTEL_RESULTS_BATCH_PERIOD } from "./hotelResultsScroll";
import { useHotelResultsScrolling } from "./useHotelResultsScrolling";
import { FlightPriceAlert } from "./HotelPriceAlert";
import { PriceTrackingSnackbar, type CarPriceAlertFeedback } from "./NativeCarPriceAlert";
import { useMobileLocalization } from "../../localization/MobileLocalizationProvider";
import { mobileLocales, type MobileLocale } from "../../localization/mobileLocalizationCatalog";
import { buildHotelResultsSummary } from "./hotelResultsSummary";
import { flightResultsCopy, flightResultsSummary } from "./flightResultsSummary";
import { providerLocalFlightDate } from "./flightArrivalDayOffset";
import { getHotelLocationFieldDisplay } from "@/lib/search/hotelLocationFieldDisplay";

const EMPTY_HOTEL_ROWS: HotelResult[] = [];
const EMPTY_HOTEL_RATES: ExchangeRates = {};
// Header-label fallback only. Pending facets are never presented as ready counts.
const EMPTY_HOTEL_OPTIONS: HotelFilterOptions = { areas: [], propertyTypes: [], roomTypes: [], bedTypes: [], meals: [], cancellationPolicies: [], facilities: [], travellerFeatures: [], accessibility: [], starCounts: {0:0,1:0,2:0,3:0,4:0,5:0}, price: null };
type Product = "flight" | "hotel";
type Status = "loading" | "ready" | "empty" | "error";
type HotelResultsListItem = HotelResult | "hotel-results-intro" | "hotel-results-summary";
const HOTEL_RESULTS_INTRO_ITEM = "hotel-results-intro" as const;
const HOTEL_RESULTS_SUMMARY_ITEM = "hotel-results-summary" as const;
const ui = sharedUi;
const flightSupportText = {
  light: "#64748B",
  dark: "#B8C3D8",
} as const;
const flightResultsLightCanvas = "#F5F7FB";
const FLIGHT_RESULT_INITIAL_RENDER_COUNT = 10;
// RN 0.81 constrains an unmeasured VirtualizedList tail spacer to the highest
// measured row. Keep a normal, bounded render-ahead window so the native
// content extent settles before traversal instead of growing one small window
// at a time. Virtualization remains enabled.
const FLIGHT_RESULT_RENDER_BATCH_SIZE = 10;
const FLIGHT_RESULT_WINDOW_SIZE = 21;
const FLIGHT_RESULT_BATCHING_PERIOD_MS = 16;
const FLIGHT_RESULTS_SCROLL_THUMB_HEIGHT = 32;
const FLIGHT_RESULTS_SCROLL_INDICATOR_EDGE_INSET = 8;
const FLIGHT_RESULTS_SCROLL_INDICATOR_IDLE_MS = 650;
const HOTEL_UTILITY_ICON_COLOR = "#334155";
const HOTEL_GALLERY_CHEVRON_CONTRAST = "rgba(0,0,0,0.85)";
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const hotelStayNightCount = (checkIn?: string, checkOut?: string) => {
  const start = Date.parse(`${checkIn ?? ""}T00:00:00Z`);
  const end = Date.parse(`${checkOut ?? ""}T00:00:00Z`);
  return Number.isFinite(start) && Number.isFinite(end) ? Math.max(1, Math.round((end - start) / 86_400_000)) : 1;
};

const nativeHotelShortcutOptionLabel = (
  fallback: string,
  selected: string[],
  options: Array<{ value: string; label: string }>,
) => {
  if (!selected.length) return fallback;
  const labels = selected
    .map((value) => options.find((option) => option.value === value)?.label)
    .filter((label): label is string => Boolean(label));
  if (!labels.length) return fallback;
  return labels.length === 1 ? labels[0] : `${labels[0]} +${labels.length - 1}`;
};

const nativeHotelShortcutStarsLabel = (ratings: number[]) => {
  if (!ratings.length) return "Stars";
  const sorted = [...ratings].sort((a, b) => b - a);
  if (sorted.length === 1) return `${sorted[0]}-star`;
  const minimum = Math.min(...sorted);
  const contiguousThroughFive =
    sorted.length === 6 - minimum &&
    sorted.every((rating, index) => rating === 5 - index);
  return contiguousThroughFive
    ? `${minimum}+ stars`
    : `${sorted[0]}★ +${sorted.length - 1}`;
};

const nativeHotelShortcutPrice = (
  amountUsd: number,
  displayCurrency: string,
  rates: ExchangeRates,
) => {
  const converted = convertAmount(amountUsd, "USD", displayCurrency, rates);
  const currency = converted === null ? "USD" : displayCurrency.toUpperCase();
  const amount = converted ?? amountUsd;
  try {
    const compact = new Intl.NumberFormat("en-US", {
      notation: "compact",
      compactDisplay: "short",
      minimumFractionDigits: 0,
      maximumFractionDigits: 1,
    }).format(amount);
    const symbol = currencyMarketSymbol(currency);
    return symbol ? `${symbol}${compact}` : `${compact} ${currency}`;
  } catch {
    return formatMarketCurrency(amount, currency);
  }
};
export function ApprovedResultsScreen({ product }: { product: Product }) {
  useSavedAccountRefresh(product === "hotel");
  return product === "flight" ? <FlightResultsPresentationProvider><ResultsScreen product={product} /></FlightResultsPresentationProvider> : <ResultsScreen product={product} />;
}
function ResultsScreen({ product }: { product: Product }) {
  const openFlightDetails = useFlightDetailsNavigation();
  const openHotelDetails = useHotelDetailsNavigation();
  const recordNativeResultsPage = useNativeResultsPage();
  const { theme } = useAppTheme();
  const { locale } = useMobileLocalization();
  const insets = useSafeAreaInsets();
  const flightResults = product === "flight";
  const flightCanvasColor = theme.dark ? theme.background : flightResultsLightCanvas;
  const flightResultsScrollIndicatorBottomInset = Math.max(insets.bottom, FLIGHT_RESULTS_SCROLL_INDICATOR_EDGE_INSET);
  const hotelCanvasColor = theme.dark ? theme.background : flightResultsLightCanvas;
  const { availability } = useFeatureAvailability();
  const params = useLocalSearchParams<Record<string, string | string[]>>();
  const plan = buildSearchPlan(product, params);
  const payload = plan.plan?.payload || {};
  const [rawSandboxResults, setResults] = useState<(FlightResult | HotelResult)[]>([]);
  const {results,pending:displayPending,unavailable:displayUnavailable} = useSandboxResultState(rawSandboxResults);
  const [resultsRequestId, setResultsRequestId] = useState<string>();
  const presentationDiagnostics = useMemo(() => createSearchPresentationDiagnostics(product, Platform.OS), [product]);
  const hotelPerformance = useRef<ReturnType<typeof nativeHotelPerformance> | null>(null);
  useEffect(() => () => hotelPerformance.current?.dispose(), []);
  const [transportStatus, setStatus] = useState<Status>("loading");
  const [flightFailure, setFlightFailure] = useState<FlightFailureKind>("unavailable");
  const status:Status=transportStatus === "ready" ? displayPending ? "loading" : displayUnavailable ? "error" : transportStatus : transportStatus;
  const [message, setMessage] = useState("");
  const [hotelDestinationReselectionRequired, setHotelDestinationReselectionRequired] = useState(false);
  const [retry, setRetry] = useState(0);
  const searchSequence = useRef(0);
  const activeSearch = useRef<AbortController | null>(null);
  const requestInFlight = useRef(false);
  const activeExecutionKey = useRef<string | undefined>(undefined);
  const currentFlightSearchKey = useRef<string | undefined>(plan.plan?.key);
  currentFlightSearchKey.current = plan.plan?.key;
  const searchAbortTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const resultsRef = useRef<(FlightResult | HotelResult)[]>([]);
  const flightResultsOwnerKey = useRef<string | undefined>(undefined);
  const [flightResultsOwner, setFlightResultsOwner] = useState<string | undefined>(undefined);
  const [sort, setSort] = useState<FlightSort>("price");
  const [sortOpen, setSortOpen] = useState(false);
  const [filters, setFilters] = useState<FlightFilters>(emptyFlightFilters);
  // Only emit an applied-filter decision if the completed sheet actually changed filters.
  const flightFiltersAtOpen = useRef<string | null>(null);
  const [serverFlightResultCount, setServerFlightResultCount] = useState(0);
  const [filterOpen, setFilterOpen] = useState(false);
  const [editSearchOpen, setEditSearchOpen] = useState(false);
  const pendingFlightEditTargetKey = useRef<string | null>(null);
  const [hotelEditSearchOpen, setHotelEditSearchOpen] = useState(false);
  const [hotelEditPresentation, setHotelEditPresentation] = useState(0);
  const pendingHotelEditParams = useRef<Record<string, string | undefined> | null>(null);
  const [filterSection, setFilterSection] = useState<FlightFilterSectionName>("all");
  const [hotelSort, setHotelSort] = useState<HotelSortMode>(defaultHotelSort);
  const [hotelFilterOpen, setHotelFilterOpen] = useState(false);
  const [hotelFilterSection, setHotelFilterSection] = useState<HotelFilterSectionName>("all");
  const [hotelQuickFilter, setHotelQuickFilter] = useState<HotelResultsQuickFilterKind | null>(null);
  const [hotelProgressivePending, setHotelProgressivePending] = useState(false);
  const [hotelFilterPending, startHotelFilterTransition] = useTransition();
  const hotelFilterSessionDirtyRef = useRef(false);
  const hotelResultsListRef = useRef<SectionList<HotelResultsListItem>>(null);
  const flightResultsListRef = useRef<SectionList<FlightResult | null>>(null);
  const flightResultsScrollIndicatorTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const flightResultsViewportHeightRef = useRef(0);
  const flightResultsContentHeightRef = useRef(0);
  const flightResultsScrollOffsetRef = useRef(0);
  const flightResultsScrollThumbRef = useRef<View>(null);
  const windowDimensions = useWindowDimensions();
  const previousHotelSearchKey = useRef<string | undefined>(undefined);
  const [currencyState, setCurrencyState] = useState<{ resolution: DisplayCurrencyResolution; rates: ExchangeRates } | null>(null);
  const [verifiedDateFareMemory, setVerifiedDateFareMemory] = useState<VerifiedDateFareMemory>();
  const [nearbyFares, setNearbyFares] = useState<NearbyFareState[]>([]);
  const [nearbyFareIdentity, setNearbyFareIdentity] = useState<string>();
  const [nearbyFareResume, setNearbyFareResume] = useState(0);
  const [flightPriceAlertFeedback, setFlightPriceAlertFeedback] = useState<CarPriceAlertFeedback>(null);
  const nearbyFareCache = useRef(new Map<string, NearbyFareState>());
  const nearbyFareRequests = useRef(new Map<string, AbortController>());
  const nearbyFareGeneration = useRef(0);
  const nearbyFareAppState = useRef(AppState.currentState);
  const nearbyFareFocused = useRef(false);
  const nearbyFareSessionRevision = useRef(0);
  const mainFlightFareFreshness = useRef<{ fetchedAt: number; validUntil?: number; sessionRevision?: number }>({ fetchedAt: 0 });
  const currencyRatesRef = useRef<ExchangeRates | null>(null);
  const previousComparisonCurrency = useRef<string | null>(null);
  const previousFlightSearchKey = useRef<string | undefined>(undefined);
  const pendingDateStripSelection = useRef<string | null>(null);
  const pendingDateStripSelectionTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    if (!flightResults || !plan.plan?.key) return;
    if (previousFlightSearchKey.current && previousFlightSearchKey.current !== plan.plan.key) {
      const pendingSearchKey = pendingDateStripSelection.current;
      pendingDateStripSelection.current = null;
      if (pendingDateStripSelectionTimer.current) clearTimeout(pendingDateStripSelectionTimer.current);
      pendingDateStripSelectionTimer.current = undefined;
      const preserveDateStripPreferences = pendingSearchKey != null
        && pendingSearchKey === plan.plan.key;
      if (!preserveDateStripPreferences) {
        setSort("price");
        setFilters(emptyFlightFilters());
      }
      setSortOpen(false);
      setFilterOpen(false);
    }
    previousFlightSearchKey.current = plan.plan.key;
  }, [flightResults, plan.plan?.key]);
  useEffect(() => () => {
    if (pendingDateStripSelectionTimer.current) clearTimeout(pendingDateStripSelectionTimer.current);
    if (flightResultsScrollIndicatorTimer.current) clearTimeout(flightResultsScrollIndicatorTimer.current);
  }, []);
  useEffect(() => {
    if (flightResults || !plan.plan?.key) return;
    if (previousHotelSearchKey.current && previousHotelSearchKey.current !== plan.plan.key) {
      setHotelFilters(emptyHotelFilters());
      setHotelSort(defaultHotelSort);
      setHotelFilterOpen(false);
      setHotelQuickFilter(null);
    }
    previousHotelSearchKey.current = plan.plan.key;
  }, [flightResults, plan.plan?.key]);
  useFocusEffect(useCallback(() => {
    let active = true;
    const ratesRequest = currencyRatesRef.current
      ? Promise.resolve(currencyRatesRef.current)
      : travelApi.currencyRates().then((payload) => payload.rates).catch(() => ({}));
    void Promise.all([
      readCurrencyPreference().catch(() => null),
      travelApi.location().catch(() => null),
      ratesRequest,
    ]).then(([preferredCurrency, location, rates]) => {
      if (!active) return;
      const locale = Intl.DateTimeFormat().resolvedOptions().locale;
      const resolution = resolveDisplayCurrencyContext({
        preferredCurrency,
        ipCountryCode: location?.countryCode,
        locale,
      });
      if (Object.keys(rates).length) currencyRatesRef.current = rates;
      setCurrencyState({ resolution, rates });
    });
    return () => { active = false; };
  }, []));
  const visualTest =
    process.env.EXPO_PUBLIC_VISUAL_TEST === "1" && one(params.visual) === "1";
  const load = useCallback(async () => {
    abortTravelRequest(activeSearch.current, "superseded");
    const controller = new AbortController();
    activeSearch.current = controller;
    const sequence = ++searchSequence.current;
    const requestId = randomUUID();
    hotelPerformance.current?.dispose();
    hotelPerformance.current = null;
    presentationDiagnostics.begin(requestId);
    const clientStartedAt = performance.now();
    if (product === "flight") setFlightFailure("unavailable");
    let deadlineExpired = false;
    const isLatest = () => sequence === searchSequence.current;
    const requestedSearchKey = plan.plan?.key;
    const isCurrent = () => !controller.signal.aborted
      && isLatest()
      && (product !== "flight" || currentFlightSearchKey.current === requestedSearchKey);
    if (!plan.plan) {
      requestInFlight.current = false;
      setStatus("error");
      setMessage(plan.error || "Invalid search");
      return;
    }
    const searchKey = plan.plan.key;
    const sessionRevision = nearbyFareSessionRevision.current;
    if (product === "flight" && flightResultsOwnerKey.current !== searchKey) {
      setResults([]);
      setResultsRequestId(undefined);
      resultsRef.current = [];
      flightResultsOwnerKey.current = undefined;
      setFlightResultsOwner(undefined);
      setServerFlightResultCount(0);
    }
    if (product === "flight") {
      logFlightSearchCheckpoint("flight-search:start", {
        requestId,
        origin: String(plan.plan.payload.origin || ""),
        destination: String(plan.plan.payload.destination || ""),
        tripType: String(plan.plan.payload.tripType || ""),
        platform: Platform.OS,
      });
    }
    requestInFlight.current = true;
    if (product === "hotel") { setHotelProgressivePending(false); setHotelDestinationReselectionRequired(false); }
    setStatus("loading");
    setMessage("");
    if (visualTest) {
      setResultsRequestId(undefined);
      setResults(product === "flight" ? visualFlights : visualHotels);
      resultsRef.current = product === "flight" ? visualFlights : visualHotels;
      if (product === "flight") {
        flightResultsOwnerKey.current = searchKey;
        setFlightResultsOwner(searchKey);
      }
      setStatus("ready");
      requestInFlight.current = false;
      return;
    }
    const stopEventLoopMonitor = __DEV__ && product === "flight"
      ? startFlightSearchEventLoopMonitor()
      : undefined;
    try {
      const response =
        product === "flight"
          ? await withinFlightLoadingDeadline(
              travelApi.searchFlights(plan.plan.payload, { signal: controller.signal, requestId, sandboxDisplay: true }),
              () => {
                deadlineExpired = true;
                abortTravelRequest(controller, "ui-deadline");
              },
            )
          : Platform.OS === "android"
            ? await travelApi.searchHotelsProgressive(plan.plan.payload, null, { signal: controller.signal, requestId, sandboxDisplay: true })
            : await travelApi.searchHotels(plan.plan.payload, { signal: controller.signal, requestId, sandboxDisplay: true });
      if (!isCurrent()) return;
      const validationStartedAt = performance.now();
      const flightAcceptance = product === "flight"
        ? acceptCanonicalResults(response.results as FlightResult[], (result) => validFlight(result, plan.plan!))
        : undefined;
      const hotelAcceptance =
        product === "hotel"
          ? acceptCanonicalResults(
              response.results as HotelResult[],
              safeCanonicalHotelResult,
            )
          : undefined;
      const valid = product === "flight"
        ? flightAcceptance!.accepted
        : hotelAcceptance!.accepted;
      const clientValidationMs = performance.now() - validationStartedAt;
      presentationDiagnostics.accepted(response.requestId, response.results.length, valid.length, clientValidationMs, valid);
      if (product === "flight") {
        setServerFlightResultCount(flightAcceptance!.canonicalCount);
        logFlightSearchCheckpoint("flight-search:validated", { requestId, serverResultCount: flightAcceptance!.canonicalCount, acceptedResultCount: valid.length, rejectedResultIds: flightAcceptance!.rejectedIds, elapsedMs: performance.now() - clientStartedAt, platform: Platform.OS });
        logFlightSearchCheckpoint("flight-search:derived-ready", { requestId, resultCount: valid.length, elapsedMs: performance.now() - clientStartedAt, platform: Platform.OS });
      }
      if (hotelAcceptance && canonicalResultsWereSilentlyLost(hotelAcceptance)) {
        setResults([]);
        resultsRef.current = [];
        setStatus("error");
        setMessage(searchUnavailableMessage(product));
        return;
      }
      if (flightAcceptance && canonicalResultsWereSilentlyLost(flightAcceptance)) {
        setFlightFailure("response");
        setResults([]);
        resultsRef.current = [];
        flightResultsOwnerKey.current = undefined;
        setFlightResultsOwner(undefined);
        setStatus("error");
        setMessage(searchUnavailableMessage(product));
        return;
      }
      setResults(valid);
      resultsRef.current = valid;
      // Use the canonical response ID, including Android's stable progressive
      // trackId. The local diagnostic request ID is not a history identifier.
      journeyEvents.rememberSearch(response.requestId, journeyResponseContext(response));
      setResultsRequestId(response.requestId);
      if (product === "hotel") hotelPerformance.current = nativeHotelPerformance(response.requestId, "results");
      if (product === "flight") {
        flightResultsOwnerKey.current = searchKey;
        setFlightResultsOwner(searchKey);
        mainFlightFareFreshness.current = {
          fetchedAt: Date.now(),
          sessionRevision,
          validUntil: "resultsCacheValidUntil" in response ? response.resultsCacheValidUntil : undefined,
        };
      }
      const presentation = presentSearchResults(product, valid.length, response);
      setStatus(presentation.status);
      presentationDiagnostics.published(valid.length, product === "flight" || !("nextCursor" in response && response.nextCursor));
      setMessage(presentation.message);
      void recordRecentSearchBestEffort(buildRecentSearch(product, plan.plan.payload));
      if (presentation.status !== "error" && product === "hotel" && Platform.OS === "android" && "progressive" in response && response.progressive && response.nextCursor) {
        // The first validated batch is already visible. Subsequent completed
        // pages are merged without navigating away or resetting the list.
        let continuationFailed=false;
        let cursor: string | null = response.nextCursor;
        const merged = new Map((valid as HotelResult[]).map(hotel => [hotel.id, hotel]));
        setHotelProgressivePending(true);
        while (cursor && isCurrent()) {
          try {
            const page = await travelApi.searchHotelsProgressive(plan.plan.payload, cursor, {
              signal: controller.signal, requestId, sandboxDisplay: true, continuationRequestId: response.requestId,
            });
            if (!isCurrent()) return;
            const validationStarted = performance.now();
            const accepted = acceptCanonicalResults(page.results as HotelResult[], safeCanonicalHotelResult);
            presentationDiagnostics.accepted(page.requestId, page.results.length, accepted.accepted.length, performance.now() - validationStarted, accepted.accepted);
            if (canonicalResultsWereSilentlyLost(accepted)) {
              continuationFailed=true;
              setMessage("Some hotels are still unavailable. You can browse the results already loaded.");
              break;
            }
            for (const hotel of accepted.accepted) merged.set(hotel.id, hotel);
            const cumulative = [...merged.values()];
            setResults(cumulative);
            presentationDiagnostics.published(cumulative.length, !page.nextCursor);
            resultsRef.current = cumulative;
            setStatus(cumulative.length ? "ready" : "loading");
            cursor = page.nextCursor ?? null;
          } catch (error) {
            continuationFailed=true;
            if (isCurrent()) {
              const reselect = error instanceof TravelApiError && hotelSearchRequiresDestinationReselection(error);
              setHotelDestinationReselectionRequired(reselect);
              setMessage(reselect ? "You can browse the hotels already loaded. Choose the destination again in Edit search to refresh the remaining results."
                : "Some hotels are still unavailable. You can browse the results already loaded.");
            }
            break;
          }
        }
        if (isCurrent()) {
          setHotelProgressivePending(false);
          setStatus(resultsRef.current.length ? "ready" : continuationFailed ? "error" : "empty");
        }
      } else if (product === "hotel") {
        setHotelProgressivePending(false);
      }

      if (__DEV__ && product === "flight") {
        console.info("[flight-search:client-processing]", {
          requestId,
          resultCount: response.results.length,
          clientValidationMs,
          statePreparationMs: performance.now() - validationStartedAt,
          clientElapsedMs: performance.now() - clientStartedAt,
        });
      }
    } catch (e) {
      if (!isLatest() || (product === "flight" && currentFlightSearchKey.current !== requestedSearchKey)) return;
      if (!deadlineExpired && (controller.signal.aborted || (e instanceof TravelApiError && e.code === "cancelled"))) return;
      if (product === "flight") setFlightFailure(resolveFlightFailureKind(e instanceof TravelApiError ? e.code : undefined, deadlineExpired));
      const reselectHotelDestination = product === "hotel" && e instanceof TravelApiError && hotelSearchRequiresDestinationReselection(e);
      if (product === "hotel") setHotelDestinationReselectionRequired(reselectHotelDestination);
      const failureMessage =
        reselectHotelDestination ? hotelDestinationReselectionMessage : product === "flight" && (deadlineExpired ||
        (e instanceof TravelApiError && e.code === "timeout") ||
        (e instanceof Error && e.message === "flight_loading_deadline"))
          ? "Flight search took too long. Please try again."
          : searchUnavailableMessage(product);
      if (product === "flight") {
        const failure = resolveFlightSearchFailure({
          searchKey: flightResultsOwnerKey.current,
          results: resultsRef.current,
        }, searchKey);
        if (!failure.results.length) {
          setResults([]);
          resultsRef.current = [];
          flightResultsOwnerKey.current = undefined;
          setFlightResultsOwner(undefined);
          setServerFlightResultCount(0);
        }
        setStatus(failure.status);
      } else {
        setStatus(resultsRef.current.length ? "ready" : "error");
      }
      setMessage(failureMessage);
    } finally {
      if (isLatest()) requestInFlight.current = false;
      if (stopEventLoopMonitor) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        console.info("[flight-search:event-loop]", { requestId, ...stopEventLoopMonitor() });
      }
    }
  }, [product, plan.plan?.key, retry, visualTest, presentationDiagnostics]);
  useEffect(() => {
    if (product === "flight" && status === "ready") {
      logFlightSearchCheckpoint("flight-search:render-ready", { resultCount: results.length, platform: Platform.OS });
    }
  }, [product, results.length, status]);
  useEffect(() => {
    const executionKey = `${product}:${plan.plan?.key ?? "invalid"}:${retry}:${visualTest ? "visual" : "live"}`;
    if (searchAbortTimer.current) clearTimeout(searchAbortTimer.current);
    searchAbortTimer.current = undefined;
    if (activeExecutionKey.current !== executionKey) {
      activeExecutionKey.current = executionKey;
      void load();
    }
    return () => {
      searchAbortTimer.current = setTimeout(() => {
        if (activeExecutionKey.current !== executionKey) return;
        searchSequence.current += 1;
        abortTravelRequest(activeSearch.current, "screen-cleanup");
        activeExecutionKey.current = undefined;
      }, 0);
    };
  }, [load, plan.plan?.key, product, retry, visualTest]);
  useFocusEffect(useCallback(() => {
    nearbyFareFocused.current = true;
    setNearbyFareResume((value) => value + 1);
    return () => {
      nearbyFareFocused.current = false;
      nearbyFareGeneration.current += 1;
      nearbyFareRequests.current.forEach((controller) => controller.abort("screen-blur"));
      nearbyFareRequests.current.clear();
    };
  }, []));
  useEffect(() => {
    if (!flightResults) return;
    const subscription = AppState.addEventListener("change", (nextState) => {
      const previousState = nearbyFareAppState.current;
      nearbyFareAppState.current = nextState;
      if (nextState !== "active") {
        nearbyFareGeneration.current += 1;
        nearbyFareRequests.current.forEach((controller) => controller.abort("app-background"));
        nearbyFareRequests.current.clear();
        return;
      }
      if (previousState !== "active") {
        setNearbyFareResume((value) => value + 1);
      }
    });
    return () => subscription.remove();
  }, [flightResults]);
  useEffect(() => {
    if (!flightResults) return;
    return subscribeSession(() => {
      nearbyFareSessionRevision.current += 1;
      nearbyFareGeneration.current += 1;
      nearbyFareCache.current.clear();
      setVerifiedDateFareMemory(undefined);
      setNearbyFareResume((value) => value + 1);
    });
  }, [flightResults]);
  const submitFlightEditSearch = useCallback((nextParams: Record<string, string | undefined>) => {
    const nextPlan = buildSearchPlan("flight", nextParams);
    if (!nextPlan.plan) return;
    if (nextPlan.plan.key === plan.plan?.key) {
      pendingFlightEditTargetKey.current = null;
      setEditSearchOpen(false);
      return;
    }
    pendingFlightEditTargetKey.current = nextPlan.plan.key;
    journeyEvents.workflowDecision("SEARCH_EDIT_APPLIED", resultsRequestId, "/flight-results", {
      editFields: nativeChangedJourneySearchFields("FLIGHT", params, nextParams),
    });
    router.setParams(flightSearchRouteParamPatch(nextParams));
  }, [params, plan.plan?.key, resultsRequestId]);
  const closeFlightEditSearch = useCallback(() => {
    pendingFlightEditTargetKey.current = null;
    setEditSearchOpen(false);
  }, []);
  useEffect(() => {
    const targetKey = pendingFlightEditTargetKey.current;
    if (!editSearchOpen || !targetKey || plan.plan?.key !== targetKey) return;
    pendingFlightEditTargetKey.current = null;
    setEditSearchOpen(false);
  }, [editSearchOpen, plan.plan?.key]);
  const recordHotelSearchEdit = useCallback((nextParams: Record<string, string | undefined>) => {
    const editFields = nativeChangedJourneySearchFields("HOTEL", params, nextParams);
    if (editFields.length) journeyEvents.workflowDecision("SEARCH_EDIT_APPLIED", resultsRequestId, "/hotel-results", { editFields });
  }, [params, resultsRequestId]);
  const submitAndroidHotelEdit = useCallback((nextParams: Record<string, string | undefined>) => {
    const nextPlan = buildSearchPlan("hotel", nextParams);
    if (!nextPlan.plan) return;
    pendingHotelEditParams.current = nextPlan.plan.key === plan.plan?.key ? null : nextParams;
    if (pendingHotelEditParams.current) recordHotelSearchEdit(nextParams);
    setHotelEditSearchOpen(false);
  }, [plan.plan?.key, recordHotelSearchEdit]);
  const finishAndroidHotelEdit = useCallback(() => {
    const nextParams = pendingHotelEditParams.current;
    if (!nextParams) return;
    pendingHotelEditParams.current = null;
    activeSearch.current?.abort("hotel-edit");
    setResults([]);
    resultsRef.current = [];
    setMessage("");
    setHotelFilters(emptyHotelFilters());
    setStatus("loading");
    router.setParams(hotelSearchRouteParamPatch(nextParams));
  }, []);
  const closeHotelEditSearch = useCallback(() => {
    // Android can deliver a Back/onRequestClose while the submitted edit sheet
    // is still animating out. Only a deliberate pre-submit close may cancel.
    if (pendingHotelEditParams.current) return;
    setHotelEditSearchOpen(false);
  }, []);
  const edit = () => {
    if (product === "flight") {
      pendingFlightEditTargetKey.current = null;
      setEditSearchOpen(true);
      return;
    }
    setHotelEditPresentation((presentation) => presentation + 1);
    setHotelEditSearchOpen(true);
  };
  const normalizeFlightPrice = useCallback((result: Pick<FlightResult, "price" | "currency">) => currencyState
    ? convertAmount(result.price, result.currency, currencyState.resolution.resolvedCurrency, currencyState.rates)
    : result.price, [currencyState]);
  const ownedFlightResults = useMemo(() => product === "flight" && plan.plan?.key
    ? flightResultsOwnedBy({ searchKey: flightResultsOwner, results: results as FlightResult[] }, plan.plan.key)
    : [], [flightResultsOwner, plan.plan?.key, product, results]);
  const flightPriceContext = useMemo(() => product === "flight" && currencyState
    ? resolveFlightPriceComparisonContext(ownedFlightResults, currencyState.resolution.resolvedCurrency, normalizeFlightPrice)
    : null, [currencyState, normalizeFlightPrice, ownedFlightResults, product]);
  const evaluateHotel = useCallback(<T,>(stage: "hotel-options" | "hotel-filter" | "hotel-sort" | "hotel-prices", count: number, task: () => T): T =>
    hotelPerformance.current ? hotelPerformance.current.evaluate(stage, count, task) : task(), []);
  const hotelOptionRows = product === "hotel" ? results as HotelResult[] : EMPTY_HOTEL_ROWS;
  const hotelOptionRates = currencyState?.rates ?? EMPTY_HOTEL_RATES;
  const hotelOptionsRollout = useHotelOptionsRollout(product === "hotel");
  const hotelAsyncPresentation = product === "hotel" && hotelOptionsRollout.presentationEnabled;
  const hotelAttempt = JSON.stringify([plan.plan?.key, retry, resultsRequestId]);
  const hotelDestination = String(plan.plan?.payload.destination || "");
  const hotelFilterScope = useMemo(() => ({ attempt: hotelAttempt, destination: hotelDestination, rates: hotelOptionRates }),
    [hotelAttempt, hotelDestination, hotelOptionRates]);
  const observeHotelWork = useCallback((stage: "hotel-options" | "hotel-presentation", event: HotelPresentationObservation) => {
    hotelPerformance.current?.mark(event.phase === "terminal" ? "cooperative-complete" : "work-progress", stage, {
      count: event.inputCount, jobOrdinal: event.jobOrdinal, workUnits: event.units, sliceCount: event.slices,
      ...(event.maximumSliceMs !== null ? { maxSliceMs: event.maximumSliceMs } : {}),
      ...(event.computationMs !== null ? { computationMs: event.computationMs } : {}),
      ...(event.schedulerWaitMs !== null ? { schedulerWaitMs: event.schedulerWaitMs } : {}),
      ...(event.maximumSchedulerWaitMs !== null ? { maxSchedulerWaitMs: event.maximumSchedulerWaitMs } : {}),
      ...(event.outcome ? { category: event.outcome === "complete" ? "success" : event.outcome } : {}),
    });
  }, []);
  const buildSynchronousHotelOptions = useCallback((hotels: readonly HotelResult[], destination: string, rates: ExchangeRates = EMPTY_HOTEL_RATES) =>
    evaluateHotel("hotel-options", hotels.length, () => buildHotelFilterOptions(hotels, destination, rates)), [evaluateHotel]);
  const hotelOptionsState = useHotelFilterOptions({ hotels: hotelOptionRows, destination: hotelDestination, rates: hotelOptionRates,
    attempt: hotelAttempt, cooperative: hotelOptionsRollout.enabled || hotelAsyncPresentation, foreground: hotelOptionsRollout.foreground && status === "ready" },
    { buildSync: buildSynchronousHotelOptions, observe: hotelAsyncPresentation ? event => observeHotelWork("hotel-options", event) : undefined });
  const hotelFilterGeneration = hotelAsyncPresentation ? hotelFilterScope : hotelOptionsState.generation;
  const { filters: hotelFilters, setFilters: setHotelFilters, setOwnedFilters: setOwnedHotelFilters } = useHotelFilterState(hotelFilterGeneration);
  const hotelFacetSnapshot = useHotelFacetSnapshot(hotelAsyncPresentation, hotelFilterScope, hotelOptionsState);
  const hotelOptions = hotelFacetSnapshot.options ?? EMPTY_HOTEL_OPTIONS;
  const hotelScrollIdentity = JSON.stringify([plan.plan?.key, retry, hotelSort, hotelFilters]);
  const [hotelPresentationWindow, setHotelPresentationWindow] = useState({ identity: "", limit: HOTEL_RESULTS_REVEAL_COUNT });
  const requestedHotelLimit = hotelPresentationWindow.identity === hotelScrollIdentity ? hotelPresentationWindow.limit : HOTEL_RESULTS_REVEAL_COUNT;
  const hotelPresentation = useHotelPresentation({ hotels: hotelOptionRows, filters: hotelFilters, sort: hotelSort,
    rates: hotelOptionRates, currency: currencyState?.resolution.resolvedCurrency ?? "USD", visibleLimit: requestedHotelLimit,
    attempt: hotelAttempt, enabled: hotelAsyncPresentation, foreground: hotelOptionsRollout.foreground && status === "ready" },
    { observe: hotelAsyncPresentation ? event => observeHotelWork("hotel-presentation", event) : undefined });
  const hotelPresentationStale = hotelAsyncPresentation && hotelPresentation.status !== "ready";
  // Filtering is independent of facet readiness. Current FX is used immediately;
  // a pending options job cannot temporarily reject every price-filtered rate.
  const hotelFilterEvaluation = useMemo(() => ({ price: { valueForResult: createHotelPriceEvaluator(hotelOptionRates) } }), [hotelOptionRates]);
  const synchronousFilteredHotels = useMemo(() => product === "hotel" && !hotelAsyncPresentation
    ? evaluateHotel("hotel-filter", results.length, () => filterHotels(results as HotelResult[], hotelFilters, hotelFilterEvaluation))
    : EMPTY_HOTEL_ROWS, [hotelFilters, hotelFilterEvaluation, product, results, evaluateHotel, hotelAsyncPresentation]);
  const filteredHotelResults = hotelAsyncPresentation ? hotelPresentation.snapshot?.value.filtered ?? EMPTY_HOTEL_ROWS : synchronousFilteredHotels;
  useEffect(() => {
    const metrics = hotelOptionsState.metrics;
    if (product !== "hotel" || !metrics || hotelAsyncPresentation) return;
    hotelPerformance.current?.mark("cooperative-complete", "hotel-options", { count: results.length, workUnits: metrics.units, sliceCount: metrics.slices,
      ...(metrics.maximumSliceMs !== null ? { maxSliceMs: metrics.maximumSliceMs } : {}),
      ...(metrics.computationMs !== null ? { computationMs: metrics.computationMs } : {}), category: "success" });
  }, [hotelOptionsState.metrics, product, results.length, hotelAsyncPresentation]);
  const sorted = useMemo(() => {
    if (product === "flight") {
      return filterAndSortFlights(
        ownedFlightResults,
        filters,
        sort,
        flightPriceContext?.valueForResult,
        normalizeFlightPrice,
      );
    }
    if (hotelAsyncPresentation) return hotelPresentation.snapshot?.value.sorted ?? EMPTY_HOTEL_ROWS;
    return evaluateHotel("hotel-sort", filteredHotelResults.length, () => sortHotelsForResults(filteredHotelResults, hotelSort, currencyState?.rates));
  }, [filteredHotelResults, ownedFlightResults, filters, hotelSort, sort, product, flightPriceContext, normalizeFlightPrice, currencyState?.rates, evaluateHotel, hotelAsyncPresentation, hotelPresentation.snapshot]);
  useFocusEffect(useCallback(() => {
    const recordDisplayedResults = () => {
      if (hotelAsyncPresentation && hotelPresentation.status !== "ready") return;
      if (!visualTest && (status === "ready" || status === "empty") && AppState.currentState === "active") {
        recordNativeResultsPage(product === "flight" ? "flight" : "hotel", resultsRequestId);
        if (status === "ready") journeyEvents.resultsViewed(resultsRequestId, product === "flight" ? "/flight-results" : "/hotel-results", sorted.length);
      }
    };
    recordDisplayedResults();
    const subscription = AppState.addEventListener("change", state => { if (state === "active") recordDisplayedResults(); });
    return () => subscription.remove();
  }, [product, recordNativeResultsPage, resultsRequestId, sorted.length, status, visualTest, hotelAsyncPresentation, hotelPresentation.status]));
  const hotelScrolling = useHotelResultsScrolling(hotelScrollIdentity, product === "hotel" ? sorted.length : 0);
  useEffect(() => {
    if (hotelAsyncPresentation) setHotelPresentationWindow(current => current.identity === hotelScrollIdentity && current.limit === hotelScrolling.limit
      ? current : { identity: hotelScrollIdentity, limit: hotelScrolling.limit });
  }, [hotelAsyncPresentation, hotelScrollIdentity, hotelScrolling.limit]);
  const renderedHotelLimit = hotelAsyncPresentation ? Math.min(hotelScrolling.limit, hotelPresentation.snapshot?.owner.visibleLimit ?? 0) : hotelScrolling.limit;
  const cheapestHotelId = useMemo(() => product === "hotel"
    ? hotelAsyncPresentation ? hotelPresentation.snapshot?.value.cheapestHotelId ?? null : getLowestPricedHotelId(filteredHotelResults, currencyState?.rates)
    : null, [currencyState?.rates, filteredHotelResults, product, hotelAsyncPresentation, hotelPresentation.snapshot]);
  const flightHighlights = useMemo(() => product === "flight"
    ? deriveFlightResultHighlights(sorted as FlightResult[], normalizeFlightPrice)
    : new Map<string, FlightResultHighlight>(), [normalizeFlightPrice, product, sorted]);
  const flightOptions = useMemo(() => flightFilterOptions(ownedFlightResults, flightPriceContext), [flightPriceContext, ownedFlightResults]);
  const flightSummary = useMemo(() => flightResultsSummary(payload, locale), [locale, plan.plan?.key]);
  useEffect(() => {
    const nextCurrency = currencyState ? flightPriceContext?.identity ?? "unavailable" : null;
    if (nextCurrency && previousComparisonCurrency.current && previousComparisonCurrency.current !== nextCurrency) {
      setFilters((current) => current.maximumPrice != null ? { ...current, maximumPrice: null } : current);
    }
    if (nextCurrency) previousComparisonCurrency.current = nextCurrency;
  }, [currencyState, flightPriceContext?.identity]);
  const activeFilterCount = activeFlightFilterCount(filters, flightOptions);
  useEffect(() => {
    if (!__DEV__ || !flightResults || status !== "ready") return;
    console.info("[flight-search:inventory]", flightInventoryCounts({
      serverResultCount: serverFlightResultCount,
      acceptedResultCount: results.length,
      displayedResultCount: sorted.length,
      activeFilterCount,
      filters,
    }));
  }, [activeFilterCount, filters, flightResults, results.length, serverFlightResultCount, sorted.length, status]);
  const activeHotelFilters = activeHotelFilterCount(hotelFilters, hotelFacetSnapshot.options ?? undefined);
  const hotelDisplayCurrency = currencyState?.resolution.resolvedCurrency ?? "USD";
  const hotelDisplayRates = hotelOptionRates;
  const hotelPriceFilterActive = Boolean(
    hotelOptionsState.status !== "ready" ? (hotelFilters.minimumPrice !== null || hotelFilters.maximumPrice !== null) : hotelOptions.price &&
      ((hotelFilters.minimumPrice !== null &&
        hotelFilters.minimumPrice > hotelOptions.price.minimum) ||
        (hotelFilters.maximumPrice !== null &&
          hotelFilters.maximumPrice < hotelOptions.price.maximum)),
  );
  const hotelPriceShortcutLabel =
    hotelOptions.price && hotelPriceFilterActive
      ? hotelFilters.minimumPrice === null ||
        hotelFilters.minimumPrice <= hotelOptions.price.minimum
        ? `Under ${nativeHotelShortcutPrice(
            hotelFilters.maximumPrice ?? hotelOptions.price.maximum,
            hotelDisplayCurrency,
            hotelDisplayRates,
          )}`
        : hotelFilters.maximumPrice === null ||
            hotelFilters.maximumPrice >= hotelOptions.price.maximum
          ? `${nativeHotelShortcutPrice(
              hotelFilters.minimumPrice,
              hotelDisplayCurrency,
              hotelDisplayRates,
            )}+`
          : `${nativeHotelShortcutPrice(
              hotelFilters.minimumPrice,
              hotelDisplayCurrency,
              hotelDisplayRates,
            )}–${nativeHotelShortcutPrice(
              hotelFilters.maximumPrice,
              hotelDisplayCurrency,
              hotelDisplayRates,
            )}`
      : "Price";
  const hotelStarsShortcutLabel = nativeHotelShortcutStarsLabel(
    hotelFilters.starRatings,
  );
  const hotelFacilitiesShortcutLabel = nativeHotelShortcutOptionLabel(
    "Facilities",
    hotelFilters.facilities,
    hotelOptions.facilities,
  );
  const hotelRoomTypesShortcutLabel = nativeHotelShortcutOptionLabel(
    "Room & bed",
    hotelFilters.roomTypes,
    hotelOptions.roomTypes,
  );
  const flightState = product === "flight" ? resolveFlightResultsState({
    status,
    rawResultCount: ownedFlightResults.length,
    displayedResultCount: sorted.length,
  }) : null;
  const terminalFlightState = flightState === "loading" ? null : flightState;
  const retrySearch = useCallback(() => {
    if (requestInFlight.current) return;
    requestInFlight.current = true;
    setRetry((x) => x + 1);
  }, []);
  const openFlightFilters = (section: FlightFilterSectionName) => {
    if (filterOpen) return;
    flightFiltersAtOpen.current = JSON.stringify(filters);
    setSortOpen(false);
    setFilterSection(section);
    setFilterOpen(true);
  };
  const openFlightSheet = (sheet: "sort" | FlightFilterSectionName) => {
    if (sheet === "sort") {
      if (sortOpen) return;
      setFilterOpen(false);
      setSortOpen(true);
      return;
    }
    openFlightFilters(sheet);
  };
  const scrollToHotelResultsBeginning = useCallback((animated = true) => {
    requestAnimationFrame(() => {
      try {
        hotelResultsListRef.current?.scrollToLocation({ sectionIndex: 0, itemIndex: 1, viewPosition: 0, animated });
      } catch {
        try {
          hotelResultsListRef.current?.scrollToLocation({ sectionIndex: 0, itemIndex: 0, viewPosition: 0, animated: false });
        } catch {
          // The list may be between filter states; the next interaction can scroll normally.
        }
      }
    });
  }, []);
  const startHotelResultsTransition = (animated = true) => {
    scrollToHotelResultsBeginning(animated);
  };
  const changeHotelFilters = (next: SetStateAction<HotelFilters>) => { hotelFilterSessionDirtyRef.current=true; setHotelFilters(next); };
  const changeHotelQuickFilters = (next: SetStateAction<HotelFilters>) => {
    hotelFilterSessionDirtyRef.current = true;
    // Closing the quick sheet is urgent; deriving the filtered result list is
    // a transition so it cannot hold the dismissal in the same render.
    startHotelFilterTransition(() => setOwnedHotelFilters(next));
  };
  const transitionHotelFilters = (next: SetStateAction<HotelFilters>) => { startHotelFilterTransition(() => setHotelFilters(next)); startHotelResultsTransition(false); };
  const completeHotelFilterSession = () => { setHotelFilterOpen(false); if(hotelFilterSessionDirtyRef.current){hotelFilterSessionDirtyRef.current=false;journeyEvents.workflowDecision("SEARCH_FILTER_APPLIED", resultsRequestId, "/hotel-results", {
        filterGroup: "all",
        filterSelections: boundedJourneyFilterSelections([
          { group: "areas", options: hotelFilters.areas },
          { group: "propertyTypes", options: hotelFilters.propertyTypes },
          { group: "roomTypes", options: hotelFilters.roomTypes },
          { group: "bedTypes", options: hotelFilters.bedTypes },
          { group: "meals", options: hotelFilters.meals },
          { group: "cancellation", options: hotelFilters.cancellationPolicies },
          { group: "facilities", options: hotelFilters.facilities },
          { group: "travellerFeatures", options: hotelFilters.travellerFeatures },
          { group: "accessibility", options: hotelFilters.accessibility },
          { group: "stars", options: hotelFilters.starRatings.map(value => String(value)) },
        ]),
      });startHotelResultsTransition(false);} };
  const openHotelFilters = (section: HotelFilterSectionName) => {
    hotelFilterSessionDirtyRef.current=false;
    setHotelFilterSection(section);
    setHotelFilterOpen(true);
  };
  const openHotelQuickFilter = (kind: HotelResultsQuickFilterKind) => { hotelFilterSessionDirtyRef.current=false; setHotelQuickFilter(kind); };
  const closeHotelQuickFilter = () => { setHotelQuickFilter(null); if(hotelFilterSessionDirtyRef.current){hotelFilterSessionDirtyRef.current=false;startHotelResultsTransition(false);} };
  const clearHotelQuickFilter = (kind: Exclude<HotelResultsQuickFilterKind, "sort">) => {
    transitionHotelFilters(current => {
      const next = { ...current };
      if (kind === "price") {
        next.minimumPrice = null;
        next.maximumPrice = null;
      } else if (kind === "stars") {
        next.starRatings = [];
      } else if (kind === "facilities") {
        next.facilities = [];
      } else {
        next.roomTypes = [];
      }
      return next;
    });
  };
  const handleFullFlightFiltersChange = useCallback((next: FlightFilters) => setFilters(next), []);
  const handleQuickFlightFiltersChange = useCallback((next: FlightFilters) => setFilters(next), []);
  const scrollToFlightResultsBeginning = useCallback((animated = true) => {
    requestAnimationFrame(() => {
      try {
        flightResultsListRef.current?.scrollToLocation({ sectionIndex: 0, itemIndex: 0, viewPosition: 0, animated });
      } catch (error) {
        if (__DEV__) console.warn("[flight-results:scroll-to-start]", error);
        try {
          flightResultsListRef.current?.scrollToLocation({ sectionIndex: 0, itemIndex: 0, viewPosition: 0, animated: false });
        } catch (fallbackError) {
          if (__DEV__) console.warn("[flight-results:scroll-to-start-fallback]", fallbackError);
        }
      }
    });
  }, []);
  const clearFlightFilters = useCallback(() => {
    setFilters(emptyFlightFilters());
    scrollToFlightResultsBeginning();
  }, [scrollToFlightResultsBeginning]);
  const clearFlightQuickFilterAndReset = useCallback((group: FlightQuickFilterGroup) => {
    setFilters((current) => clearFlightQuickFilterGroup(current, group));
    scrollToFlightResultsBeginning();
  }, [scrollToFlightResultsBeginning]);
  const completeFullFlightFilters = useCallback(() => {
    if (flightFiltersAtOpen.current !== null && flightFiltersAtOpen.current !== JSON.stringify(filters)) {
      journeyEvents.workflowDecision("SEARCH_FILTER_APPLIED", resultsRequestId, "/flight-results", {
        filterGroup: "all",
        filterSelections: boundedJourneyFilterSelections([
          { group: "stops", options: filters.stops },
          { group: "airlines", options: filters.airlines },
          { group: "fromAirports", options: filters.fromAirports },
          { group: "toAirports", options: filters.toAirports },
          { group: "baggage", options: filters.baggageIncluded ? ["included"] : [] },
          { group: "cancellation", options: filters.refundable ? ["refundable"] : [] },
        ]),
      });
    }
    flightFiltersAtOpen.current = null;
    setFilterOpen(false);
    scrollToFlightResultsBeginning();
  }, [scrollToFlightResultsBeginning, resultsRequestId, filters]);
  const canonicalHotelDestination = String(payload.destination || "");
  const hotelDestinationDisplay = getHotelLocationFieldDisplay(canonicalHotelDestination, locale);
  const hotelSummary = buildHotelResultsSummary({
    destination: hotelDestinationDisplay.primary || canonicalHotelDestination.trim(),
    checkIn: String(payload.checkIn || ""),
    checkOut: String(payload.checkOut || ""),
    guests: Number(payload.guests) || 1,
    rooms: Number(payload.rooms) || 1,
    locale,
  });
  const flightDate = String(payload.departureDate);
  const flightDisplayPrices = useMemo(() => {
    if (product !== "flight" || !currencyState) return new Map<string, DisplayPrice>();
    return new Map((results as FlightResult[]).map((result) => [
      result.id,
      displayPrice(result.price, result.currency, currencyState.resolution.resolvedCurrency, currencyState.rates),
    ]));
  }, [currencyState, product, results]);
  const hotelDisplayPrices = useMemo(() => {
    if (hotelAsyncPresentation) return hotelPresentation.snapshot?.value.prices ?? new Map<string, HotelDisplayPriceSnapshot>();
    if (product !== "hotel" || !currencyState) return new Map<string, HotelDisplayPriceSnapshot>();
    return evaluateHotel("hotel-prices", Math.min(sorted.length, hotelScrolling.limit), () => hotelVisiblePrices(sorted as HotelResult[], hotelScrolling.limit, currencyState.resolution.resolvedCurrency, currencyState.rates));
  }, [currencyState, product, sorted, hotelScrolling.limit, evaluateHotel, hotelAsyncPresentation, hotelPresentation.snapshot]);
  const verifiedFareContextKey = useMemo(() => {
    if (product !== "flight" || !plan.plan || !currencyState) return undefined;
    return verifiedDateFareContextKey(plan.plan.payload, currencyState.resolution.resolvedCurrency);
  }, [currencyState, plan.plan, product]);
  const currentVerifiedDateFares = useMemo<DateStripPriceCandidate[]>(() => {
    if (status !== "ready" || !currencyState
      || mainFlightFareFreshness.current.sessionRevision !== nearbyFareSessionRevision.current) return [];
    return ownedFlightResults.flatMap((result) => {
      const departureDate = calendarIsoFromTimestamp(result.departureTime);
      const displayed = flightDisplayPrices.get(result.id);
      return departureDate === flightDate && displayed && Number.isFinite(displayed.amount) ? [{
        date: departureDate,
        amount: displayed.amount,
        formatted: displayed.formatted,
        accessibilityLabel: displayed.formatted,
      }] : [];
    });
  }, [currencyState, flightDate, flightDisplayPrices, nearbyFareResume, ownedFlightResults, status]);
  useEffect(() => {
    if (!verifiedFareContextKey) {
      setVerifiedDateFareMemory(undefined);
      return;
    }
    setVerifiedDateFareMemory((memory) => rememberVerifiedDateFares(
      memory,
      verifiedFareContextKey,
      currentVerifiedDateFares,
    ));
  }, [currentVerifiedDateFares, verifiedFareContextKey]);
  const flightDateStripPriceByDate = useMemo<Record<string, DateStripPrice>>(() => (
    (nearbyFareIdentity === plan.plan?.key ? nearbyFares : []).reduce<Record<string, DateStripPrice>>((fares, state) => {
      if (state.status !== "success" || !currencyState) return fares;
      const lowest = selectNearbyFareResult(state.fares, normalizeFlightPrice);
      const displayed = lowest && displayPrice(lowest.price, lowest.currency, currencyState.resolution.resolvedCurrency, currencyState.rates);
      if (displayed) fares[state.date] = displayed;
      return fares;
    }, verifiedFareContextKey && verifiedDateFareMemory?.contextKey === verifiedFareContextKey
      ? { ...verifiedDateFareMemory.priceByDate } : {})
  ), [currencyState, nearbyFareIdentity, nearbyFares, normalizeFlightPrice, plan.plan?.key, verifiedDateFareMemory, verifiedFareContextKey]);
  const nearbyFareStateByDate = useMemo(() => Object.fromEntries(
    (nearbyFareIdentity === plan.plan?.key ? nearbyFares : []).map((fare) => [fare.date, fare]),
  ), [nearbyFareIdentity, nearbyFares, plan.plan?.key]);

  const nearbyFareCurrency = currencyState?.resolution.resolvedCurrency;
  useEffect(() => {
    const generation = ++nearbyFareGeneration.current;
    nearbyFareRequests.current.forEach((controller) => controller.abort("search-context-changed"));
    nearbyFareRequests.current.clear();
    const supported = product === "flight"
      && (payload.tripType === "one-way" || payload.tripType === "round-trip")
      && typeof payload.departureDate === "string";
    if (!supported || visualTest || !nearbyFareCurrency || flightResultsOwner !== plan.plan?.key
      || (status !== "ready" && status !== "empty")) {
      setNearbyFares([]);
      setNearbyFareIdentity(undefined);
      return;
    }

    if (!nearbyFareFocused.current || nearbyFareAppState.current === "background" || nearbyFareAppState.current === "inactive") return;

    let active = true;
    const dates = getNearbyFareDates(flightDate);
    const { fetchedAt, validUntil, sessionRevision } = mainFlightFareFreshness.current;
    const comparableResults=ownedFlightResults.filter(result=>!hasDisplayOnlyInventory(result));
    const selected: NearbyFareState = comparableResults.length
      ? { date: flightDate, status: "success", fares: comparableResults.map(({ price, currency }) => ({ price, currency })), fetchedAt, validUntil }
      : { date: flightDate, status: "unavailable", fetchedAt };
    const selectedKey = nearbyFareCacheKey(payload, flightDate, nearbyFareCurrency);
    const cachedSelected = freshNearbyFare(nearbyFareCache.current, selectedKey);
    if (sessionRevision === nearbyFareSessionRevision.current && (!cachedSelected || cachedSelected.fetchedAt <= fetchedAt)) {
      nearbyFareCache.current.set(selectedKey, selected);
    }
    const initial = dates.map((date) => date === flightDate ? selected : freshNearbyFare(
      nearbyFareCache.current, nearbyFareCacheKey(payload, date, nearbyFareCurrency),
    ) ?? { date, status: "loading" as const });
    setNearbyFareIdentity(plan.plan?.key);
    setNearbyFares(initial);
    const pending = prioritizeNearbyDates(dates, flightDate).filter((date) =>
      date !== flightDate && !freshNearbyFare(nearbyFareCache.current, nearbyFareCacheKey(payload, date, nearbyFareCurrency)));
    const isCurrent = () => active && nearbyFareGeneration.current === generation;

    void runNearbyFareQueue(pending, async (date) => {
      if (!isCurrent()) return;
      const key = nearbyFareCacheKey(payload, date, nearbyFareCurrency);
      const controller = new AbortController();
      nearbyFareRequests.current.set(key, controller);
      try {
        const response = await travelApi.lookupNearbyFlightFare(buildNearbyFarePayload(payload, date), { signal: controller.signal });
        if (!isCurrent()) return;
        const fetchedAt = Date.now();
        const next: NearbyFareState = response.fares.length
          ? { date, status: "success", fares: response.fares, fetchedAt, validUntil: response.resultsCacheValidUntil }
          : { date, status: "unavailable", fetchedAt };
        nearbyFareCache.current.set(key, next);
        setNearbyFares((current) => current.map((fare) => fare.date === date ? next : fare));
      } catch {
        if (!isCurrent() || controller.signal.aborted) return;
        const next: NearbyFareState = { date, status: "error", fetchedAt: Date.now() };
        nearbyFareCache.current.set(key, next);
        setNearbyFares((current) => current.map((fare) => fare.date === date ? next : fare));
      } finally {
        if (nearbyFareRequests.current.get(key) === controller) nearbyFareRequests.current.delete(key);
      }
    }, isCurrent);

    return () => {
      active = false;
      nearbyFareRequests.current.forEach((controller) => controller.abort("search-context-changed"));
      nearbyFareRequests.current.clear();
    };
  }, [flightDate, nearbyFareCurrency, nearbyFareResume, flightResultsOwner, ownedFlightResults, plan.plan?.key, product, status, visualTest]);

  const selectNearbyDate = useCallback((nextDepartureDate: string) => {
    if (nextDepartureDate === flightDate) return;
    const returnDate = payload.tripType === "round-trip" && typeof payload.returnDate === "string"
      ? preserveRoundTripDuration(flightDate, payload.returnDate, nextDepartureDate)
      : undefined;
    setSortOpen(false);
    setFilterOpen(false);
    const expectedSearchPlan = buildSearchPlan("flight", {
      ...params,
      departureDate: nextDepartureDate,
      ...(returnDate ? { returnDate } : {}),
    }).plan;
    if (pendingDateStripSelectionTimer.current) clearTimeout(pendingDateStripSelectionTimer.current);
    pendingDateStripSelection.current = expectedSearchPlan?.key ?? null;
    pendingDateStripSelectionTimer.current = setTimeout(() => {
      pendingDateStripSelection.current = null;
      pendingDateStripSelectionTimer.current = undefined;
    }, 10_000);
    router.setParams({ departureDate: nextDepartureDate, ...(returnDate ? { returnDate } : {}) });
    scrollToFlightResultsBeginning(false);
  }, [flightDate, params, payload.returnDate, payload.tripType, scrollToFlightResultsBeginning]);
  const flightDateStrip = (
    payload.tripType === "one-way" || payload.tripType === "round-trip" ? <DateStrip
            date={flightDate}
            priceByDate={flightDateStripPriceByDate}
            fareStateByDate={nearbyFareStateByDate}
            flightResults
            nearbyIntelligence={status === "ready" && (payload.tripType === "one-way" || payload.tripType === "round-trip")}
            displayCurrency={currencyState?.resolution.resolvedCurrency}
            searchIdentity={plan.plan?.key}
            onSelect={selectNearbyDate}
          /> : null
  );
  const filterRail = (product === "flight" ? (
    <FlightResultsQuickControls
      sort={sort}
      clearGroup={clearFlightQuickFilterAndReset}
      activeFilterCount={activeFilterCount}
      airlineCount={filters.airlines.length}
      airportCount={filters.fromAirports.length + filters.toAirports.length}
      stopsCount={filters.stops?.length || Number(filters.maxStops != null)}
      openSheetKind={sortOpen ? "sort" : filterOpen ? filterSection : null}
      openSheet={openFlightSheet}
    />
  ) : (
    <ScrollView horizontal style={s0.hotelFilterRail} showsHorizontalScrollIndicator={false} alwaysBounceHorizontal={false} bounces={false} overScrollMode="never" contentContainerStyle={s0.hotelFilterContent}>
            <>
              <HotelResultsShortcut label="Filter" accessibilityLabel="Filters" count={activeHotelFilters || undefined} icon showChevron={false} expanded={hotelFilterOpen} onPress={() => openHotelFilters("all")} />
              {hotelOptions.price || hotelOptionsState.status !== "ready" ? <HotelResultsShortcut label={hotelPriceShortcutLabel} selected={hotelPriceFilterActive} expanded={hotelQuickFilter === "price"} onPress={() => openHotelQuickFilter("price")} onClear={hotelPriceFilterActive ? () => clearHotelQuickFilter("price") : undefined} /> : null}
              <HotelResultsShortcut label={hotelStarsShortcutLabel} selected={hotelFilters.starRatings.length > 0} expanded={hotelQuickFilter === "stars"} onPress={() => openHotelQuickFilter("stars")} onClear={hotelFilters.starRatings.length ? () => clearHotelQuickFilter("stars") : undefined} />
              <HotelResultsShortcut label={hotelFacilitiesShortcutLabel} selected={hotelFilters.facilities.length > 0} expanded={hotelQuickFilter === "facilities"} onPress={() => openHotelQuickFilter("facilities")} onClear={hotelFilters.facilities.length ? () => clearHotelQuickFilter("facilities") : undefined} />
              <HotelResultsShortcut label={hotelRoomTypesShortcutLabel} selected={hotelFilters.roomTypes.length > 0} expanded={hotelQuickFilter === "roomTypes"} onPress={() => openHotelQuickFilter("roomTypes")} onClear={hotelFilters.roomTypes.length ? () => clearHotelQuickFilter("roomTypes") : undefined} />
            </>
    </ScrollView>
  ));
  const hotelIntroContent = (
    <>
      {hotelAsyncPresentation && status === "ready" && hotelPresentation.status === "pending" ? <View accessibilityLiveRegion="polite">
        <ActivityIndicator size="small" color={theme.textSecondary}/><Text style={{ color: theme.textSecondary }}>{hotelPresentation.snapshot ? "Updating results. Showing previous matches." : "Preparing results…"}</Text>
      </View> : null}
      {hotelAsyncPresentation && status === "ready" && hotelPresentation.status === "error" ? <View accessibilityRole="alert">
        <Text style={{ color: theme.textSecondary }}>{hotelPresentation.snapshot ? "Results could not be updated. Showing previous matches." : "Results could not be prepared."}</Text>
        <Pressable accessibilityRole="button" onPress={hotelPresentation.retry}><Text style={s0.hotelClearFilters}>Retry results</Text></Pressable>
      </View> : null}
      {message && (!flightResults || status === "ready") ? (
        <Text accessibilityRole="alert" style={[s0.notice, { backgroundColor: theme.surface, color: theme.textPrimary, borderColor: flightResults ? theme.border : theme.dark ? theme.border : "#D8E1EC", borderWidth: 1 }]}>
          {message}
        </Text>
      ) : null}
      {product === "hotel" && status === "empty" ? (
        <Empty
          title="No properties found"
          body="Try changing your dates or removing filters."
          retry={() => setRetry((x) => x + 1)}
          edit={edit}
          flightResults={flightResults}
        />
      ) : null}
      {product === "hotel" && status === "error" ? (
        <Empty
          title="Search could not be completed"
          body={message || "Check your connection and try again."}
          retry={hotelDestinationReselectionRequired ? undefined : () => setRetry((x) => x + 1)}
          edit={edit}
          flightResults={flightResults}
        />
      ) : null}
      {status === "ready" && product === "hotel" && sorted.length > 0 ? (
        <>
          {hasGoogleMapsDiscovery(results as HotelResult[]) ? <View style={[s0.hotelAttribution,{backgroundColor:theme.surface,borderColor:theme.border}]}><Text style={{color:theme.textSecondary}}>Hotel discovery data provided by Google Maps</Text></View> : null}
        </>
      ) : null}
      {status === "ready" && product === "hotel" && !hotelPresentationStale && results.length > 0 && sorted.length === 0 ? (
        <View><View style={s0.hotelFilteredEmpty}><Text accessibilityRole="header" style={[s0.foundTitle,{color:theme.textPrimary}]}>No stays match these filters.</Text><Pressable accessibilityRole="button" onPress={()=>transitionHotelFilters(emptyHotelFilters())}><Text style={s0.hotelClearFilters}>Clear filters</Text></Pressable></View></View>
      ) : null}
    </>
  );
  const updateFlightResultsScrollThumb = useCallback((scrollOffset = flightResultsScrollOffsetRef.current) => {
    const viewportHeight = flightResultsViewportHeightRef.current;
    const contentHeight = flightResultsContentHeightRef.current;
    const trackHeight = Math.max(
      0,
      viewportHeight - FLIGHT_RESULTS_SCROLL_INDICATOR_EDGE_INSET - flightResultsScrollIndicatorBottomInset,
    );
    const thumbHeight = Math.min(FLIGHT_RESULTS_SCROLL_THUMB_HEIGHT, trackHeight);
    const maxScroll = Math.max(0, contentHeight - viewportHeight);
    const thumbTravel = Math.max(0, trackHeight - thumbHeight);
    const translateY = maxScroll > 0
      ? Math.min(1, Math.max(0, scrollOffset / maxScroll)) * thumbTravel
      : 0;
    flightResultsScrollThumbRef.current?.setNativeProps({
      style: { height: thumbHeight, transform: [{ translateY }] },
    });
    return maxScroll > 0 && thumbHeight > 0;
  }, [flightResultsScrollIndicatorBottomInset]);
  const showFlightResultsScrollIndicator = useCallback(() => {
    if (flightResultsScrollIndicatorTimer.current) clearTimeout(flightResultsScrollIndicatorTimer.current);
    const scrollable = updateFlightResultsScrollThumb();
    flightResultsScrollThumbRef.current?.setNativeProps({ style: { opacity: scrollable ? 0.55 : 0 } });
  }, [updateFlightResultsScrollThumb]);
  const hideFlightResultsScrollIndicator = useCallback(() => {
    if (flightResultsScrollIndicatorTimer.current) clearTimeout(flightResultsScrollIndicatorTimer.current);
    flightResultsScrollIndicatorTimer.current = setTimeout(() => {
      flightResultsScrollThumbRef.current?.setNativeProps({ style: { opacity: 0 } });
      flightResultsScrollIndicatorTimer.current = undefined;
    }, FLIGHT_RESULTS_SCROLL_INDICATOR_IDLE_MS);
  }, []);

  const hotelResultsListData = useMemo<HotelResultsListItem[]>(() => {
    if (product !== "hotel") return [];
    const data: HotelResultsListItem[] = [HOTEL_RESULTS_INTRO_ITEM];
    if (status === "ready" && sorted.length > 0) data.push(HOTEL_RESULTS_SUMMARY_ITEM, ...(sorted as HotelResult[]).slice(0, renderedHotelLimit));
    return data;
  }, [product, sorted, status, renderedHotelLimit]);
  const hotelCurrencyPending = product === "hotel"
    && status === "ready"
    && (results as HotelResult[]).some(hasHotelPrice)
    && !currencyState;
  if (status === "loading" || hotelCurrencyPending) return <NativeBrandedSearchLoading product={product} includeTopInset={false} />;
  return (
    <SafeAreaView style={[s0.safe, { backgroundColor: flightResults ? (theme.dark ? flightCanvasColor : flightResultsColors.surface) : hotelCanvasColor }]} edges={[]}>
      {flightResults ? (
        <FlightResultsHeader
          route={flightSummary.route}
          secondaryLine={flightSummary.secondaryLine}
          onEdit={edit}
          backgroundColor={theme.dark ? flightCanvasColor : flightResultsColors.surface}
          filterRail={filterRail}
        />
      ) : null}
      {product === "flight" ? (
        <View style={s0.flightResultsListContainer}>
        <Animated.SectionList
          ref={flightResultsListRef}
          keyboardShouldPersistTaps="handled"
          style={[s0.resultsScroll, { backgroundColor: flightCanvasColor }]}
          onLayout={({ nativeEvent }) => {
            flightResultsViewportHeightRef.current = nativeEvent.layout.height;
            updateFlightResultsScrollThumb();
          }}
          onContentSizeChange={(_width, height) => {
            flightResultsContentHeightRef.current = height;
            updateFlightResultsScrollThumb();
          }}
          onScroll={({ nativeEvent }) => {
            flightResultsScrollOffsetRef.current = nativeEvent.contentOffset.y;
            updateFlightResultsScrollThumb(nativeEvent.contentOffset.y);
          }}
          onScrollBeginDrag={showFlightResultsScrollIndicator}
          onScrollEndDrag={hideFlightResultsScrollIndicator}
          onMomentumScrollBegin={showFlightResultsScrollIndicator}
          onMomentumScrollEnd={hideFlightResultsScrollIndicator}
          onViewableItemsChanged={presentationDiagnostics.onViewableItemsChanged}
          sections={[{ data: !flightState ? [null, ...(sorted as FlightResult[])] : [] }]}
          keyExtractor={(item, index) => item ? item.id : `flight-results-intro-${index}`}
          renderItem={({ item, index }) => item === null ? (
            <View style={[s0.flightResultsIntro, { backgroundColor: flightCanvasColor }]}>
              {flightDateStrip}
              {status === "ready" && plan.plan ? <View style={s0.flightAlertOuter}><FlightPriceAlert plan={plan.plan} journeyRequestId={resultsRequestId} flightResults={results as FlightResult[]} available={availability.priceAlerts} displayCurrency={currencyState?.resolution.resolvedCurrency ?? String(plan.plan.payload.currency ?? "USD")} rates={currencyState?.rates ?? {}} onFeedback={setFlightPriceAlertFeedback} /></View> : null}
              <FlightResultsSummaryRow count={sorted.length} />
            </View>
          ) : (
            <View style={s0.flightCardItem}>
              <FlightCard
                result={item}
                openFlightDetails={openFlightDetails}
                requestId={resultsRequestId}
                displayPrice={flightDisplayPrices.get(item.id)}
                displayCurrencyContext={currencyState?.resolution}
                highlight={flightHighlights.get(item.id)}
                params={params}
                locale={locale}
                logInitialMount={index === 1}
              />
            </View>
          )}
          ListEmptyComponent={null}
          ListFooterComponent={terminalFlightState ? (
            <>
              {flightDateStrip}
              <View style={[s0.body, s0.flightResultsBody]}>
                <FlightResultsState
                  state={terminalFlightState}
                  failure={flightFailure}
                  onRetry={retrySearch}
                  onEditSearch={edit}
                  onClearFilters={clearFlightFilters}
                  onAdjustFilters={() => openFlightFilters("all")}
                />
              </View>
            </>
          ) : null}
          showsVerticalScrollIndicator={false}
          automaticallyAdjustsScrollIndicatorInsets={false}
          alwaysBounceVertical={false}
          bounces={false}
          overScrollMode="never"
          scrollEventThrottle={16}
          contentContainerStyle={[
            s0.flightResultsContent,
            { paddingBottom: Math.max(insets.bottom + 16, 16) },
          ]}
          initialNumToRender={FLIGHT_RESULT_INITIAL_RENDER_COUNT}
          maxToRenderPerBatch={FLIGHT_RESULT_RENDER_BATCH_SIZE}
          updateCellsBatchingPeriod={FLIGHT_RESULT_BATCHING_PERIOD_MS}
          windowSize={FLIGHT_RESULT_WINDOW_SIZE}
        />
        <View
          pointerEvents="none"
          testID="flight-results-scroll-indicator"
          style={[s0.flightResultsScrollIndicator, { bottom: flightResultsScrollIndicatorBottomInset }]}
        >
          <View
            ref={flightResultsScrollThumbRef}
            testID="flight-results-scroll-thumb"
            style={[
              s0.flightResultsScrollThumb,
              {
                height: FLIGHT_RESULTS_SCROLL_THUMB_HEIGHT,
                backgroundColor: theme.textSecondary,
                opacity: 0,
              },
            ]}
          />
        </View>

        </View>
      ) : (
        <>
          <HotelResultsHeader destination={hotelSummary.destination} secondaryLine={hotelSummary.secondaryLine} onEdit={edit} backgroundColor={hotelCanvasColor}/>
          <View style={s0.hotelResultsListContainer}>
          <View style={[s0.hotelFilterSectionHeader, { backgroundColor: hotelCanvasColor }]}>
            {filterRail}
          </View>
          <SectionList
            ref={hotelResultsListRef}
            accessibilityState={{ busy: hotelFilterPending || hotelPresentationStale }}
            style={[s0.resultsScroll, { backgroundColor: hotelCanvasColor }]}
            onViewableItemsChanged={presentationDiagnostics.onViewableItemsChanged}
            sections={[{ data: hotelResultsListData }]}
            keyExtractor={(item) => typeof item === "string" ? item : item.id}
            renderItem={({ item }) => {
              if (item === HOTEL_RESULTS_INTRO_ITEM) {
                return <View style={[s0.body, s0.hotelResultsBody, s0.hotelResultsIntro]}>{hotelIntroContent}</View>;
              }
              if (item === HOTEL_RESULTS_SUMMARY_ITEM) {
                return (
                  <View style={s0.hotelResultsBody}>
                    <HotelResultsSummaryRow
                      count={sorted.length}
                      updating={hotelFilterPending || (hotelAsyncPresentation && hotelPresentation.status === "pending")}
                      countLabel={hotelPresentationStale ? hotelPresentation.status === "error" ? "Previous results" : "Updating results" : undefined}
                      sortLabel={hotelSortLabel(hotelAsyncPresentation ? hotelPresentation.snapshot?.owner.sort ?? hotelSort : hotelSort)}
                      expanded={hotelQuickFilter === "sort"}
                      onSort={() => openHotelQuickFilter("sort")}
                    />
                  </View>
                );
              }
              return (
                <View style={s0.hotelResultsCardBody}>
                  <HotelCard
                    result={item}
                    openHotelDetails={openHotelDetails}
                    requestId={resultsRequestId}
                    showCheapestBadge={item.id === cheapestHotelId}
                    params={params}
                    displayPrices={hotelDisplayPrices.get(item.id)}
                    displayCurrencyContext={currencyState?.resolution}
                  />
                </View>
              );
            }}
            ItemSeparatorComponent={() => <View style={s0.hotelResultsItemSeparator} />}
            ListFooterComponent={status === "ready" && sorted.length > 0 && (hotelProgressivePending || hotelScrolling.hasMore) ? (
              <View style={[s0.hotelResultsBody, s0.hotelResultsFooter]}>
                <View accessibilityLiveRegion="polite"><ActivityIndicator size="small" color={theme.textSecondary}/><Text style={{color: theme.textSecondary, textAlign: "center"}}>Loading more hotels…</Text></View>
              </View>
            ) : null}
            alwaysBounceVertical={false}
            bounces={false}
            overScrollMode="never"
            contentContainerStyle={[s0.hotelResultsContent, { paddingBottom: Math.max(insets.bottom + 16, 16) }]}
            onEndReached={hotelScrolling.revealMore}
            onEndReachedThreshold={0.5}
            onScrollBeginDrag={hotelScrolling.beginInteraction}
            onScrollEndDrag={hotelScrolling.endDrag}
            onMomentumScrollBegin={hotelScrolling.beginInteraction}
            onMomentumScrollEnd={hotelScrolling.endInteraction}
            showsVerticalScrollIndicator={true}
            automaticallyAdjustsScrollIndicatorInsets={false}
            scrollIndicatorInsets={{ top: 4, right: 3, bottom: Math.max(insets.bottom, 8), left: 0 }}
            initialNumToRender={HOTEL_RESULTS_REVEAL_COUNT + 2}
            maxToRenderPerBatch={HOTEL_RESULTS_REVEAL_COUNT}
            updateCellsBatchingPeriod={HOTEL_RESULTS_BATCH_PERIOD}
            windowSize={HOTEL_RESULTS_RENDER_WINDOW}
            removeClippedSubviews={false}
          />

          </View>
        </>
      )}
      {product === "flight" ? (
        <>
          <FlightSortSheet visible={sortOpen} sort={sort} onApply={(next) => { if (next !== sort) journeyEvents.workflowDecision("SEARCH_SORT_CHANGED", resultsRequestId, "/flight-results", { sortMode: normalizeJourneySortMode(next), sortChoice: normalizeJourneySortChoice(next) }); setSort(next); setSortOpen(false); scrollToFlightResultsBeginning(); }} onClose={() => setSortOpen(false)} />
          <FlightFilterSheet
            visible={filterOpen}
            section={filterSection}
            filters={filters}
            options={flightOptions}
            results={results as FlightResult[]}
            priceValue={flightPriceContext?.valueForResult}
            currency={flightPriceContext?.currency ?? currencyState?.resolution.resolvedCurrency ?? "USD"}
            priceFilteringReady={flightPriceContext != null}
            onChange={filterSection === "all" ? handleFullFlightFiltersChange : handleQuickFlightFiltersChange}
            onClose={() => setFilterOpen(false)}
            onComplete={completeFullFlightFilters}
          />
        </>
      ) : (
        <>
          <HotelFilterSheet visible={hotelFilterOpen} section={hotelFilterSection} filters={hotelFilters} options={hotelFacetSnapshot.options} optionsError={hotelOptionsState.status === "error"} onRetryOptions={hotelOptionsState.retry} displayCurrency={currencyState?.resolution.resolvedCurrency ?? "USD"} rates={hotelOptionRates} stayNights={hotelStayNightCount(one(params.checkIn),one(params.checkOut))} totalCount={results.length} matchingCount={sorted.length} matchingPending={hotelPresentationStale} optionsUpdating={hotelFacetSnapshot.updating} onChange={changeHotelFilters} onClose={completeHotelFilterSession}/>
          {hotelQuickFilter ? <HotelResultsQuickFilterSheet generation={hotelFilterGeneration} preserveFacetDraft={hotelAsyncPresentation} optionsUpdating={hotelFacetSnapshot.updating} onResetPending={() => { if (hotelQuickFilter !== "sort") clearHotelQuickFilter(hotelQuickFilter); }} kind={hotelQuickFilter} sort={hotelSort} filters={hotelFilters} options={hotelFacetSnapshot.options} optionsError={hotelOptionsState.status === "error"} onRetryOptions={hotelOptionsState.retry} displayCurrency={currencyState?.resolution.resolvedCurrency ?? "USD"} rates={hotelOptionRates} stayNights={hotelStayNightCount(one(params.checkIn),one(params.checkOut))} onSortChange={(next) => { if(next===hotelSort)return;journeyEvents.workflowDecision("SEARCH_SORT_CHANGED", resultsRequestId, "/hotel-results", { sortMode: normalizeJourneySortMode(next), sortChoice: normalizeJourneySortChoice(next) });setHotelSort(next);startHotelResultsTransition(); }} onChange={changeHotelQuickFilters} onClose={closeHotelQuickFilter} /> : null}
        </>
      )}
      {!flightResults ? (
        <HotelEditSearchModal
          key={hotelEditPresentation}
          visible={hotelEditSearchOpen}
          params={params}
          onClose={closeHotelEditSearch}
          onAndroidSubmit={Platform.OS === "android" ? submitAndroidHotelEdit : undefined}
          onBeforeNavigate={recordHotelSearchEdit}
          onAfterClose={Platform.OS === "android" ? finishAndroidHotelEdit : undefined}
        />
      ) : null}
      {flightResults ? (
        <FlightEditSearchModal
          visible={editSearchOpen}
          params={flightEditSearchParams(params)}
          onClose={closeFlightEditSearch}
          onSubmit={submitFlightEditSearch}
        />
      ) : null}
      {flightPriceAlertFeedback ? <PriceTrackingSnackbar key={flightPriceAlertFeedback} feedback={flightPriceAlertFeedback} onDismiss={(feedback) => setFlightPriceAlertFeedback((current) => current === feedback ? null : current)} /> : null}
    </SafeAreaView>
  );
}

function FlightResultsHeader({
  route,
  secondaryLine,
  onEdit,
  backgroundColor,
  filterRail,
}: {
  route: string;
  secondaryLine: string;
  onEdit: () => void;
  backgroundColor: string;
  filterRail: ReactNode;
}) {
  const { theme } = useAppTheme();
  const insets = useSafeAreaInsets();
  return (
    <View
      accessibilityLabel="Flight search summary"
      style={[s0.flightHeader, { backgroundColor }]}
    >
      <View
        accessibilityLabel="Flight route controls"
        style={[
          s0.flightHeaderMainRow,
          {
            paddingLeft: Math.max(insets.left + 6, 6),
            paddingRight: Math.max(insets.right + 10, 10),
          },
        ]}
      >
        <View style={s0.flightHeaderSide}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Go back"
            onPress={() => router.back()}
            style={({ pressed }) => [s0.flightHeaderBack, pressed && s0.flightHeaderControlPressed]}
          >
            <DetailGlassSurface dark={false} variant="hotelLight" style={s0.flightHeaderBackGlass} />
            <ArrowLeft size={25} strokeWidth={2} color="#0F172A" />
          </Pressable>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Edit flight search. ${route}. ${secondaryLine}`}
          onPress={onEdit}
          style={({ pressed }) => [
            s0.flightRouteSummaryCard,
            {
              backgroundColor: theme.dark ? theme.surface : flightResultsColors.canvas,
              borderColor: theme.dark ? theme.border : "#D8E1EC",
            },
            pressed && s0.flightRouteSummaryCardPressed,
          ]}
        >
          <View style={s0.flightRouteSummaryCopy}><Text numberOfLines={1} style={[s0.flightRouteSummaryText, { color: theme.textPrimary }]}>{route}</Text><Text numberOfLines={1} ellipsizeMode="tail" style={[s0.flightRouteSummarySecondary, { color: theme.dark ? theme.textSecondary : flightResultsColors.headerSecondary }]}>{secondaryLine}</Text></View>
          <View accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={s0.flightRouteSummaryEdit}><DetailGlassSurface dark={false} variant="hotelLight" style={s0.flightRouteSummaryEditGlass} /><SquarePen size={16} strokeWidth={2.2} color="#0F172A" /></View>
        </Pressable>
      </View>
      <View
        accessibilityLabel="Flight result filters"
        style={[
          s0.flightHeaderFilterRail,
          { borderBottomColor: theme.dark ? theme.border : "#D8E1EC" },
        ]}
      >
        {filterRail}
      </View>
    </View>
  );
}
function HotelResultsHeader({
  destination,
  secondaryLine,
  onEdit,
  backgroundColor,
}: {
  destination: string;
  secondaryLine: string;
  onEdit: () => void;
  backgroundColor: string;
}) {
  const { theme } = useAppTheme();
  const insets = useSafeAreaInsets();
  return (
    <View
      accessibilityLabel="Hotel search summary"
      style={[
        s0.hotelHeader,
        {
          backgroundColor,
          paddingLeft: Math.max(insets.left + 6, 6),
          paddingRight: Math.max(insets.right + 10, 10),
        },
      ]}
    >
      <View style={s0.hotelHeaderMainRow}>
        <View style={s0.hotelHeaderSide}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Go back"
            onPress={() => router.back()}
            style={({ pressed }) => [s0.hotelHeaderBack, pressed && s0.hotelHeaderControlPressed]}
          >
            <DetailGlassSurface dark={false} variant="hotelLight" style={s0.hotelHeaderBackGlass} />
            <ArrowLeft size={25} strokeWidth={2} color="#0F172A" />
          </Pressable>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Edit hotel search. ${destination}. ${secondaryLine}`}
          onPress={onEdit}
          style={({ pressed }) => [
            s0.hotelSummaryCard,
            {
              backgroundColor: theme.surface,
              borderColor: theme.dark ? theme.border : "#D8E1EC",
            },
            pressed && s0.hotelSummaryCardPressed,
          ]}
        >
          <View style={s0.hotelSummaryText}>
            <Text
              numberOfLines={1}
              ellipsizeMode="tail"
              style={[s0.hotelSummaryDestination, { color: theme.textPrimary }]}
            >
              {destination}
            </Text>
            <Text
              numberOfLines={1}
              ellipsizeMode="tail"
              style={[s0.hotelSummarySecondary, { color: theme.textSecondary }]}
            >
              {secondaryLine}
            </Text>
          </View>
          <View
            accessible={false}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={s0.hotelSummaryEditSlot}
          >
            <DetailGlassSurface dark={false} variant="hotelLight" style={s0.hotelSummaryEditGlass} />
            <SquarePen size={16} strokeWidth={2.2} color="#0F172A" />
          </View>
        </Pressable>
      </View>
    </View>
  );
}
const HotelResultsShortcut = ({ label, accessibilityLabel, icon = false, showChevron = true, count, selected, expanded = false, onPress, onClear }: {
  label: string; accessibilityLabel?: string; icon?: boolean; showChevron?: boolean; count?: number; selected?: boolean; expanded?: boolean; onPress: () => void; onClear?: () => void;
}) => {
  const { theme } = useAppTheme();
  const active = selected ?? Boolean(count);
  const selectedVisual = Boolean(selected);
  const foreground = theme.dark ? theme.textPrimary : "#142033";
  const selectedForeground = "#FFFFFF";
  const chevron = theme.dark ? theme.textSecondary : "#64748B";
  const border = theme.dark ? theme.border : "#D8E1EC";
  const surface = theme.dark ? theme.surface : "#FFFFFF";
  const selectedSurface = "#142033";
  const countBackground = theme.dark ? theme.background : "#F1F5F9";
  const controlAccessibilityLabel = `${accessibilityLabel ?? label}${active ? ", selected" : ""}${count ? `, ${count} active` : ""}`;
  return (
    <View style={s0.hotelShortcutTouchTarget}>
      <View style={[
        s0.hotelShortcut,
        {
          borderColor: selectedVisual ? selectedSurface : border,
          backgroundColor: selectedVisual ? selectedSurface : surface,
        },
      ]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={controlAccessibilityLabel}
          accessibilityState={{ expanded, selected: active }}
          onPress={onPress}
          style={({ pressed }) => [
            s0.hotelShortcutMainAction,
            onClear ? s0.hotelShortcutMainActionWithClear : null,
            pressed && !theme.dark ? s0.hotelShortcutPressed : null,
          ]}
        >
          {icon ? <SlidersHorizontal accessible={false} size={16} strokeWidth={2.2} color={selectedVisual ? selectedForeground : foreground} /> : null}
          <Text numberOfLines={1} style={[s0.hotelShortcutLabel, { color: selectedVisual ? selectedForeground : foreground }]}>{label}</Text>
          {count ? <View style={[s0.hotelShortcutCount, { backgroundColor: countBackground }]}><Text style={[s0.hotelShortcutCountText, { color: foreground }]}>{count}</Text></View> : null}
          {showChevron && !onClear ? <ChevronDown accessible={false} size={13} strokeWidth={1.9} color={chevron} style={expanded ? s0.hotelShortcutChevronExpanded : undefined} /> : null}
        </Pressable>
        {selectedVisual && onClear ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Clear ${label} filter`}
            hitSlop={8}
            onPress={onClear}
            style={({ pressed }) => [s0.hotelShortcutClear, pressed ? s0.hotelShortcutClearPressed : null]}
          >
            <X accessible={false} size={13} strokeWidth={2} color={selectedForeground} />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
};

function FlightCard({
  result, openFlightDetails, requestId, displayPrice: fare, displayCurrencyContext, highlight, params, locale, logInitialMount,
}: {
  result: FlightResult;
  openFlightDetails: ReturnType<typeof useFlightDetailsNavigation>;
  requestId?: string;
  displayPrice?: DisplayPrice;
  displayCurrencyContext?: DisplayCurrencyResolution;
  highlight?: FlightResultHighlight;
  params: Record<string, string | string[]>;
  locale: MobileLocale;
  logInitialMount: boolean;
}) {
  const { theme } = useAppTheme();
  const ui = useFlightResultsUi(sharedUi);
  const supportTextColor = theme.dark ? flightSupportText.dark : flightSupportText.light;
  const metadataTextColor = theme.dark ? theme.textPrimary : flightResultsColors.cardMetadata;
  const metadataIconColor = theme.dark ? flightSupportText.dark : flightResultsColors.secondary;
  const priceColor = theme.dark ? theme.textPrimary : flightResultsColors.cardPrice;
  useEffect(() => {
    if (logInitialMount) {
      logFlightSearchCheckpoint("flight-search:initial-card-mounted", { platform: Platform.OS });
    }
  }, [logInitialMount]);
  const requestedTripType = one(params.tripType);
  const tripType = requestedTripType === "round-trip" || requestedTripType === "multi-city"
    ? requestedTripType
    : "one-way";
  const journeys = flightCardJourneys(result, tripType);
  const operatingCarrierPresentation = flightOperatingCarrierPresentation(result);
  const flightNumber = result.flightNumber?.trim();
  const highlightLabel = highlight === "Best" ? "Best value" : highlight;
  const highlightUsesGreen = highlight === "Best" || highlight === "Cheapest";
  const highlightBackgroundColor = highlightUsesGreen
    ? theme.dark ? "#153D2A" : "#E3F6EA"
    : theme.dark ? "#173568" : "#EEF4FF";
  const highlightTextColor = highlightUsesGreen
    ? theme.dark ? "#8BE0B0" : "#157347"
    : theme.dark ? "#8FB5FF" : ui.blue;
  const baggageSummary = summarizeBaggage(result.baggageInfo) ?? "Review policy";
  const cabinSummary = formatCabinClass(result.cabinClass);
  const fareRulesSummary = summarizeFareRules(result.refundInfo) ?? "Review booking rules";
  const baggageAccessibility = result.baggageInfo?.trim() || baggageSummary;
  const fareRulesAccessibility = result.refundInfo?.trim() || fareRulesSummary;
  const providerFare = flightProviderFarePresentation(fare);
  const labels = flightResultsCopy(locale);
  const mainPriceBasis = flightMainPriceBasis(fare, labels);
  const fareAccessibility = `${fare?.accessibilityLabel ?? "price unavailable"}${mainPriceBasis ? `, ${mainPriceBasis.accessibilityText}` : ""}${providerFare ? `, provider price ${providerFare.accessibilityLabel}` : ""}`;
  const openDetails = () => {
    if (hasDisplayOnlyInventory(result)) return;
    openFlightDetails(() => buildFlightDetailParams({ searchParams: params, result, requestId }), {
      requestId,
      offerId: result.id,
      provider: result.provider,
      ...(fare && Number.isFinite(fare.amount) && fare.amount > 0 && /^[A-Z]{3}$/.test(fare.currency)
        ? { observedResult: { label: result.airlineName, provider: result.provider, amount: fare.amount,
            currency: fare.currency, priceBasis: "total" } }
        : {}),
    });
  };
  const cardAccessibilityLabel = `View flight details for ${result.airlineName}, ${journeys.map((journey) => flightCardJourneyAccessibility(journey, clock)).join(", ")}, ${fareAccessibility}`;
  return (
    <Pressable disabled={hasDisplayOnlyInventory(result)}
      accessibilityRole="button"
      accessibilityLabel={cardAccessibilityLabel}
      accessibilityHint="Opens Kurioticket flight details"
      onPress={openDetails}
      style={({ pressed }) => [
        s0.card,
        {
          backgroundColor: theme.surface,
          borderColor: theme.dark ? theme.border : "#D8E1EC",
          shadowColor: theme.dark ? "#000000" : "#0F172A",
        },
        pressed && s0.flightCardPressed,
      ]}
    >
      <View style={s0.flightMain}>
        <View style={s0.flightIdentityLayout}>
          <View style={s0.airlineLogoColumn}>
            <AirlineLogo
              airlineName={result.airlineName}
              logoUrl={result.airlineLogo}
              variant="compact-result-card"
              allowRemoteSvg={process.env.EXPO_PUBLIC_DISABLE_REMOTE_AIRLINE_SVG !== "1"}
            />
          </View>
          <View style={s0.flightDetails}>
            <View style={s0.airlineHeader}>
              <View
                style={s0.airlineCopy}
                accessibilityLabel={`${result.airlineName}${flightNumber ? `, ${flightNumber}` : ""}${operatingCarrierPresentation ? `, ${operatingCarrierPresentation.accessibilityText}` : ""}`}
              >
                <Text style={[s0.airlineName, { color: theme.textPrimary }]} numberOfLines={2} ellipsizeMode="tail">
                  {result.airlineName}
                </Text>
                {flightNumber ? (
                  <Text style={[s0.flightNumber, { color: supportTextColor }]} numberOfLines={1} ellipsizeMode="tail">
                    {flightNumber}
                  </Text>
                ) : null}
                {operatingCarrierPresentation ? (
                  <Text style={[s0.operatingCarrierText, { color: supportTextColor }]} numberOfLines={1} ellipsizeMode="tail">
                    {operatingCarrierPresentation.text}
                  </Text>
                ) : null}
              </View>
              {highlight ? (
                <View style={s0.identityActions}>
                  <View
                    accessible
                    accessibilityLabel={`${highlightLabel} flight result`}
                    style={[s0.resultBadge, { backgroundColor: highlightBackgroundColor }]}
                  >
                    <Text numberOfLines={1} style={[s0.resultBadgeText, { color: highlightTextColor }]}>{highlightLabel}</Text>
                  </View>
                </View>
              ) : null}
            </View>
          </View>
        </View>
        <View style={s0.journeyList}>
          {journeys.map((journey, index) => (
            <FlightJourneyRow key={`${journey.label}-${index}`} label={journey.label} leg={journey.leg} locale={locale} />
          ))}
        </View>
      </View>
      <View style={[s0.flightCardFooter, { borderTopColor: theme.dark ? theme.border : flightResultsColors.cardDivider }]}> 
        <View style={s0.flightLowerSection}>
          <View
            accessible
            accessibilityLabel={`${labels.baggage}: ${baggageAccessibility}. ${labels.cabin}: ${cabinSummary}. ${labels.fareRule}: ${fareRulesAccessibility}.`}
            style={s0.flightMetadataRegion}
          >
            <View style={s0.flightMetadataItem}>
              <Luggage accessible={false} size={15} strokeWidth={2.4} color={metadataIconColor}/>
              <Text style={[s0.flightMetadataText, { color: metadataTextColor }]}>
                <Text style={[s0.flightMetadataLabel, { color: metadataTextColor }]}>{labels.baggage}:</Text>{" "}
                {baggageSummary}
              </Text>
            </View>
            <View style={s0.flightMetadataItem}>
              <Armchair accessible={false} size={15} strokeWidth={2.4} color={metadataIconColor}/>
              <Text style={[s0.flightMetadataText, { color: metadataTextColor }]}>
                <Text style={[s0.flightMetadataLabel, { color: metadataTextColor }]}>{labels.cabin}:</Text>{" "}
                {cabinSummary}
              </Text>
            </View>
            <View style={s0.flightMetadataItem}>
              <FileText accessible={false} size={15} strokeWidth={2.4} color={metadataIconColor}/>
              <Text style={[s0.flightMetadataText, { color: metadataTextColor }]}>
                <Text style={[s0.flightMetadataLabel, { color: metadataTextColor }]}>{labels.fareRules}:</Text>{" "}
                {labels.review}
              </Text>
            </View>
          </View>
          <View style={s0.flightCommercialRegion}>
            <Text accessible={false} style={[s0.bigPrice, { color: priceColor }]} numberOfLines={1}>
              {fare?.formatted ?? "—"}
            </Text>
            <View accessible={false} style={s0.flightDetailsAffordance}>
              <Text accessible={false} style={[s0.flightDetailsAffordanceText, { color: theme.dark ? "#8FB5FF" : ui.blue }]} numberOfLines={1}>
                {labels.viewDeals}
              </Text>
              <ChevronRight accessible={false} size={16} strokeWidth={2.2} color={theme.dark ? "#8FB5FF" : ui.blue}/>
            </View>
          </View>
        </View>
      </View>
    </Pressable>
  );
}
function FlightJourneyRow({ label, leg, locale }: { label: string; leg: FlightCardLeg; locale: MobileLocale }) {
  const { theme } = useAppTheme();
  const ui = useFlightResultsUi(sharedUi);
  const supportTextColor = theme.dark ? flightSupportText.dark : flightSupportText.light;
  const stopLabel = leg.stops
    ? `${leg.stops} stop${leg.stops === 1 ? "" : "s"}`
    : "Nonstop";
  const intlLocale = mobileLocales.find((option) => option.code === locale)?.intl ?? "en-US";
  const departureDate = providerLocalFlightDate(leg.departureTime, intlLocale);
  const arrivalDate = providerLocalFlightDate(leg.arrivalTime, intlLocale);
  // Android can shrink lineHeight-constrained text below minimumFontScale
  // (react-native#52642). Keep the readable design size; retain iOS fitting.
  return (
    <View
      style={s0.journeyBlock}
      accessible
      accessibilityLabel={`${label.toLowerCase()}: ${clock(leg.departureTime)} ${leg.originAirport}${departureDate ? `, ${departureDate}` : ""} to ${clock(leg.arrivalTime)} ${leg.destinationAirport}${arrivalDate ? `, ${arrivalDate}` : ""}, ${leg.duration}, ${stopLabel}`}
    >
      <Text style={[s0.journeyLabel, { color: theme.dark ? "#8FB5FF" : flightResultsColors.journeyLabel }]}>{label}</Text>
      <View style={s0.journeyPrimaryRow}>
        <View style={s0.departureColumn}>
          <Text style={[s0.time, { color: theme.textPrimary }]} numberOfLines={1} adjustsFontSizeToFit={Platform.OS === "ios"} minimumFontScale={0.85}>{clock(leg.departureTime)}</Text>
        </View>
        <View style={s0.timelineColumn} accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Text style={[s0.journeyDuration, { color: theme.textPrimary }]} numberOfLines={1} adjustsFontSizeToFit={Platform.OS === "ios"} minimumFontScale={0.85}>{leg.duration}</Text>
        </View>
        <View style={[s0.arrivalColumn, s0.rightColumnContract]}>
          <Text style={[s0.time, { color: theme.textPrimary }]} numberOfLines={1} adjustsFontSizeToFit={Platform.OS === "ios"} minimumFontScale={0.85}>{clock(leg.arrivalTime)}</Text>
        </View>
      </View>
      <View style={s0.journeyRouteRow}>
        <View style={s0.departureColumn}>
          <Text style={[s0.airportCode, { color: theme.textPrimary }]} numberOfLines={1}>{leg.originAirport}</Text>
          {departureDate ? <Text style={[s0.airportDate, { color: supportTextColor }]} numberOfLines={1}>{departureDate}</Text> : null}
        </View>
        <View style={s0.timelineColumn} accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <View style={s0.routeTrack}>
            <View style={[s0.routeDot, { backgroundColor: theme.textSecondary }]} />
            <View style={[s0.line, { backgroundColor: theme.border }]} />
            <PlaneTakeoff accessible={false} size={14} strokeWidth={2} color={theme.dark ? "#8FB5FF" : ui.blue} />
            <View style={[s0.line, { backgroundColor: theme.border }]} />
            <View style={[s0.routeDot, { backgroundColor: theme.textSecondary }]} />
          </View>
        </View>
        <View style={[s0.arrivalColumn, s0.rightColumnContract]}>
          <Text style={[s0.airportCode, { color: theme.textPrimary }]} numberOfLines={1}>{leg.destinationAirport}</Text>
          {arrivalDate ? <Text style={[s0.airportDate, { color: supportTextColor }]} numberOfLines={1}>{arrivalDate}</Text> : null}
        </View>
      </View>
      <View style={s0.journeyStopRow}>
        <View style={s0.departureColumn} />
        <View style={s0.timelineColumn} accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Text style={[s0.stopLabel, { color: supportTextColor }]} numberOfLines={1}>{stopLabel}</Text>
        </View>
        <View style={s0.arrivalColumn} />
      </View>
    </View>
  );
}
const HotelCard = memo(function HotelCard({
  result,
  openHotelDetails,
  requestId,
  showCheapestBadge,
  params,
  displayPrices,
  displayCurrencyContext,
}: {
  result: HotelResult;
  openHotelDetails: ReturnType<typeof useHotelDetailsNavigation>;
  requestId?: string;
  showCheapestBadge: boolean;
  params: Record<string, string | string[]>;
  displayPrices?: HotelDisplayPriceSnapshot;
  displayCurrencyContext?: DisplayCurrencyResolution;
}) {
  const { theme } = useAppTheme();
  const { toggleHotel } = useSavedActions();
  const saved = useSavedSelection(value => isSavedHotel(value, result.id));
  const { width: viewportWidth } = useWindowDimensions();
  const compact = viewportWidth < 430;
  const compactCardMinHeight = Math.round((viewportWidth - 32) * 0.7);
  const gallery = useMemo(() => [...new Set([...(result.imageUrls ?? []), result.imageUrl].filter((uri): uri is string => typeof uri === "string" && /^https?:\/\//i.test(uri)))], [result.imageUrl, result.imageUrls]);
  const [failedImages,setFailedImages]=useState<string[]>([]);
  const usableGallery=gallery.filter(uri=>!failedImages.includes(uri));
  const [activeImage,setActiveImage]=useState(0);
  useEffect(()=>{if(activeImage>=usableGallery.length)setActiveImage(0);},[activeImage,usableGallery.length]);
  const score = result.reviewScore == null
    ? null
    : result.reviewScore * (10 / (result.reviewScale || 10));
  const classificationStars = result.classificationStars || 0;
  const hasPrice = hasHotelPrice(result);
  const mealPlan=result.catalogueProfile?.mealPlan?.trim();
  const policy=[result.catalogueProfile?.cancellationPolicy,result.catalogueProfile?.paymentPolicy].filter((value):value is string=>Boolean(value?.trim()));
  const openHotel = () => {
    if (hasDisplayOnlyInventory(result)) return;
    const observation = nativeHotelPerformance(requestId, "details");
    observation.mark("handler-entry", "hotel-details");
    observation.dispose();
    if (result.searchPolicy.action.kind === "provider") {
      void Linking.openURL(result.searchPolicy.action.href);
      return;
    }
    openHotelDetails(() => ({
      ...Object.fromEntries(
        Object.entries(params).map(([k, v]) => [k, one(v) || ""]),
      ),
      result: JSON.stringify(result),
      journeyRequestId: requestId ?? "",
      hotelResultsStack: "1",
      hotelDisplayPrices: displayPrices ? JSON.stringify(displayPrices) : "",
      displayCurrencyContext: displayCurrencyContext ? JSON.stringify(displayCurrencyContext) : "",
    }), {
      requestId,
      sourcePage: "/hotel-results",
      offerId: result.id,
      ...(typeof result.pricePerNight === "number" && result.pricePerNight > 0
        && typeof result.currency === "string" && /^[A-Z]{3}$/.test(result.currency) ? {
          observedResult: {
            label: result.name, provider: result.provider,
            amount: result.pricePerNight, currency: result.currency, priceBasis: "per_night",
            ...(typeof result.totalPrice === "number" && result.totalPrice > 0 ? { totalAmount: result.totalPrice } : {}),
          },
        } : {}),
    });
  };
  const shareHotel = () => {
    const message = hasPrice
      ? `${result.name} — ${result.location} — ${displayPrices?.nightly?.formatted ?? money(result.currency, result.pricePerNight)}/night`
      : `${result.name} — ${result.location} — Price unavailable`;
    void shareNativeResult({share:()=>Share.share({ message }),product:"HOTEL",resultId:result.id,requestId}).catch(() => undefined);
  };
  return (
    <Pressable disabled={hasDisplayOnlyInventory(result)}
      accessible={false}
      onPress={openHotel}
      style={({ pressed }) => [
        s0.hotelCard,
        { backgroundColor: theme.surface, borderColor: theme.dark ? theme.border : "#D8E1EC", shadowColor: theme.dark ? "#000000" : "#18305B" },
        compact && { minHeight: compactCardMinHeight },
        pressed && s0.hotelCardPressed,
      ]}
    >
      <View style={[s0.hotelImageWrap, compact && s0.hotelImageWrapCompact]}>
        {usableGallery[activeImage] ? (
          <Image source={{ uri: usableGallery[activeImage] }} onError={()=>setFailedImages(values=>[...values,usableGallery[activeImage]])} style={s0.hotelImage} />
        ) : (
          <View accessibilityLabel="Hotel image unavailable" style={[s0.hotelImage,s0.hotelImageUnavailable]}><Text style={[s0.hotelImageUnavailableText,{color:theme.textSecondary}]}>Image unavailable</Text></View>
        )}
        {usableGallery.length>1?<>
          <Pressable disabled={hasDisplayOnlyInventory(result)} accessibilityRole="button" accessibilityLabel={`Previous photo of ${result.name}`} onPress={(event)=>{event.stopPropagation();setActiveImage(index=>(index-1+usableGallery.length)%usableGallery.length);}} style={[s0.galleryControl,s0.galleryPrevious]}>
            <View accessible={false} importantForAccessibility="no-hide-descendants" pointerEvents="none" style={[s0.galleryChevronStack,s0.galleryIconPrevious]}>
              <ChevronLeft accessible={false} color={HOTEL_GALLERY_CHEVRON_CONTRAST} size={20} strokeWidth={4} style={s0.galleryChevronUnderlay}/>
              <ChevronLeft accessible={false} color="white" size={20} strokeWidth={2.2}/>
            </View>
          </Pressable>
          <Pressable disabled={hasDisplayOnlyInventory(result)} accessibilityRole="button" accessibilityLabel={`Next photo of ${result.name}`} onPress={(event)=>{event.stopPropagation();setActiveImage(index=>(index+1)%usableGallery.length);}} style={[s0.galleryControl,s0.galleryNext]}>
            <View accessible={false} importantForAccessibility="no-hide-descendants" pointerEvents="none" style={[s0.galleryChevronStack,s0.galleryIconNext]}>
              <ChevronRight accessible={false} color={HOTEL_GALLERY_CHEVRON_CONTRAST} size={20} strokeWidth={4} style={s0.galleryChevronUnderlay}/>
              <ChevronRight accessible={false} color="white" size={20} strokeWidth={2.2}/>
            </View>
          </Pressable>
        </>:null}
        {usableGallery.length ? <View pointerEvents="none" style={s0.overlay}>
          <DetailGlassSurface dark={false} variant="hotelLight" style={s0.overlayGlass} />
          <Text style={s0.overlayText}>
            {activeImage+1} / {usableGallery.length}
          </Text>
        </View>:null}
      </View>
      <View style={[s0.hotelCopy, compact && s0.hotelCopyCompact]}>
        <View style={s0.hotelTitleRow}>
          <Text numberOfLines={2} style={[s0.hotelName,{color:theme.textPrimary}]}>{result.name}</Text>
        </View>
        <View style={[s0.hotelActions, compact && s0.hotelActionsCompact]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={saved ? `Remove ${result.name} from saved` : `Save ${result.name}`}
            accessibilityState={{ selected: saved }}
            disabled={hasDisplayOnlyInventory(result) || (!hasPrice && !saved)}
            onPress={(event) => { event.stopPropagation(); void toggleHotel(result, params, requestId); }}
            style={[s0.hotelAction, s0.hotelSaveAction]}
          >
            <Heart
              accessible={false}
              size={20}
              strokeWidth={androidFavoriteColors.strokeWidth}
              color={saved ? androidFavoriteColors.savedStroke : androidFavoriteColors.unsavedStroke}
              fill={saved ? androidFavoriteColors.savedFill : androidFavoriteColors.unsavedFill}
            />
          </Pressable>
          <Pressable disabled={hasDisplayOnlyInventory(result)}
            accessibilityRole="button"
            accessibilityLabel={`Share ${result.name}`}
            onPress={(event) => { event.stopPropagation(); shareHotel(); }}
            style={[s0.hotelAction, s0.hotelShareAction]}
          >
            <Share2 accessible={false} size={20} strokeWidth={androidFavoriteColors.strokeWidth} color={theme.dark ? theme.icon : androidFavoriteColors.shareStroke} />
          </Pressable>
        </View>
        {showCheapestBadge && hasPrice ? (
          <View style={s0.hotelBadge}><Badge green>Cheapest</Badge></View>
        ) : null}
        {classificationStars > 0 ? <Text accessibilityLabel={`${classificationStars} star hotel`} style={s0.stars}>
          {"★".repeat(classificationStars)}
        </Text> : null}
        <View style={s0.hotelLocation}>
          <MapPin accessible={false} size={14} strokeWidth={2} color={colors.blue} />
          <Text numberOfLines={1} ellipsizeMode="tail" style={s0.hotelLocationText}>{result.location}</Text>
        </View>
        {result.provider === "KAYAK sandbox" ? <Text style={[s0.hotelLocationNotice, { color: theme.textSecondary }]}>Provider test location — not verified for travel.</Text> : null}
        {score == null ? null : (
          <Text style={[s0.review,{color:theme.textPrimary}]}>
            <Text style={s0.score}>{score.toFixed(1)}</Text>{" "}
            {result.reviewSentiment?.trim() || ""}
            {result.reviewCount ? `  ·  ${result.reviewCount.toLocaleString()} reviews` : ""}
          </Text>
        )}
        <HotelCardAmenityList amenities={result.amenities} />
        {mealPlan && !(/^breakfast/i.test(mealPlan)&&result.amenities.some(item=>/breakfast/i.test(item)))?<Text numberOfLines={1} style={[s0.hotelTerm,{color:theme.textPrimary}]}>{mealPlan.charAt(0).toUpperCase()+mealPlan.slice(1).toLowerCase()}</Text>:null}
        {policy.map(item=><Text key={item} numberOfLines={1} style={[s0.hotelTerm,{color:theme.textPrimary}]}>{item}</Text>)}
        {result.sourceAttributions?.map(item=>{const safe=typeof item.providerUri==="string"&&/^https?:\/\//i.test(item.providerUri);return <Pressable key={`${item.provider}-${item.providerUri??""}`} disabled={hasDisplayOnlyInventory(result) || (!safe)} onPress={(event)=>{event.stopPropagation();if(safe)void Linking.openURL(item.providerUri!);}}><Text numberOfLines={1} style={s0.hotelAttributionLink}>Source: {item.provider}</Text></Pressable>;})}
        <View style={s0.hotelPrice}>
          <View style={s0.hotelPriceCopy}>
            <Text accessibilityLabel={displayPrices?.nightly?.accessibilityLabel} style={[s0.hotelNightlyPrice,{color:theme.textPrimary}]}>
              {hasPrice ? displayPrices?.nightly?.formatted ?? money(result.currency, result.pricePerNight) : "Price unavailable"}
            </Text>
            {hasPrice ? <Text style={[s0.hotelPerNight,{color:theme.textSecondary}]}>per night</Text> : <Text style={[s0.hotelPerNight,{color:theme.textSecondary}]}>No live rate</Text>}
          </View>
          <Pressable disabled={hasDisplayOnlyInventory(result)}
            accessibilityRole="button"
            accessibilityLabel={`View hotel for ${result.name}`}
            accessibilityHint="Opens this hotel"
            hitSlop={4}
            style={({ pressed }) => [s0.hotelDealButton, pressed && s0.hotelDealButtonPressed]}
            onPress={(event) => { event.stopPropagation(); openHotel(); }}
          >
            <Text style={[s0.hotelDealButtonText, { color: theme.dark ? "#8FB5FF" : ui.blue }]}>View hotel</Text>
            <ChevronRight accessible={false} size={16} strokeWidth={2.2} color={theme.dark ? "#8FB5FF" : ui.blue} />
          </Pressable>
        </View>
      </View>
    </Pressable>
  );
});
function FlightResultsSummaryRow({ count }: { count: number }) {
  const { theme } = useAppTheme();
  return <View accessibilityLabel="Flight results summary" style={s0.flightResultsSummaryRow}><Text accessibilityRole="header" style={[s0.flightResultCount, { color: theme.textPrimary }]}>{flightResultCountLabel(count)}</Text></View>;
}

const hotelResultCountLabel = (count: number) => `${count} ${count === 1 ? "Result" : "Results"} found`;

function HotelResultsSummaryRow({ count, updating, countLabel, sortLabel, expanded, onSort }: {
  count: number;
  updating: boolean;
  countLabel?: string;
  sortLabel: string;
  expanded: boolean;
  onSort: () => void;
}) {
  const { theme } = useAppTheme();
  const border = theme.dark ? theme.border : "#D8E1EC";
  const chevron = theme.dark ? theme.textSecondary : "#64748B";
  return (
    <View accessibilityLabel="Hotel results summary" style={s0.hotelResultsSummaryRow}>
      <View style={s0.hotelResultsCountColumn}>
        <View style={s0.hotelResultsCountValueRow}>
          <Text accessibilityRole="header" style={[s0.flightResultCount, { color: theme.textPrimary }]}>{countLabel ?? hotelResultCountLabel(count)}</Text>
          {updating ? <ActivityIndicator size="small" color={theme.textSecondary} accessibilityLabel="Updating hotel results" /> : null}
        </View>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Sort, ${sortLabel}`}
        accessibilityState={{ expanded }}
        hitSlop={4}
        onPress={onSort}
        style={({ pressed }) => [
          s0.hotelResultsSortButton,
          {
            borderColor: border,
            backgroundColor: pressed && !theme.dark ? "#F8FAFC" : theme.surface,
          },
        ]}
      >
        <Text numberOfLines={1} style={[s0.hotelResultsSortText, { color: theme.textPrimary }]}>Sort: {sortLabel}</Text>
        <ChevronDown accessible={false} size={13} strokeWidth={1.9} color={chevron} style={expanded ? s0.hotelShortcutChevronExpanded : undefined} />
      </Pressable>
    </View>
  );
}

export function BottomNav({ flightResults = false }: { flightResults?: boolean } = {}) {
  const { theme } = useAppTheme();
  const inset = useSafeAreaInsets();
  const items = [
    { icon: "compass", label: "Explore", accessibilityLabel: "Explore", route: "/(tabs)/explore" },
    { icon: "trip", label: "Trips", accessibilityLabel: "My Trips", route: "/(tabs)/trips" },
    { icon: "search", label: "Search", accessibilityLabel: "Search", route: "/flights" },
    { icon: "heart", label: "Saved", accessibilityLabel: "Saved", route: "/saved" },
    { icon: "person", label: "Profile", accessibilityLabel: "Profile", route: "/(tabs)/profile" },
  ] as const;
  return <View style={[s0.nav, flightResults && { backgroundColor: theme.surface, borderTopColor: theme.border }, { paddingBottom: Math.max(inset.bottom, 8) }]}>{items.map(({ icon, label, accessibilityLabel, route }) => <Pressable key={label} accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityState={{ selected: label === "Search" }} onPress={() => router.push(route)} style={({ pressed }) => [s0.navItem, pressed && s0.navItemPressed]}><FlowIcon name={icon as never} color={label === "Search" ? ui.blue : flightResults ? theme.textSecondary : ui.muted}/><Text style={[s0.navText, flightResults && { color: theme.textSecondary }, label === "Search" && { color: ui.blue }]}>{label}</Text></Pressable>)}</View>;
}
const s0 = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "white" },
  flightHeader: { paddingTop: 12 },
  flightHeaderMainRow: { width: "100%", flexDirection: "row", alignItems: "center", gap: 6, paddingBottom: 8 },
  flightHeaderFilterRail: { paddingTop: 8, paddingBottom: 8, borderBottomWidth: 1 },
  flightHeaderSide: { width: 44, flexShrink: 0 },
  flightHeaderBack: { width: 44, height: 44, alignItems: "center", justifyContent: "center", shadowColor: "#0F172A", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.12, shadowRadius: 6, elevation: 6 },
  flightHeaderBackGlass: { position: "absolute", left: 2, right: 2, top: 2, bottom: 2, borderRadius: 20 },
  flightHeaderControlPressed: { opacity: 0.55 },
  flightRouteSummaryCard: { flex: 1, minWidth: 0, minHeight: 62, borderWidth: 1, borderRadius: 13, flexDirection: "row", alignItems: "center", overflow: "hidden" },
  flightRouteSummaryCardPressed: { opacity: 0.76 },
  flightRouteSummaryCopy: { flex: 1, minWidth: 0, justifyContent: "center", paddingLeft: 14, paddingVertical: 9 },
  flightRouteSummaryText: { fontSize: 14, lineHeight: 18, fontWeight: "700", fontFamily: appFonts.bold },
  flightRouteSummarySecondary: { marginTop: 3, fontSize: 10.5, lineHeight: 14, fontWeight: "500", fontFamily: appFonts.medium },
  flightRouteSummaryEdit: { width: 44, height: 44, flexShrink: 0, alignItems: "center", justifyContent: "center" },
  flightRouteSummaryEditGlass: { position: "absolute", left: 4, right: 4, top: 4, bottom: 4, borderRadius: 18 },
  hotelHeader: { paddingTop: 12, paddingBottom: 8 },
  hotelHeaderMainRow: { width: "100%", flexDirection: "row", alignItems: "center", gap: 6 },
  hotelHeaderSide: { width: 44, flexShrink: 0 },
  hotelHeaderBack: { width: 44, height: 44, alignItems: "center", justifyContent: "center", shadowColor: "#0F172A", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.12, shadowRadius: 6, elevation: 6 },
  hotelHeaderBackGlass: { position: "absolute", left: 2, right: 2, top: 2, bottom: 2, borderRadius: 20 },
  hotelHeaderControlPressed: { opacity: 0.55 },
  hotelSummaryCard: { flex: 1, minWidth: 0, minHeight: 62, borderWidth: 1, borderRadius: 13, flexDirection: "row", alignItems: "center", overflow: "hidden" },
  hotelSummaryCardPressed: { opacity: 0.76 },
  hotelSummaryText: { flex: 1, minWidth: 0, justifyContent: "center", paddingLeft: 14, paddingVertical: 9 },
  hotelSummaryDestination: { fontSize: 14, lineHeight: 18, fontWeight: "700", fontFamily: appFonts.bold },
  hotelSummarySecondary: { marginTop: 3, fontSize: 10.5, lineHeight: 14, fontWeight: "500", fontFamily: appFonts.medium },
  hotelSummaryEditSlot: { width: 44, height: 44, flexShrink: 0, alignItems: "center", justifyContent: "center" },
  hotelSummaryEditGlass: { position: "absolute", left: 4, right: 4, top: 4, bottom: 4, borderRadius: 18 },
  filterRail: { height: 44, flexGrow: 0 },
  hotelFilterRail: { height: 44, flexGrow: 0 },
  hotelFilterContent: { paddingLeft: 12, paddingRight: 16, gap: 6, alignItems: "center", flexWrap: "nowrap" },
  hotelFilterSectionHeader: { paddingBottom: 12 },
  hotelResultsListContainer: { flex: 1, overflow: "hidden" },
  resultsScroll: { flex: 1 },
  flightResultsListContainer: { flex: 1, position: "relative" },
  flightResultsScrollIndicator: { position: "absolute", top: FLIGHT_RESULTS_SCROLL_INDICATOR_EDGE_INSET, right: 3, width: 3, zIndex: 20 },
  flightResultsScrollThumb: { width: 3, borderRadius: 999 },
  flightResultsContent: { flexGrow: 1 },
  route: { fontSize: 20, lineHeight: 25, fontWeight: "900", color: ui.navy },
  sub: { fontSize: 12, color: ui.muted, lineHeight: 17 },
  filters: { paddingHorizontal: 14, paddingVertical: 3, gap: 8, alignItems: "center" },
  hotelShortcutTouchTarget: { minWidth: 44, minHeight: 44, justifyContent: "center" },
  hotelShortcut: { position: "relative", height: 40, flexDirection: "row", alignItems: "center", justifyContent: "center", borderWidth: 1, borderRadius: 10, paddingHorizontal: 6 },
  hotelShortcutMainAction: { minHeight: 38, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, paddingHorizontal: 2 },
  hotelShortcutMainActionWithClear: { paddingRight: 20 },
  hotelShortcutPressed: { opacity: 0.72 },
  hotelShortcutClear: { position: "absolute", right: 3, top: 9, width: 20, height: 20, alignItems: "center", justifyContent: "center", borderRadius: 6 },
  hotelShortcutClearPressed: { opacity: 0.55 },
  hotelShortcutLabel: { fontSize: 13, lineHeight: 16, fontWeight: "600", fontFamily: appFonts.semibold },
  hotelShortcutCount: { minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 6, alignItems: "center", justifyContent: "center" },
  hotelShortcutCountText: { fontSize: 11, lineHeight: 14, fontWeight: "600", fontFamily: appFonts.semibold },
  hotelShortcutChevronExpanded: { transform: [{ rotate: "180deg" }] },
  modalBackdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(10, 24, 48, 0.42)" },
  sheet: { maxHeight: "82%", borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 18, gap: 14, backgroundColor: "white" },
  sortSheet: { borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingHorizontal: 18, paddingTop: 14, gap: 4, backgroundColor: "white" },
  sheetHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  closeButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  sheetScroll: { flexGrow: 0 },
  sheetContent: { gap: 22, paddingBottom: 4 },
  sortOptions: { paddingVertical: 2 },
  sortOption: { minHeight: 58, flexDirection: "row", alignItems: "center", gap: 13, paddingHorizontal: 2, paddingVertical: 8 },
  sortOptionPressed: { opacity: 0.62 },
  radio: { width: 21, height: 21, borderRadius: 11, borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
  radioDot: { width: 11, height: 11, borderRadius: 6, backgroundColor: ui.blue },
  sortOptionCopy: { flex: 1, minWidth: 0, gap: 1 },
  sortOptionLabel: { fontSize: 15, lineHeight: 20, fontWeight: "700" },
  sortOptionDescription: { fontSize: 12, lineHeight: 17 },
  filterSection: { gap: 10 },
  filterSectionTitle: { fontSize: 14, fontWeight: "800", color: ui.navy },
  choiceRow: { flexDirection: "row", flexWrap: "wrap", gap: 9 },
  choice: { minHeight: 42, justifyContent: "center", borderWidth: 1, borderColor: ui.border, borderRadius: 21, paddingHorizontal: 14, paddingVertical: 9, backgroundColor: "white" },
  choiceActive: { borderColor: ui.blue, backgroundColor: "#EEF4FF" },
  choiceText: { color: ui.navy, fontSize: 13, fontWeight: "600" },
  choiceTextActive: { color: ui.blue },
  noChoices: { color: ui.muted, fontSize: 13, lineHeight: 19 },
  sheetActions: { gap: 9 },
  body: { paddingHorizontal: 18, paddingBottom: 92, gap: 14 },
  hotelResultsBody: { paddingHorizontal: 16 },
  hotelResultsCardBody: { paddingHorizontal: 12 },
  hotelResultsContent: { flexGrow: 1 },
  hotelResultsIntro: { paddingBottom: 0 },
  hotelResultsItemSeparator: { height: 14 },
  hotelResultsFooter: { paddingTop: 14 },
  hotelFilterChips:{gap:8,paddingVertical:6},
  hotelFilterChip:{minHeight:44,borderRadius:18,borderWidth:1,paddingHorizontal:12,alignItems:"center",justifyContent:"center"},
  hotelAttribution:{borderWidth:1,borderRadius:10,padding:10},
  flightResultsBody: { paddingHorizontal: 12, gap: 12 },
  flightCardItem: { paddingHorizontal: 16, paddingBottom: 12 },
  flightResultsIntro: { paddingTop: 0, paddingBottom: 12 },
  notice: { backgroundColor: "#F2F6FF", color: ui.navy, padding: 10, borderRadius: 8 },
  foundTitle: { fontSize: 16, fontWeight: "800", color: ui.navy },
  hotelResultsSummaryRow: { minHeight: 38, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  hotelResultsCountColumn: { flex: 1, minWidth: 0, justifyContent: "center" },
  hotelResultsCountValueRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  hotelResultsSortButton: { minWidth: 116, height: 38, flexShrink: 0, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5 },
  hotelResultsSortText: { fontSize: 13, lineHeight: 17, fontWeight: "600", fontFamily: appFonts.semibold },
  hotelFilteredEmpty: { alignItems: "center", gap: 10, paddingVertical: 28 },
  hotelClearFilters: { color: ui.blue, fontSize: 15, fontWeight: "800" },
  flightResultsSummaryRow: { paddingHorizontal: 16, paddingTop: 6, paddingBottom: 4, alignItems: "stretch" },
  flightResultsCountColumn: { minWidth: 0, flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: 8 },
  flightResultCount: { fontSize: 13, lineHeight: 17, fontWeight: "700", fontFamily: appFonts.bold },
  card: { width: "100%", borderWidth: 1, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 9, gap: 5, shadowColor: "#0F172A", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.08, shadowRadius: 10, elevation: 2 },
  cardPressed: { opacity: 0.94 },
  airlineHeader: { width: "100%", minWidth: 0, flexDirection: "row", alignItems: "flex-start" },
  airlineCopy: { flex: 1, minWidth: 0 },
  identityActions: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", flexShrink: 0, gap: 0 },
  resultBadge: { height: 24, flexDirection: "row", alignItems: "center", paddingHorizontal: 8, borderRadius: 12 },
  resultBadgeText: { fontSize: 10, lineHeight: 13, fontWeight: "800", fontFamily: appFonts.extraBold },
  flightMain: { width: "100%", alignItems: "stretch" },
  flightIdentityLayout: { width: "100%", minWidth: 0, flexDirection: "row", alignItems: "flex-start", gap: 10 },
  airlineLogoColumn: { width: 36, flexShrink: 0, alignItems: "center" },
  flightDetails: { flex: 1, minWidth: 0 },
  airlineName: { fontSize: 13, lineHeight: 17, color: ui.navy, fontWeight: "700", fontFamily: appFonts.bold },
  flightNumber: { marginTop: 1, fontSize: 11, lineHeight: 14, fontWeight: "500", fontFamily: appFonts.medium },
  operatingCarrierText: { fontSize: 11, lineHeight: 15, fontWeight: "500", fontFamily: appFonts.medium },
  journeyList: { width: "100%", marginTop: 8, gap: 10 },
  journeyBlock: { width: "100%" },
  journeyLabel: { fontSize: 10, lineHeight: 12, fontWeight: "700", fontFamily: appFonts.bold, letterSpacing: 0.8 },
  journeyPrimaryRow: { width: "100%", flexDirection: "row", alignItems: "center", gap: 6, marginTop: 4 },
  journeyRouteRow: { width: "100%", flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 },
  journeyStopRow: { width: "100%", flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 },
  departureColumn: { flexBasis: 72, minWidth: 72, flexShrink: 0 },
  arrivalColumn: { flexBasis: 72, minWidth: 72, flexShrink: 0 },
  rightColumnContract: { alignItems: "flex-end" },
  time: { fontSize: 14, lineHeight: 18, fontWeight: "800", fontFamily: appFonts.extraBold, color: ui.navy },
  airportCode: { fontSize: 11, lineHeight: 14, fontWeight: "700", fontFamily: appFonts.bold },
  airportDate: { marginTop: 1, fontSize: 9.5, lineHeight: 12, fontWeight: "500", fontFamily: appFonts.medium },
  timelineColumn: { flex: 1, minWidth: 46, alignItems: "center" },
  journeyDuration: { maxWidth: "100%", fontSize: 11, lineHeight: 14, fontWeight: "600", fontFamily: appFonts.semibold, textAlign: "center" },
  stopLabel: { maxWidth: "100%", fontSize: 10, lineHeight: 13, fontWeight: "500", fontFamily: appFonts.medium, textAlign: "center" },
  routeTrack: { width: "100%", minWidth: 46, flexDirection: "row", alignItems: "center", gap: 2 },
  routeDot: { width: 7, height: 7, borderRadius: 3.5, flexShrink: 0 },
  line: { flex: 1, height: 1.5, backgroundColor: ui.muted },
  bigPrice: { maxWidth: "100%", minWidth: 0, flexShrink: 1, fontSize: 19, lineHeight: 24, fontWeight: "700", fontFamily: appFonts.bold, color: ui.navy, textAlign: "right", fontVariant: ["tabular-nums"] },
  fareRow: { width: "100%", paddingTop: 0, flexDirection: "row", justifyContent: "flex-end" },
  fareCopy: { width: "100%", maxWidth: "100%", minWidth: 0, alignItems: "flex-end" },
  flightCardPressed: { opacity: 0.78, transform: [{ scale: 0.995 }] },
  flightCardFooter: { width: "100%", marginTop: 5, paddingTop: 7, borderTopWidth: 1, borderTopColor: "#E2E8F0" },
  flightLowerSection: { width: "100%", minWidth: 0, flexDirection: "row", alignItems: "flex-start", gap: 8 },
  flightMetadataRegion: { flex: 1, minWidth: 0, paddingTop: 1, alignItems: "flex-start", gap: 5 },
  flightMetadataItem: { width: "100%", minWidth: 0, minHeight: 16, flexDirection: "row", alignItems: "center", gap: 6 },
  flightMetadataText: { flex: 1, minWidth: 0, fontSize: 10.5, lineHeight: 15, fontWeight: "500", fontFamily: appFonts.medium },
  flightMetadataLabel: { fontWeight: "600", fontFamily: appFonts.semibold },
  flightCommercialRegion: { width: "46%", minWidth: 104, flexShrink: 0, alignSelf: "stretch", alignItems: "flex-end", justifyContent: "space-between" },
  flightDetailsAffordance: { width: "100%", minHeight: 16, flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 2 },
  flightDetailsAffordanceText: { fontSize: 13, lineHeight: 15, fontWeight: "600", fontFamily: appFonts.semibold },
  metadataDivider: { width: "100%", height: StyleSheet.hairlineWidth, marginTop: 6, marginBottom: 4 },
  metadataFooterContainer: { width: "100%", alignItems: "center" },
  metadataRow: { width: "100%", flexDirection: "row", alignItems: "center", paddingTop: 1, paddingBottom: 2 },
  metadataItem: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, paddingHorizontal: 2 },
  metadataText: { flexShrink: 1, minWidth: 0, fontSize: 11.5, lineHeight: 15, fontWeight: "500", fontFamily: appFonts.medium },
  hotelCard: { minHeight: 260, borderWidth: 1, borderRadius: 13, overflow: "hidden", flexDirection: "row", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.08, shadowRadius: 10, elevation: 2 },
  hotelCardPressed: { opacity: 0.96, transform: [{ scale: 0.998 }] },
  hotelImageWrap: { width: "39%", alignSelf: "stretch", position: "relative" },
  hotelImageWrapCompact: { width: "38%" },
  hotelImage: { ...StyleSheet.absoluteFillObject, backgroundColor: "#E9EDF3" },
  hotelImageUnavailable:{alignItems:"center",justifyContent:"center",paddingHorizontal:8},
  hotelImageUnavailableText:{fontSize:12,color:ui.muted,textAlign:"center"},
  galleryControl:{position:"absolute",top:"50%",width:44,height:44,transform:[{translateY:-22}],alignItems:"center",justifyContent:"center"},
  galleryPrevious:{left:0},
  galleryNext:{right:0},
  galleryIconPrevious:{transform:[{translateX:-6}]},
  galleryIconNext:{transform:[{translateX:6}]},
  galleryChevronStack:{width:20,height:20},
  galleryChevronUnderlay:{position:"absolute",left:0,top:0},
  overlay: { position: "absolute", bottom: 10, left: 10, minWidth: 46, minHeight: 28, paddingHorizontal: 9, alignItems: "center", justifyContent: "center", shadowColor: "#0F172A", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.12, shadowRadius: 5, elevation: 4 },
  overlayGlass: { ...StyleSheet.absoluteFillObject, borderRadius: 14 },
  overlayText: { color: "#0F172A", fontSize: 10, lineHeight: 14, fontWeight: "700" },
  hotelBadge: { alignSelf: "flex-start" },
  hotelCopy: { position: "relative", flex: 1, minWidth: 0, padding: 12, gap: 4 },
  hotelCopyCompact: { padding: 8 },
  hotelTitleRow: { minWidth: 0, paddingRight: 80 },
  hotelActions: { position: "absolute", zIndex: 2, top: 4, right: 4, flexDirection: "row", flexShrink: 0, gap: 0 },
  hotelActionsCompact: { top: 2, right: 2 },
  hotelAction: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  hotelSaveAction: { alignItems: "flex-end", paddingRight: 4 },
  hotelShareAction: { alignItems: "flex-start", paddingLeft: 4 },
  hotelName: { flex: 1, minWidth: 0, fontSize: 15, fontWeight: "700", fontFamily: appFonts.bold, color: ui.navy, lineHeight: 20 },
  stars: { color: "#FFB800", fontSize: 14 },
  hotelLocation: { flexDirection: "row", alignItems: "center", gap: 4, minWidth: 0 },
  hotelLocationText: { flexShrink: 1, minWidth: 0, color: colors.blue, fontSize: 12, lineHeight: 16, fontWeight: "600", fontFamily: appFonts.semibold },
  hotelLocationNotice: { fontSize: 11, lineHeight: 16, fontFamily: appFonts.medium },
  review: { fontSize: 11, color: ui.navy },
  score: { backgroundColor: ui.blue, color: "white", fontWeight: "900" },
  hotelTerm:{fontSize:11,lineHeight:15,color:ui.navy},
  hotelAttributionLink:{fontSize:10,lineHeight:14,color:colors.blue,textDecorationLine:"underline"},
  hotelPrice: { marginTop: "auto", alignItems: "flex-end", paddingTop: 8 },
  hotelPriceCopy: { minWidth: 0, alignItems: "flex-end" },
  hotelNightlyPrice: { fontSize: 18, lineHeight: 24, fontWeight: "700", fontFamily: appFonts.bold, color: ui.navy, textAlign: "right", fontVariant: ["tabular-nums"] },
  hotelPerNight: { marginTop: 1, fontSize: 12, lineHeight: 16, fontWeight: "500", fontFamily: appFonts.medium, color: ui.muted, textAlign: "right" },
  hotelDealButton: { minHeight: 36, marginTop: 2, flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 4 },
  hotelDealButtonPressed: { opacity: 0.7 },
  hotelDealButtonText: { fontSize: 13, lineHeight: 16, fontWeight: "600", fontFamily: appFonts.semibold },
  loadingState: { width: "100%", gap: 14 },
  loadingMessage: { minHeight: 40, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 9 },
  loadingText: { fontSize: 13, lineHeight: 18, color: ui.navy, fontWeight: "700" },
  flightLoadingExperience: { width: "100%", gap: 14 },
  flightLoadingStatus: { width: "100%", alignItems: "center", paddingHorizontal: 16, paddingTop: 4, gap: 6 },
  flightLoadingBrand: { width: 172, height: 44 },
  flightLoadingCopy: { alignItems: "center", gap: 4, minHeight: 64 },
  flightLoadingTitle: { fontSize: 17, lineHeight: 22, fontWeight: "800", textAlign: "center" },
  flightLoadingRoute: { fontSize: 14, lineHeight: 18, fontWeight: "800", textAlign: "center" },
  flightLoadingBody: { fontSize: 12, lineHeight: 17, textAlign: "center" },
  skeletonList: { width: "100%", gap: 14 },
  skeletonCard: { width: "100%", borderWidth: 1, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 9, gap: 5 },
  skeletonIdentityLayout: { width: "100%", flexDirection: "row", alignItems: "center", gap: 8 },
  skeletonIdentityContent: { flex: 1, minWidth: 0 },
  skeletonIdentityHeader: { width: "100%", flexDirection: "row", alignItems: "center", gap: 8 },
  skeletonIdentityCopy: { flex: 1, minWidth: 0 },
  skeletonIdentityActions: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", flexShrink: 0, gap: 8 },
  skeletonBadge: { width: 60, height: 22, borderRadius: 11 },
  skeletonJourneyList: { width: "100%", marginTop: 10, gap: 10 },
  skeletonJourneyBlock: { width: "100%" },
  skeletonJourneyLabel: { width: 60, height: 7, borderRadius: 4 },
  skeletonJourneyPrimaryRow: { width: "100%", flexDirection: "row", alignItems: "center", gap: 6, marginTop: 4 },
  skeletonJourneyRouteRow: { width: "100%", flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 },
  skeletonJourneyStopRow: { width: "100%", flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 },
  skeletonSideColumn: { flexBasis: 72, minWidth: 72, flexShrink: 0 },
  skeletonTimelineColumn: { flex: 1, minWidth: 46, alignItems: "center" },
  skeletonLogo: { width: 42, height: 42, borderRadius: 10, flexShrink: 0 },
  skeletonLine: { height: 7, borderRadius: 4, backgroundColor: "#E7EBF1" },
  skeletonName: { width: 110, height: 11 },
  skeletonFlightNumber: { width: 48, height: 7, marginTop: 4 },
  skeletonTime: { width: "70%", height: 14 },
  skeletonAirport: { width: "48%" },
  skeletonDuration: { width: "65%", height: 6 },
  skeletonRouteLine: { width: "100%", height: 2 },
  skeletonStop: { width: "52%", height: 6 },
  skeletonPriceLine: { width: 100, height: 16 },
  skeletonDetailsActionLine: { width: 82, height: 8 },
  skeletonFareRow: { width: "100%", paddingTop: 10, flexDirection: "row", justifyContent: "flex-end" },
  skeletonFareCopy: { minHeight: 45, alignItems: "flex-end", justifyContent: "space-between" },
  skeletonMetadataDivider: { width: "100%", height: StyleSheet.hairlineWidth, marginTop: 6, marginBottom: 4 },
  skeletonMetadataRow: { width: "100%", flexDirection: "row", alignItems: "center", justifyContent: "flex-start" },
  skeletonMetadataLine: { width: "68%", height: 7 },
  skeletonButton: { width: 96, height: 44, borderRadius: 8, backgroundColor: "#E7EBF1" },
  hotelSkeletonCard: { width: "100%", height: 234, borderWidth: 1, borderRadius: 13, overflow: "hidden", flexDirection: "row" },
  hotelSkeletonImage: { width: "39%", height: "100%", backgroundColor: "#E7EBF1" },
  hotelSkeletonCopy: { flex: 1, padding: 12, gap: 12 },
  hotelSkeletonTitle: { width: "82%", height: 15 },
  hotelSkeletonMeta: { width: "62%" },
  hotelSkeletonReview: { width: "74%" },
  hotelSkeletonDetail: { width: "88%" },
  hotelSkeletonFooter: { marginTop: "auto", flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  hotelSkeletonPrice: { width: 58, height: 16 },
  flightAlert: { borderRadius: 10, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 0, flexDirection: "row", alignItems: "center", gap: 4, overflow: "hidden" },
  compactPriceAlert: { width: "100%", minHeight: 52, borderRadius: 12, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 4, flexDirection: "row", alignItems: "center", gap: 8 },
  hotelCompactPriceAlert: { minHeight: 48, paddingVertical: 2 },
  flightAlertOuter: { marginHorizontal: 8 },
  flightAlertCopy: { flex: 1, minWidth: 0, gap: 1 },
  flightAlertCompactTitle: { fontSize: 12.5, lineHeight: 16, fontWeight: "700", fontFamily: appFonts.bold },
  flightAlertTitle: { fontSize: 14, lineHeight: 18, fontWeight: "700", fontFamily: appFonts.bold },
  flightAlertSubtitle: { fontSize: 12, lineHeight: 16, fontWeight: "500", fontFamily: appFonts.medium },
  compactPriceAlertSwitchSlot: { minWidth: 51, minHeight: 44, flexShrink: 0, flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 4 },
  flightAlertLoadingSlot: { width: 20, minHeight: 44, alignItems: "center", justifyContent: "center" },
  compactPriceAlertSwitchIos: { transform: [{ translateY: 8 }] },
  alertModalBackdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,.45)" },
  hotelAlertTouchContainer: { flex: 1 },
  hotelAlertTouchContent: { flexGrow: 1, justifyContent: "flex-end" },
  alertSheet: { padding: 20, gap: 12, borderTopWidth: 1, borderTopLeftRadius: 18, borderTopRightRadius: 18 },
  hotelAlertSheetHeader: { flexDirection: "row", alignItems: "center" },
  hotelAlertSheetTitle: { flex: 1, minWidth: 0 },
  hotelAlertSheetClose: { width: 44, height: 44, flexShrink: 0, alignItems: "center", justifyContent: "center" },
  alertInput: { minHeight: 48, borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, fontSize: 18 },
  alertError: { color: "#A4262C" },
  alertButton: { width: "100%", minHeight: 44, borderWidth: 1, borderColor: ui.blue, borderRadius: 11, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: "white" },
  alertButtonPressed: { backgroundColor: "#EEF4FF" },
  alertButtonText: { color: ui.blue, fontSize: 14, fontWeight: "800" },
  nav: { position: "absolute", left: 0, right: 0, bottom: 0, flexDirection: "row", borderTopWidth: 1, borderTopColor: ui.border, paddingTop: 9, backgroundColor: "white" },
  navItem: { flex: 1, minHeight: 48, alignItems: "center", justifyContent: "center", gap: 3 },
  navItemPressed: { opacity: 0.72 },
  navText: { fontSize: 10, color: ui.muted, fontWeight: "700" },
});
