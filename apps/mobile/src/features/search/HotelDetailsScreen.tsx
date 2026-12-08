import { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { router, useFocusEffect, useLocalSearchParams, useNavigation } from "expo-router";
import { ArrowLeft, Heart, Users } from "lucide-react-native";
import { travelApi, type HotelResult, type MobileHotelDetailsResponse } from "../../api/travelApi";
import { useAppTheme } from "../../theme/AppTheme";
import { getApiBaseUrl } from "../../config/apiUrl";
import { nativeHotelPerformance } from "../../diagnostics/nativeHotelPerformance";
import { colors } from "../../theme/tokens";
import { appFonts } from "../../theme/typography";
import { readCurrencyPreference } from "../../storage/preferenceStorage";
import { useCanonicalSaved } from "../../storage/useCanonicalSaved";
import { FlowIcon } from "../flow/FlowIcon";
import { HOTEL_LIMITS, hotelSearchOccupancyParams } from "../flow/hotelSearchModel";
import { hotelAlertPresentation } from "../flow/hotelPriceAlertModel";
import { buildSearchPlan } from "../flow/travelSearchModel";
import { useFeatureAvailability } from "../availability/FeatureAvailability";
import { journeyEvents } from "../privacy/journeyEvents";
import { shareNativeResult } from "../privacy/nativeShareTracking";
import { useNativeSectionTracking } from "../privacy/useNativePageViews";
import { hasDisplayOnlyInventory } from "../../../../../src/shared/presentation/sandboxInventory";
import {
  resolveDisplayCurrencyContext,
  type DisplayCurrencyResolution,
  type ExchangeRates,
} from "../currency/displayCurrency";
import { androidFavoriteColors } from "../home/AndroidFavoriteButton";
import { visualHotels } from "./visualFixtures";
import { DetailGlassSurface } from "./DetailGlassSurface";
import {
  canonicalHotelAddress,
  NativeHotelGallery,
} from "./NativeHotelDetails";
import {
  hotelStaySummary,
  nativeHotelOffers,
  nativeHotelProviderUrl,
  nativeKurioticketHotelDetailsUrl,
} from "./nativeHotelDetailsModel";
import {
  canReuseHotelDisplayPrices,
  createHotelDisplayPrices,
  type HotelDisplayPriceSnapshot,
} from "./hotelDetailCurrency";
import { prepareNativeRelatedHotels, type NativeRelatedHotel } from "./nativeHotelRelatedHotelsModel";
import { NativeHotelReviewsSection, nativeHotelReviewPresentation } from "./NativeHotelReviewsSection";
import { hotelResultsDismissCount } from "./hotelDetailReturnNavigation";
import { useHotelDetailsNavigation } from "./useHotelDetailsNavigation";
import { HotelStayEditor } from "./HotelStayEditor";
import { HotelPriceAlert } from "./HotelPriceAlert";
import { NativeHotelBookingDetails } from "./NativeHotelBookingDetails";
import {
  buildNativeHotelRateRows,
  NativeHotelRatesSection,
  NativeHotelRatePopover,
  type NativeHotelRateRow,
} from "./NativeHotelRatesSection";
import type { HotelRateInfoAnchor } from "./nativeHotelRatePopoverPlacement";
import { HotelDetailsLoadingState } from "./HotelDetailsLoadingState";

type HotelDetailTab = "details" | "reviews" | "deals";
type HotelDetailsStatus = "loading" | "ready" | "error";
const hotelSections = { details: "hotel_overview", reviews: "hotel_reviews", deals: "hotel_rates" } as const;

const hotelDetailTabLabels: Record<HotelDetailTab, string> = {
  details: "Overview",
  reviews: "Reviews",
  deals: "Rates",
};

const parse = <T,>(value?: string | string[]) => {
  try {
    return JSON.parse(Array.isArray(value) ? value[0] : value || "") as T;
  } catch {
    return undefined;
  }
};

const positiveCount = (
  value: string | string[] | undefined,
  fallback: number,
  maximum: number,
) => {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw || !/^\d+$/.test(raw)) return fallback;
  const parsed = Number(raw);
  return parsed >= 1 && parsed <= maximum ? parsed : fallback;
};

export function HotelDetailsScreen() {
  const { theme } = useAppTheme();
  const params = useLocalSearchParams<Record<string, string | string[]>>();
  const visualTest =
    process.env.EXPO_PUBLIC_VISUAL_TEST === "1" && params.visual === "1";
  const result =
    parse<HotelResult>(params.result) ??
    (visualTest ? visualHotels[0] : undefined);

  if (!result) {
    return (
      <SafeAreaView style={[s.safe, { backgroundColor: theme.background }]}>
        <View style={s.missing}>
          <Text style={[s.missingTitle, { color: theme.textPrimary }]}>This offer is no longer available</Text>
          <Text style={[s.missingText, { color: theme.textSecondary }]}>Return to results and refresh the search.</Text>
          <Pressable accessibilityRole="button" onPress={() => router.back()} style={s.missingButton}>
            <Text style={s.missingButtonText}>Back to results</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  return <HotelDetail result={result} params={params} />;
}

function HotelDetail({
  result,
  params,
}: {
  result: HotelResult;
  params: Record<string, string | string[]>;
}) {
  const navigation = useNavigation();
  const openHotelDetails = useHotelDetailsNavigation();
  const journeyRequestId = Array.isArray(params.journeyRequestId) ? params.journeyRequestId[0] : params.journeyRequestId;
  const { theme } = useAppTheme();
  const { availability } = useFeatureAvailability();
  const hotelCanvasColor = theme.dark ? theme.background : theme.surface;
  const hotelAccent = theme.dark ? "#8FB5FF" : colors.blue;
  const inset = useSafeAreaInsets();
  const hotelStickyTabsTop = inset.top + 72;
  const canonical = useCanonicalSaved();
  const saved = canonical.items.some(
    (item) =>
      item.type === "hotel" &&
      (
        (item.payload as Record<string, unknown> | undefined)?.result as
          | { id?: string }
          | undefined
      )?.id === result.id,
  );
  const { width, height } = useWindowDimensions();
  const [activeHotelTab, setActiveHotelTab] = useState<HotelDetailTab>("deals");
  const prepareHotelSection = useNativeSectionTracking(hotelSections[activeHotelTab]);
  const activeHotelTabRef = useRef<HotelDetailTab>("deals");
  const hotelDetailScrollRef = useRef<ScrollView>(null);
  const currentHotelScrollOffset = useRef(0);
  const restoringHotelTabScrollRef = useRef(false);
  const hotelTabsStickyStartRef = useRef<number | null>(null);
  const hotelTabsPinnedRef = useRef(false);
  const [hotelTabsPinned, setHotelTabsPinned] = useState(false);
  const [lookAroundInteracting, setLookAroundInteracting] = useState(false);
  const hotelTabScrollOffsets = useRef<Record<HotelDetailTab, number | null>>({
    details: null,
    reviews: null,
    deals: 0,
  });
  const [detailsState, setDetailsState] = useState<{
    key: string;
    status: HotelDetailsStatus;
    response: MobileHotelDetailsResponse | null;
  } | null>(null);
  const [rateInfo, setRateInfo] = useState<{ id: string; anchor: HotelRateInfoAnchor } | null>(null);
  const pendingRateObservation = useRef<{ id: string; offerId: string; context: number } | null>(null);
  const rateInfoRef = useRef<{ id: string; anchor: HotelRateInfoAnchor } | null>(null);
  const ratePopupBoundsRef = useRef<{ left: number; top: number; width: number; height: number } | null>(null);
  const dealsOpeningRef = useRef<Set<string>>(new Set());
  const closeRateInfo = useCallback(() => {
    pendingRateObservation.current = null;
    rateInfoRef.current = null;
    ratePopupBoundsRef.current = null;
    setRateInfo(null);
  }, []);
  const showRateInfo = useCallback((row: NativeHotelRateRow, anchor: HotelRateInfoAnchor, context: number | null) => {
    if (rateInfoRef.current?.id === row.id) { closeRateInfo(); return; }
    pendingRateObservation.current = context !== null ? { id: row.id, offerId: row.offerId, context } : null;
    const next = { id: row.id, anchor };
    rateInfoRef.current = next;
    ratePopupBoundsRef.current = null;
    setRateInfo(next);
  }, [closeRateInfo]);
  const guestCount = positiveCount(params.guests, 2, HOTEL_LIMITS.guests.max);
  const roomCount = positiveCount(params.rooms, 1, HOTEL_LIMITS.rooms.max);
  const hotelResultsStack =
    (Array.isArray(params.hotelResultsStack)
      ? params.hotelResultsStack[0]
      : params.hotelResultsStack) === "1";

  useEffect(() => {
    closeRateInfo();
    setLookAroundInteracting(false);
  }, [result.id, closeRateInfo]);

  const destination = String(params.destination || result.location);
  const checkIn = String(params.checkIn || "");
  const checkOut = String(params.checkOut || "");
  const alertOccupancy = hotelSearchOccupancyParams(params);
  const hotelAlertPlan = buildSearchPlan("hotel", {
    destination,
    checkIn,
    checkOut,
    guests: String(guestCount),
    rooms: String(roomCount),
    ...alertOccupancy,
  }).plan;
  const showHotelPriceAlert = hotelAlertPresentation("hotel", hotelAlertPlan, [result]).enabled;
  const enrichmentKey = `${result.id}\u0000${destination}\u0000${checkIn}\u0000${checkOut}\u0000${guestCount}\u0000${roomCount}`;
  const details = detailsState?.key === enrichmentKey ? detailsState.response : null;
  const detailsStatus: HotelDetailsStatus = detailsState?.key === enrichmentKey
    ? detailsState.status
    : "loading";

  const diagnosticRequestIdRef = useRef(journeyRequestId);
  diagnosticRequestIdRef.current = journeyRequestId;
  useEffect(() => {
    const controller = new AbortController();
    // Snapshot correlation for this existing request; it is never an execution key.
    const diagnosticRequestId = diagnosticRequestIdRef.current;
    const observation = nativeHotelPerformance(diagnosticRequestId, "details", controller.signal);
    observation.mark("effect-entry", "hotel-details");
    const stopMonitoring = observation.monitor("hotel-details");
    let eligible = true;
    setDetailsState({ key: enrichmentKey, status: "loading", response: null });
    observation.mark("preparation-start", "hotel-details");
    void travelApi
      .hotelDetails(
        {
          id: result.id,
          destination,
          checkIn,
          checkOut,
          guests: guestCount,
          rooms: roomCount,
        },
        { signal: controller.signal, diagnosticRequestId },
      )
      .then((response) => {
        if (!eligible) return;
        observation.mark("response-received", "hotel-details");
        if (response.hotel?.id !== result.id) {
          setDetailsState({ key: enrichmentKey, status: "error", response: null });
          return;
        }
        setDetailsState({ key: enrichmentKey, status: "ready", response });
        observation.mark("state-publication", "hotel-details");
      })
      .catch(() => {
        if (eligible && !controller.signal.aborted) {
          setDetailsState({ key: enrichmentKey, status: "error", response: null });
        }
      })
      .finally(() => { stopMonitoring(); observation.dispose(); });
    return () => {
      eligible = false;
      controller.abort();
      observation.dispose();
    };
  }, [enrichmentKey, result.id, destination, checkIn, checkOut, guestCount, roomCount]);

  const property = details?.propertyDetails ?? null;
  const locationProperty = details?.locationDetails ?? property;
  const roomOptions = details?.roomOptions ?? [];
  const images = result.imageUrls?.length
    ? result.imageUrls
    : result.imageUrl
      ? [result.imageUrl]
      : [];
  const address = canonicalHotelAddress(property, result.location);
  const classification =
    Number.isInteger(result.classificationStars) &&
    result.classificationStars! >= 1 &&
    result.classificationStars! <= 5
      ? result.classificationStars!
      : null;
  const hotelReview = nativeHotelReviewPresentation(result);
  const hotelReviewScore = hotelReview?.score.split(" / ")[0] ?? null;
  const redirectUrl = nativeHotelProviderUrl(
    result.partnerRedirectUrl,
    result.bookingUrl,
  );
  const providerHandoffAvailable =
    Boolean(redirectUrl) &&
    (result.searchPolicy.bookable || result.searchPolicy.source === "kayak-sandbox");
  const apiBase = getApiBaseUrl(Platform.OS, __DEV__);
  const kurioticketWebUrl = apiBase.ok
    ? nativeKurioticketHotelDetailsUrl(apiBase.baseUrl, {
        id: result.id,
        destination: String(params.destination || property?.city || result.location),
        checkIn,
        checkOut,
        guests: guestCount,
        rooms: roomCount,
      })
    : "";
  const kurioticketHandoffAvailable =
    roomOptions.length > 0 && Boolean(kurioticketWebUrl);
  const hotelOffers = nativeHotelOffers(
    kurioticketHandoffAvailable,
    providerHandoffAvailable,
  );
  const hasPrice = result.pricePerNight != null && result.totalPrice != null;
  const passedDisplayPrices = parse<HotelDisplayPriceSnapshot>(
    params.hotelDisplayPrices,
  );
  const passedDisplayCurrencyContext = parse<DisplayCurrencyResolution>(
    params.displayCurrencyContext,
  );
  const providerDisplayPrices = hasPrice
    ? createHotelDisplayPrices(
        result.pricePerNight!,
        result.totalPrice!,
        result.currency,
        result.currency,
        {},
      )
    : null;
  const initiallyValidDisplayPrices =
    hasPrice &&
    canReuseHotelDisplayPrices({
      snapshot: passedDisplayPrices,
      providerNightly: result.pricePerNight!,
      providerTotal: result.totalPrice!,
      providerCurrency: result.currency,
      displayCurrency: passedDisplayCurrencyContext?.resolvedCurrency,
    })
      ? passedDisplayPrices!
      : providerDisplayPrices;
  const hotelPriceStateKey = `${result.id}\u0000${result.currency}\u0000${result.pricePerNight ?? ""}\u0000${result.totalPrice ?? ""}`;
  const [displayPriceState, setDisplayPriceState] = useState<{
    key: string;
    prices: HotelDisplayPriceSnapshot | null;
  }>({ key: hotelPriceStateKey, prices: initiallyValidDisplayPrices });
  const displayPrices =
    displayPriceState.key === hotelPriceStateKey
      ? displayPriceState.prices
      : initiallyValidDisplayPrices;
  const hotelCurrencyRatesRef = useRef<ExchangeRates | null>(null);
  const [hotelCurrencyRates, setHotelCurrencyRates] = useState<ExchangeRates>({});

  useFocusEffect(
    useCallback(() => {
      if (!hasPrice) return;
      let active = true;
      void readCurrencyPreference()
        .catch(() => null)
        .then(async (preferredCurrency) => {
          if (!active) return;
          if (
            canReuseHotelDisplayPrices({
              snapshot: passedDisplayPrices,
              providerNightly: result.pricePerNight!,
              providerTotal: result.totalPrice!,
              providerCurrency: result.currency,
              displayCurrency: passedDisplayCurrencyContext?.resolvedCurrency,
              preferredCurrency,
            })
          ) {
            setDisplayPriceState({
              key: hotelPriceStateKey,
              prices: passedDisplayPrices!,
            });
          }
          const [location, rates] = await Promise.all([
            preferredCurrency
              ? Promise.resolve(null)
              : travelApi.location().catch(() => null),
            hotelCurrencyRatesRef.current
              ? Promise.resolve(hotelCurrencyRatesRef.current)
              : travelApi
                  .currencyRates()
                  .then((payload) => payload.rates)
                  .catch(() => ({})),
          ]);
          if (!active) return;
          if (Object.keys(rates).length) hotelCurrencyRatesRef.current = rates;
          setHotelCurrencyRates(rates);
          if (
            canReuseHotelDisplayPrices({
              snapshot: passedDisplayPrices,
              providerNightly: result.pricePerNight!,
              providerTotal: result.totalPrice!,
              providerCurrency: result.currency,
              displayCurrency: passedDisplayCurrencyContext?.resolvedCurrency,
              preferredCurrency,
            })
          ) return;
          const resolution = resolveDisplayCurrencyContext({
            preferredCurrency,
            ipCountryCode: location?.countryCode,
            locale: Intl.DateTimeFormat().resolvedOptions().locale,
          });
          setDisplayPriceState({
            key: hotelPriceStateKey,
            prices: createHotelDisplayPrices(
              result.pricePerNight!,
              result.totalPrice!,
              result.currency,
              resolution.resolvedCurrency,
              rates,
            ),
          });
        });
      return () => {
        active = false;
      };
    }, [
      hasPrice,
      passedDisplayCurrencyContext?.resolvedCurrency,
      passedDisplayPrices?.nightly?.currency,
      passedDisplayPrices?.nightly?.providerAmount,
      passedDisplayPrices?.total?.providerAmount,
      hotelPriceStateKey,
      result.currency,
      result.id,
      result.pricePerNight,
      result.totalPrice,
    ]),
  );

  const nightlyPrice = displayPrices?.nightly;
  const relatedHotels = prepareNativeRelatedHotels({
    hotels: details?.relatedHotels ?? [],
    currentHotelId: result.id,
    displayCurrency: nightlyPrice?.currency,
    rates: hotelCurrencyRates,
  });

  const viewRelatedHotel = (item: NativeRelatedHotel) => {
    const snapshot = item.displayPrices;
    const consistentContext =
      snapshot?.nightly?.currency &&
      snapshot.nightly.currency === snapshot.total?.currency &&
      snapshot.nightly.currency === passedDisplayCurrencyContext?.resolvedCurrency;
    openHotelDetails(() => ({
      result: JSON.stringify(item.result),
      destination: String(
        params.destination || property?.city || result.location,
      ),
      checkIn,
      checkOut,
      guests: String(guestCount),
      rooms: String(roomCount),
      ...alertOccupancy,
      ...(journeyRequestId ? { journeyRequestId } : {}),
      ...(hotelResultsStack ? { hotelResultsStack: "1" } : {}),
      hotelDisplayPrices: snapshot ? JSON.stringify(snapshot) : "",
      displayCurrencyContext: consistentContext
        ? JSON.stringify(passedDisplayCurrencyContext)
        : "",
    }), hasDisplayOnlyInventory(item.result) ? undefined : {
      requestId: journeyRequestId,
      sourcePage: "/hotel-details",
      offerId: item.result.id,
    });
  };

  const staySummary = hotelStaySummary(checkIn, checkOut, guestCount, roomCount);
  const rateRows = buildNativeHotelRateRows({
    offers: hotelOffers,
    primaryHotel: result,
    propertyOffers: details?.propertyOffers,
    primaryProviderDetails: details?.providerDetails,
    nightlyPrice: displayPrices?.nightly ?? null,
    totalPrice: displayPrices?.total ?? null,
    hasPrice,
    displayCurrency: displayPrices?.total?.currency ?? result.currency ?? "USD",
    exchangeRates: hotelCurrencyRates,
  });
  const visibleRate = rateInfo && activeHotelTab === "deals" ? rateRows.find(row => row.id === rateInfo.id) : undefined;
  useEffect(() => {
    const pending = pendingRateObservation.current;
    if (!visibleRate || pending?.id !== visibleRate.id) return;
    pendingRateObservation.current = null;
    if (hasDisplayOnlyInventory(result)) return;
    journeyEvents.workflowDecision("RATE_DETAILS_OPENED", journeyRequestId, "/hotel-details", { offerId: pending.offerId }, pending.context);
  }, [journeyRequestId, result, visibleRate]);
  const openProviderInApp = async (url: string) => {
    const WebBrowser = await import("expo-web-browser");
    return WebBrowser.openBrowserAsync(url, { dismissButtonStyle: "close" });
  };

  const continueHotelRate = async (rateId: string) => {
    if (dealsOpeningRef.current.has(rateId)) return;
    const selected = rateRows.find(row => row.id === rateId && row.actionable);
    if (!selected) return;
    closeRateInfo();
    dealsOpeningRef.current.add(rateId);
    try {
      if (selected.offerId === "internal-rooms") {
        if (kurioticketWebUrl) await openProviderInApp(kurioticketWebUrl);
      } else {
        const response = await travelApi.hotelRedirect(selected.offerId, { handoff: journeyEvents.prepareHandoff(journeyRequestId), operationalRequestId: journeyRequestId });
        await openProviderInApp(response.url);
      }
    } catch {
      Alert.alert("Unable to open provider", "Please refresh and try again.");
    } finally {
      dealsOpeningRef.current.delete(rateId);
    }
  };

  const shareHotel = () =>
    void shareNativeResult({share:()=>Share.share({
      message: `${result.name} — ${address}${nightlyPrice ? ` — ${nightlyPrice.formatted}/night` : ""}`,
    }),product:"HOTEL",resultId:result.id,requestId:journeyRequestId}).catch(() => undefined);

  const returnToHotelResults = () => {
    if (hotelResultsStack) {
      const dismissCount = hotelResultsDismissCount(navigation.getState());
      if (dismissCount) {
        router.dismiss(dismissCount);
        return;
      }
    }
    router.replace({
      pathname: "/hotel-results",
      params: {
        destination: String(params.destination || result.location),
        checkIn,
        checkOut,
        guests: String(guestCount),
        rooms: String(roomCount),
        ...alertOccupancy,
      },
    });
  };

  const titleColor = theme.dark ? theme.textPrimary : "#020617";
  const metaColor = theme.dark ? theme.textSecondary : "#475569";
  const iconColor = theme.dark ? theme.icon : "#0F172A";

  const syncHotelTabsPinned = useCallback((offset: number) => {
    const stickyStart = hotelTabsStickyStartRef.current;
    const nextPinned = stickyStart !== null && offset >= stickyStart;
    if (nextPinned === hotelTabsPinnedRef.current) return;
    hotelTabsPinnedRef.current = nextPinned;
    setHotelTabsPinned(nextPinned);
  }, []);

  const selectHotelTab = useCallback((tab: HotelDetailTab) => {
    if (tab === activeHotelTabRef.current) return;
    prepareHotelSection(hotelSections[tab]);
    closeRateInfo();
    const targetOffset =
      hotelTabScrollOffsets.current[tab] ?? currentHotelScrollOffset.current;
    restoringHotelTabScrollRef.current = true;
    activeHotelTabRef.current = tab;
    setActiveHotelTab(tab);
    requestAnimationFrame(() => {
      hotelDetailScrollRef.current?.scrollTo({ y: targetOffset, animated: false });
      currentHotelScrollOffset.current = targetOffset;
      syncHotelTabsPinned(targetOffset);
      requestAnimationFrame(() => {
        restoringHotelTabScrollRef.current = false;
      });
    });
  }, [prepareHotelSection, syncHotelTabsPinned, closeRateInfo]);

  useEffect(() => {
    restoringHotelTabScrollRef.current = true;
    activeHotelTabRef.current = "deals";
    setActiveHotelTab("deals");
    currentHotelScrollOffset.current = 0;
    hotelTabsStickyStartRef.current = null;
    hotelTabsPinnedRef.current = false;
    setHotelTabsPinned(false);
    hotelTabScrollOffsets.current = { details: null, reviews: null, deals: 0 };
    requestAnimationFrame(() => {
      hotelDetailScrollRef.current?.scrollTo({ y: 0, animated: false });
      requestAnimationFrame(() => {
        restoringHotelTabScrollRef.current = false;
      });
    });
  }, [result.id]);

  return (
    <SafeAreaView
      style={[s.safe, { backgroundColor: hotelCanvasColor }]}
      edges={[]}
      onStartShouldSetResponderCapture={event => {
        if (!rateInfoRef.current) return false;
        const box = ratePopupBoundsRef.current;
        if (!box) return false;
        const { pageX, pageY } = event.nativeEvent;
        const trigger = rateInfoRef.current.anchor;
        const onTrigger = pageX >= trigger.x - 8 && pageX <= trigger.x + trigger.width + 8
          && pageY >= trigger.y - 8 && pageY <= trigger.y + trigger.height + 8;
        if (!onTrigger && (pageX < box.left || pageX > box.left + box.width ||
            pageY < box.top || pageY > box.top + box.height)) {
          closeRateInfo();
        }
        // Outside touches and drags still reach the underlying Hotel screen.
        return false;
      }}
    >
      <ScrollView
        ref={hotelDetailScrollRef}
        scrollEnabled={!lookAroundInteracting}
        stickyHeaderIndices={[2]}
        contentInsetAdjustmentBehavior="never"
        bounces={false}
        alwaysBounceVertical={false}
        overScrollMode="never"
        style={{ backgroundColor: hotelCanvasColor }}
        contentContainerStyle={{ paddingBottom: 24 + inset.bottom }}
        onScroll={({ nativeEvent }) => {
          const offset = nativeEvent.contentOffset.y;
          if (rateInfoRef.current) closeRateInfo();
          currentHotelScrollOffset.current = offset;
          syncHotelTabsPinned(offset);
          if (!restoringHotelTabScrollRef.current) {
            hotelTabScrollOffsets.current[activeHotelTabRef.current] = offset;
          }
        }}
        onScrollBeginDrag={closeRateInfo}
        onMomentumScrollBegin={closeRateInfo}
        scrollEventThrottle={16}
      >
        <View style={s.heroShell}>
          <NativeHotelGallery
            name={result.name}
            initialImages={images}
            theme={theme}
            accentColor={hotelAccent}
          />
        </View>

        <View style={s.identity}>
          <Text
            accessibilityRole="header"
            style={[s.hotelName, width <= 430 && s.hotelNamePhoneFit, { color: titleColor }]}
          >
            {result.name}
          </Text>
          {classification ? (
            <Text accessibilityLabel={`${classification} star hotel`} style={s.stars}>
              {"★".repeat(classification)}
            </Text>
          ) : null}
          {hotelReview && hotelReviewScore ? (
            <View style={s.reviewSummary}>
              <Users accessible={false} size={18} color={iconColor} />
              <Text style={[s.reviewText, { color: titleColor }]}> 
                <Text style={s.reviewPrimary}>{hotelReview.label} {hotelReviewScore}</Text>
                <Text style={[s.reviewSecondary, { color: metaColor }]}> · {hotelReview.count}</Text>
              </Text>
            </View>
          ) : null}
        </View>

        <View
          onLayout={({ nativeEvent }) => {
            hotelTabsStickyStartRef.current = nativeEvent.layout.y;
            syncHotelTabsPinned(currentHotelScrollOffset.current);
          }}
          style={[
            s.tabsShell,
            {
              paddingTop: hotelStickyTabsTop,
              marginTop: 1 - hotelStickyTabsTop,
              backgroundColor: hotelTabsPinned ? hotelCanvasColor : "transparent",
            },
          ]}
        >
          <View
            accessibilityRole="tablist"
            style={[s.tabsRow, { backgroundColor: hotelCanvasColor }]}
          >
            {(["deals", "details", "reviews"] as const).map((tab) => (
              <Pressable
                key={tab}
                accessibilityRole="tab"
                accessibilityState={{ selected: activeHotelTab === tab }}
                onPress={() => selectHotelTab(tab)}
                style={[
                  s.tab,
                  activeHotelTab === tab && { borderBottomColor: hotelAccent },
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={[
                    s.tabText,
                    width < 350 && s.tabTextCompact,
                    { color: theme.dark ? theme.textPrimary : "#1A1A1A" },
                    activeHotelTab === tab && { color: hotelAccent },
                  ]}
                >
                  {hotelDetailTabLabels[tab]}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        {activeHotelTab === "details" ? (
          <HotelStayEditor
            result={result}
            destination={String(params.destination || property?.city || result.location)}
            checkIn={checkIn}
            checkOut={checkOut}
            guests={guestCount}
            rooms={roomCount}
          />
        ) : null}

        <View style={s.detailBody}>
          {activeHotelTab === "details" && hotelAlertPlan && showHotelPriceAlert ? (
            <View style={s.hotelPriceAlert}>
              <HotelPriceAlert
                plan={hotelAlertPlan}
                journeyRequestId={journeyRequestId}
                hotel={result}
                hotelResults={[result]}
                available={availability.priceAlerts}
                displayCurrency={displayPrices?.total?.currency ?? result.currency ?? "USD"}
                rates={hotelCurrencyRates}
              />
            </View>
          ) : null}
          {activeHotelTab === "details" ? (
            <NativeHotelBookingDetails
              result={result}
              providerDetails={details?.providerDetails}
              property={property}
              locationProperty={locationProperty}
              detailsStatus={detailsStatus}
              classification={classification}
              relatedHotels={relatedHotels}
              relatedDestination={destination}
              theme={theme}
              onViewHotel={viewRelatedHotel}
              onLookAroundInteractionChange={setLookAroundInteracting}
            />
          ) : null}

          {activeHotelTab === "reviews" ? (
            <NativeHotelReviewsSection result={result} />
          ) : null}

          {activeHotelTab === "deals" ? (
            <NativeHotelRatesSection
              rows={rateRows}
              onViewDeal={(rateId) => void continueHotelRate(rateId)}
              onRateInfo={showRateInfo}
              stayDateText={staySummary.dateText}
              nightText={staySummary.nightText}
              detailsStatus={detailsStatus}
              theme={theme}
              accentColor={hotelAccent}
            />
          ) : null}
        </View>

      </ScrollView>

      {rateInfo && visibleRate ? (
        <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
          <NativeHotelRatePopover
            row={visibleRate}
            anchor={rateInfo.anchor}
            viewport={{ width, height }}
            theme={theme}
            onClose={closeRateInfo}
            onBoundsChange={bounds => { ratePopupBoundsRef.current = bounds; }}
          />
        </View>
      ) : null}

      {detailsStatus === "loading" ? (
        <View
          style={[
            StyleSheet.absoluteFill,
            s.detailsLoadingOverlay,
            { backgroundColor: hotelCanvasColor },
          ]}
        >
          <HotelDetailsLoadingState hotelName={result.name} width={width} theme={theme} />
        </View>
      ) : null}

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Back to hotel results"
        onPress={returnToHotelResults}
        style={[
          s.heroBack,
          {
            top: inset.top + 12,
            zIndex: detailsStatus === "loading" ? 40 : 20,
          },
        ]}
      >
        <DetailGlassSurface dark={false} variant="hotelLight" style={s.heroBackGlass} />
        <ArrowLeft size={25} strokeWidth={2.2} color="#0F172A" />
      </Pressable>
      <View style={[s.heroActions, { top: inset.top + 12 }]}>
        <DetailGlassSurface dark={false} variant="hotelLight" style={s.heroActionsGlass} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={saved ? `Remove ${result.name} hotel from saved` : `Save ${result.name} hotel`}
          accessibilityState={{ selected: saved }}
          onPress={() => void canonical.toggleHotel(result, params, journeyRequestId)}
          style={s.heroAction}
        >
          <View pointerEvents="none" style={s.heroHeartIcon}>
            <Heart
              size={22}
              strokeWidth={androidFavoriteColors.strokeWidth}
              color={saved ? androidFavoriteColors.savedStroke : androidFavoriteColors.unsavedStroke}
              fill={saved ? androidFavoriteColors.savedFill : androidFavoriteColors.unsavedFill}
            />
          </View>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Share ${result.name}`}
          onPress={shareHotel}
          style={s.heroAction}
        >
          <View pointerEvents="none" style={s.heroShareIcon}>
            <FlowIcon name="share" size={22} strokeWidth={androidFavoriteColors.strokeWidth} color={androidFavoriteColors.shareStroke} />
          </View>
        </Pressable>
      </View>



    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "white" },
  missing: { flex: 1, alignItems: "center", justifyContent: "center", gap: 14, padding: 30 },
  missingTitle: { fontSize: 18, lineHeight: 24, fontWeight: "700", fontFamily: appFonts.bold, textAlign: "center" },
  missingText: { fontSize: 13, lineHeight: 20, fontFamily: appFonts.regular, textAlign: "center" },
  missingButton: { minHeight: 44, paddingHorizontal: 18, borderRadius: 8, backgroundColor: colors.blue, alignItems: "center", justifyContent: "center" },
  missingButtonText: { color: "white", fontSize: 14, lineHeight: 20, fontWeight: "700", fontFamily: appFonts.bold },
  detailsLoadingOverlay: { zIndex: 30, overflow: "hidden" },
  heroShell: { position: "relative", width: "100%" },
  heroBack: { position: "absolute", left: 20, width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", zIndex: 20, shadowColor: "#0F172A", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.12, shadowRadius: 6, elevation: 6 },
  heroActions: { position: "absolute", right: 20, width: 96, height: 44, borderRadius: 22, flexDirection: "row", zIndex: 20, shadowColor: "#0F172A", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.12, shadowRadius: 6, elevation: 6 },
  heroAction: { width: 48, height: 44, alignItems: "center", justifyContent: "center" },
  heroHeartIcon: { transform: [{ translateX: 6 }] },
  heroShareIcon: { transform: [{ translateX: -6 }] },
  heroBackGlass: { position: "absolute", left: 2, right: 2, top: 2, bottom: 2, borderRadius: 20 },
  heroActionsGlass: { position: "absolute", left: 0, right: 0, top: 2, bottom: 2, borderRadius: 20 },
  identity: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8 },
  hotelName: { minWidth: 0, fontSize: 24, lineHeight: 30, fontWeight: "700", fontFamily: appFonts.bold, letterSpacing: -0.5 },
  hotelNamePhoneFit: { letterSpacing: -0.6 },
  stars: { marginTop: 4, color: "#F59E0B", fontSize: 20, lineHeight: 24, letterSpacing: 1.4, fontWeight: "400", fontFamily: appFonts.regular },
  reviewSummary: { marginTop: 5, minHeight: 22, flexDirection: "row", alignItems: "center", gap: 8 },
  reviewText: { flex: 1, minWidth: 0, fontSize: 14, lineHeight: 20 },
  reviewPrimary: { fontWeight: "700", fontFamily: appFonts.bold },
  reviewSecondary: { fontWeight: "400", fontFamily: appFonts.regular },
  tabsShell: { width: "100%", alignSelf: "stretch", minHeight: 45, paddingHorizontal: 8, zIndex: 10 },
  tabsRow: { alignSelf: "stretch", minHeight: 44, flexDirection: "row", flexWrap: "nowrap", alignItems: "stretch" },
  tab: { width: "33.333%", flexGrow: 0, flexShrink: 0, minWidth: 0, minHeight: 44, alignItems: "center", justifyContent: "center", borderBottomWidth: 2, borderBottomColor: "transparent" },
  tabText: { fontSize: 13, lineHeight: 18, fontWeight: "600", fontFamily: appFonts.semibold },
  tabTextCompact: { fontSize: 12 },
  detailBody: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 8, gap: 6 },
  hotelPriceAlert: { marginTop: -2, marginBottom: 10 },

});
