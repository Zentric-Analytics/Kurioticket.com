"use client";

import { useJourneyEvents } from "@/components/privacy/JourneyEventsProvider";
import { browserActivityConfirmationHeaders } from "@/lib/analyticsConsentClient";
import { useObservedResultDetails } from "@/components/privacy/useObservedResultDetails";
import { useOperationalHandoff } from "@/components/auth/OperationalHandoffProvider";
import { resultHandoffProtocol, resultHandoffProtocolHeader } from "@/lib/resultHandoffAuthorizationWire";
import { useResultsReturnIntent } from "@/components/results/useResultsReturnIntent";

import { useEffect, useRef, useState } from "react";
import { useLocale } from "@/components/layout/LocaleProvider";
import type { SavedHotelSnapshot } from "@/components/results/hotelSavedStorage";
import { useSavedHotel } from "@/components/results/useSavedHotel";
import { translations as enTranslations } from "@/lib/i18n/en";
import { useCurrencyRates } from "@/components/currency/CurrencyRatesProvider";
import { useRegion } from "@/components/region/RegionProvider";
import { Card } from "@/components/ui/Card";
import type { PublicHotelPropertyDetails, PublicHotelResult } from "@/lib/types";
import type { HotelRoomOption } from "@/lib/hotels/hotelRoomOptions";
import type { PublicHotelProviderDetails } from "@/lib/hotels/hotelProviderDetails";
import { formatDisplayPrice } from "@/lib/currency/formatCurrency";
import { getHotelPriceDetails } from "@/lib/hotels/hotelResultAvailability";
import {
  normalizeHotelClassificationStars,
  normalizeHotelReviewScale,
  normalizeHotelReviewScore,
} from "@/lib/hotels/hotelRatingSemantics";
import { normalizeHotelCalendarLocale } from "@/lib/hotelsDateFormatting";
import {
  buildHotelGalleryCandidates,
  getAdjacentHotelGalleryIndex,
  getHotelGalleryPhotoPosition,
  resolveHotelGalleryIndex,
} from "@/components/results/hotelGalleryPresentation";
import { buildHotelAmenityPresentation } from "@/components/results/hotelAmenityPresentation";
import { HotelDetailsBookingPanel } from "@/components/results/hotelDetails/HotelDetailsBookingPanel";
import { HotelDetailsGallery } from "@/components/results/hotelDetails/HotelDetailsGallery";
import { HotelDetailsHeader } from "@/components/results/hotelDetails/HotelDetailsHeader";
import { GuidedHotelRoomCard } from "@/components/results/hotelDetails/GuidedHotelRoomCard";
import { getLowestEstimateRoomId } from "@/components/results/hotelDetails/guidedHotelRoomPresentation";
import { getGuidedDealsDownstreamProducts } from "@/lib/deals/dealsGuidedJourneyOrder";
import {
  HotelDetailsLoadingState,
  HotelDetailsUnavailableState,
} from "@/components/results/hotelDetails/HotelDetailsPageStates";
import { HotelDetailsSections } from "@/components/results/hotelDetails/HotelDetailsSections";
import { StandaloneHotelDetails } from "@/components/results/hotelDetails/StandaloneHotelDetails";
import {
  findGuidedHotelRoom,
  getGuidedHotelRoomState,
  getHotelDetailsTaxesAndFeesIncluded,
} from "@/components/results/hotelDetails/guidedHotelRoomState";
import {
  buildHotelDetailsResultsHref,
  canUseHotelDetailsProviderLink,
  formatHotelDetailsRating,
  getDistinctHotelDetailsLocationParts,
  getHotelDetailsCancellationText,
  getHotelDetailsMealPlan,
  getHotelDetailsNightCount,
  getMeaningfulHotelDistance,
  isSafeHotelDetailsHttpUrl,
  localizeHotelDetailsAmenityItems,
  normalizeHotelDetailsWhitespace,
  parseHotelDetailsSearchCount,
  parseHotelDetailsSearchDate,
  toHotelDetailsTitleCase,
  translateKnownHotelDetailsLabel,
  type HotelDetailsProviderOffer,
  type HotelDetailsSearchContext,
} from "@/components/results/hotelDetails/hotelDetailsPresentation";
import {
  buildDealsHotelDetailsApiParams,
  buildDealsHotelDetailsSelection,
  isCurrentDealsHotelDetailsResponse,
  type DealsHotelDetailsRequestContext,
} from "@/lib/deals/dealsHotelDetails";
import type { DealsSearch } from "@/lib/deals/dealsSearchParams";
import type { DealsTripPlanHotel } from "@/lib/deals/dealsTripPlan";
import {
  getHotelReviewBand,
  getHotelReviewCount,
} from "@/components/results/hotelReviewPresentation";

export type { HotelDetailsSearchContext };

type HotelDetailsClientProps = {
  id: string;
  searchContext?: HotelDetailsSearchContext;
  mode?: "standalone" | "guided";
  requestContext?: DealsHotelDetailsRequestContext;
  guidedSearch?: DealsSearch;
  guidedDetailsScope?: string;
  confirming?: boolean;
  confirmationError?: string;
  onGuidedSelection?: (selection: DealsTripPlanHotel, requestId?: string | null) => void;
};

export function HotelDetailsClient({
  id,
  searchContext,
  mode = "standalone",
  requestContext,
  guidedSearch,
  guidedDetailsScope,
  confirming = false,
  confirmationError = "",
  onGuidedSelection,
}: HotelDetailsClientProps) {
  const journeyEvents = useJourneyEvents();
  const operationalHandoff = useOperationalHandoff();
  const { locale, t: dictionary } = useLocale();
  const { selectedOption } = useRegion();
  const currencyRates = useCurrencyRates();
  const t = (key: string) => dictionary[key] ?? enTranslations[key] ?? "";
  const [hotel, setHotel] = useState<PublicHotelResult | null>(null);
  const [loadedDetailContext, setLoadedDetailContext] = useState("");
  const [propertyDetails, setPropertyDetails] = useState<PublicHotelPropertyDetails | null>(null);
  const [locationDetails, setLocationDetails] = useState<PublicHotelPropertyDetails | null>(null);
  const [providerDetails, setProviderDetails] = useState<PublicHotelProviderDetails | null>(null);
  const [propertyOffers, setPropertyOffers] = useState<Array<{ hotel: PublicHotelResult; providerDetails: PublicHotelProviderDetails | null }>>([]);
  const [roomOptions, setRoomOptions] = useState<HotelRoomOption[]>([]);
  const [relatedHotels, setRelatedHotels] = useState<PublicHotelResult[]>([]);
  const [selectedRoomId, setSelectedRoomId] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [redirectError, setRedirectError] = useState("");
  const [redirecting, setRedirecting] = useState(false);
  const [preferredImageIndex, setPreferredImageIndex] = useState(0);
  const [failedImageUrls, setFailedImageUrls] = useState<Set<string>>(
    () => new Set(),
  );
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [resultReceivedAt, setResultReceivedAt] = useState<number | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const loadingRef = useRef<HTMLDivElement | null>(null);
  const errorRef = useRef<HTMLHeadingElement | null>(null);
  const retryFocusRef = useRef(false);
  const effectiveRequestContext = requestContext ?? {
    id,
    checkIn: searchContext?.checkIn ?? "",
    checkOut: searchContext?.checkOut ?? "",
    guests: searchContext?.guests ?? "",
    rooms: searchContext?.rooms ?? "",
  };
  const requestId = effectiveRequestContext.id;
  const requestCheckIn = effectiveRequestContext.checkIn;
  const requestCheckOut = effectiveRequestContext.checkOut;
  const requestGuests = effectiveRequestContext.guests;
  const requestRooms = effectiveRequestContext.rooms;
  const requestAdults = searchContext?.adults;
  const requestChildren = searchContext?.children;
  const validAlertOccupancy = (requestAdults === undefined || parseHotelDetailsSearchCount(requestAdults, 1, 12) !== null)
    && (requestChildren === undefined || parseHotelDetailsSearchCount(requestChildren, 0, 11) !== null);
  const detailContext = JSON.stringify([requestId, requestCheckIn, requestCheckOut, requestGuests, requestRooms, requestAdults, requestChildren, mode]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const unavailableFallback =
      enTranslations["hotelDetails.unavailableBody"] ||
      "This hotel quote is no longer available. Please search again for current prices.";

    queueMicrotask(() => {
      if (!active) return;
      setLoading(true);
      setHotel(null);
      setPropertyDetails(null);
      setLocationDetails(null);
      setProviderDetails(null);
      setRoomOptions([]);
      setRelatedHotels([]);
      setSelectedRoomId("");
      setLoadError("");
      setRedirectError("");
      setRedirecting(false);
      setResultReceivedAt(null);
      setPreferredImageIndex(0);
      setFailedImageUrls(new Set());
    });

    const detailsParams = buildDealsHotelDetailsApiParams({
      id: requestId,
      checkIn: requestCheckIn,
      checkOut: requestCheckOut,
      guests: requestGuests,
      rooms: requestRooms,
    });
    if (mode === "standalone") detailsParams.set("relatedLimit", "12");
    if (requestAdults !== undefined) detailsParams.set("adults", requestAdults);
    if (requestChildren !== undefined) detailsParams.set("children", requestChildren);

    fetch(
      `/api/hotels/details?${detailsParams.toString()}`,
      { signal: controller.signal },
    )
      .then(async (response) => {
        const data = (await response.json().catch(() => ({}))) as {
          hotel?: PublicHotelResult;
          propertyDetails?: PublicHotelPropertyDetails | null;
          locationDetails?: PublicHotelPropertyDetails | null;
          providerDetails?: PublicHotelProviderDetails | null;
          propertyOffers?: Array<{ hotel: PublicHotelResult; providerDetails: PublicHotelProviderDetails | null }>;
          roomOptions?: HotelRoomOption[];
          relatedHotels?: PublicHotelResult[];
          error?: string;
        };
        if (!response.ok || !data.hotel)
          throw new Error(data.error || unavailableFallback);
        if (!isCurrentDealsHotelDetailsResponse(requestId, data.hotel))
          throw new Error(unavailableFallback);
        return {
          hotel: data.hotel,
          propertyOffers: Array.isArray(data.propertyOffers) ? data.propertyOffers : [],
          propertyDetails: data.propertyDetails ?? null,
          locationDetails: data.locationDetails ?? data.propertyDetails ?? null,
          providerDetails: data.providerDetails ?? null,
          roomOptions: Array.isArray(data.roomOptions) ? data.roomOptions : [],
          relatedHotels: Array.isArray(data.relatedHotels)
            ? data.relatedHotels
            : [],
        };
      })
      .then(({ propertyOffers: nextPropertyOffers, hotel: nextHotel, propertyDetails: nextPropertyDetails, locationDetails: nextLocationDetails, providerDetails: nextProviderDetails, roomOptions: nextRoomOptions, relatedHotels: nextRelatedHotels }) => {
        if (!active) return;
        setHotel(nextHotel);
        setLoadedDetailContext(detailContext);
        setPropertyOffers(nextPropertyOffers);
        setPropertyDetails(nextPropertyDetails);
        setLocationDetails(nextLocationDetails);
        setProviderDetails(nextProviderDetails);
        setRoomOptions(nextRoomOptions);
        setRelatedHotels(nextRelatedHotels);
        setResultReceivedAt(Date.now());
        setLoadError("");
      })
      .catch((error) => {
        if (!active) return;
        if (error instanceof DOMException && error.name === "AbortError")
          return;
        setLoadError(
          error instanceof Error ? error.message : unavailableFallback,
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [
    detailContext,
    requestId,
    requestCheckIn,
    requestCheckOut,
    requestGuests,
    requestRooms,
    requestAdults,
    requestChildren,
    loadAttempt,
    mode,
  ]);

  const openedHotel = !loading && !loadError && loadedDetailContext === detailContext ? hotel : null;
  useObservedResultDetails("hotel", id, openedHotel ? {
    resultId: openedHotel.id,
    ...(typeof openedHotel.pricePerNight === "number" && Number.isFinite(openedHotel.pricePerNight) && openedHotel.pricePerNight > 0
      && typeof openedHotel.currency === "string" && /^[A-Z]{3}$/.test(openedHotel.currency) ? {
        observedResult: { label: openedHotel.name, provider: openedHotel.provider,
          amount: openedHotel.pricePerNight, currency: openedHotel.currency, priceBasis: "per_night" },
      } : {}),
  } : null, undefined, mode === "guided" ? guidedDetailsScope ?? false : undefined);

  async function runProviderRedirect(targetWindow?: Window | null, offerId = id) {
    if (!hotel || redirecting || !canUseHotelDetailsProviderLink(hotel)) return;
    if (offerId !== hotel.id && !propertyOffers.some(offer => offer.hotel.id === offerId)) return;
    setRedirecting(true);
    setRedirectError("");
    const handoff = journeyEvents.prepareHandoff("hotel", id);
    const operationalReference = operationalHandoff.prepare("hotel", id);
    try {
      const response = await fetch("/api/redirect", {
        method: "POST",
        referrerPolicy: "origin",
        headers: { "Content-Type": "application/json", [resultHandoffProtocolHeader]: resultHandoffProtocol, ...browserActivityConfirmationHeaders() },
        body: JSON.stringify({
          id: offerId,
          type: "hotel",
          sourcePage: "hotel_details",
          ...handoff(), ...operationalReference(),
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        url?: string;
        error?: string;
      };
      if (!response.ok || !data.url)
        throw new Error(data.error || t("hotelDetails.redirectError"));
      if (targetWindow && !targetWindow.closed) {
        targetWindow.location.replace(data.url);
        setRedirecting(false);
      } else {
        window.location.href = data.url;
      }
    } catch (error) {
      if (targetWindow && !targetWindow.closed) targetWindow.close();
      const message =
        error instanceof Error
          ? error.message
          : t("hotelDetails.redirectError");
      setRedirectError(message);
      setRedirecting(false);
      setResultReceivedAt(null);
      throw new Error(message);
    }
  }

  async function continueToProvider() {
    try {
      await runProviderRedirect();
    } catch {
      // Existing booking panels read redirectError from state.
    }
  }

  const savedHotelId = hotel?.id || id;

  function getHotelDetailsSnapshot(): SavedHotelSnapshot {
    if (!hotel) {
      throw new Error("Hotel details are unavailable.");
    }

    const snapshotPrice = getHotelPriceDetails(hotel);
    if (!snapshotPrice) {
      throw new Error("Cannot save a hotel without a valid live room rate.");
    }

    const parsedCheckIn = parseHotelDetailsSearchDate(searchContext?.checkIn);
    const parsedCheckOut = parseHotelDetailsSearchDate(searchContext?.checkOut);

    const hasValidStay =
      parsedCheckIn !== null &&
      parsedCheckOut !== null &&
      parsedCheckOut.getTime() > parsedCheckIn.getTime();

    const fallbackDate = new Date().toISOString().slice(0, 10);

    const checkIn = hasValidStay
      ? searchContext?.checkIn || fallbackDate
      : fallbackDate;

    const checkOut = hasValidStay
      ? searchContext?.checkOut || checkIn
      : checkIn;

    const contextualDestination = normalizeHotelDetailsWhitespace(
      searchContext?.destination || "",
    );

    const destination =
      contextualDestination && contextualDestination.length <= 120
        ? contextualDestination
        : hotel.location || hotel.neighbourhood || hotel.name;

    const snapshotGallery = buildHotelGalleryCandidates(
      hotel.imageUrls,
      hotel.imageUrl,
    );

    const snapshotImageIndex = resolveHotelGalleryIndex(
      snapshotGallery,
      failedImageUrls,
      preferredImageIndex,
    );

    const image =
      snapshotImageIndex >= 0 ? snapshotGallery[snapshotImageIndex] : undefined;

    const href = `${window.location.pathname}` + `${window.location.search}`;

    return {
      id: savedHotelId,
      provider: hotel.provider || "hotel",
      hotelName: hotel.name,
      destination,
      checkIn: `${checkIn}T00:00:00.000Z`,
      checkOut: `${checkOut}T00:00:00.000Z`,
      totalPrice: snapshotPrice.totalPrice,
      currency: snapshotPrice.currency,
      image,
      imageAlt: hotel.name,
      location: hotel.location,
      rating: hotel.rating,
      href,
      savedAt: new Date().toISOString(),
    };
  }

  const { isSaved, toggleSavedHotel } = useSavedHotel({
    hotelId: savedHotelId,
    getSnapshot: getHotelDetailsSnapshot,
    selectionKey: JSON.stringify([detailContext, savedHotelId]),
    searchRequestId: openedHotel && mode === "standalone" ? () => journeyEvents.interactionRequestId("hotel", id) : null,
    captureSearchReference: openedHotel && mode === "standalone" ? () => journeyEvents.captureDetailsRequest("hotel", id) : undefined,
  });

  const resultsHref = buildHotelDetailsResultsHref(searchContext);
  useResultsReturnIntent("hotel", mode === "guided" ? "" : resultsHref);
  const backToResultsText =
    t("hotelResults.backToResults") || "Back to Hotels results";

  function retryHotelLoad() {
    retryFocusRef.current = mode === "guided";
    setLoadAttempt((attempt) => attempt + 1);
  }

  useEffect(() => {
    if (retryFocusRef.current && loading)
      loadingRef.current?.focus({ preventScroll: true });
  }, [loading]);
  useEffect(() => {
    if (!retryFocusRef.current || loading) return;
    if (hotel && !loadError) headingRef.current?.focus({ preventScroll: true });
    else errorRef.current?.focus({ preventScroll: true });
    retryFocusRef.current = false;
  }, [hotel, loadError, loading]);

  if (loading) {
    return (
      <HotelDetailsLoadingState
        embedded={mode === "guided"}
        resultsHref={resultsHref}
        backToResultsText={backToResultsText}
        statusRef={loadingRef}
        loadingText={
          t("hotelDetails.loading") || enTranslations["hotelDetails.loading"]
        }
      />
    );
  }

  if (loadError || !hotel) {
    return (
      <HotelDetailsUnavailableState
        title={
          t("hotelDetails.unavailableTitle") ||
          enTranslations["hotelDetails.unavailableTitle"]
        }
        body={
          t("hotelDetails.unavailableBody") ||
          enTranslations["hotelDetails.unavailableBody"]
        }
        retryText={t("retry") || "Try again"}
        backToResultsText={backToResultsText}
        resultsHref={resultsHref}
        onRetry={retryHotelLoad}
        embedded={mode === "guided"}
        showBackLink={mode !== "guided"}
        headingLevel={mode === "guided" ? "h2" : "h1"}
        headingRef={errorRef}
      />
    );
  }

  const selectedRoom = findGuidedHotelRoom(roomOptions, selectedRoomId);
  const guidedSelection =
    mode === "guided" && guidedSearch && resultReceivedAt !== null
      ? buildDealsHotelDetailsSelection({
          hotel,
          roomOption: selectedRoom,
          allowStayOffer: roomOptions.length === 0,
          requestedHotelId: requestId,
          search: guidedSearch,
          resultReceivedAt,
        })
      : null;
  const usingStayOffer = Boolean(guidedSelection && !selectedRoom);
  const guidedPriceState =
    mode !== "guided" || usingStayOffer
      ? null
      : getGuidedHotelRoomState(roomOptions, selectedRoom);
  const propertyPriceDetails = getHotelPriceDetails(hotel);
  const priceDetails =
    mode === "guided"
      ? selectedRoom
        ? {
            pricePerNight: selectedRoom.pricePerNight,
            totalPrice: selectedRoom.totalPrice,
            currency: selectedRoom.currency,
          }
        : usingStayOffer ? propertyPriceDetails : null
      : propertyPriceDetails;
  const hasValidPrice = priceDetails !== null;
  const totalDisplayPrice = priceDetails
    ? formatDisplayPrice({
        amount: priceDetails.totalPrice,
        sourceCurrency: priceDetails.currency,
        displayCurrency: selectedOption.currency,
        convertSourceEstimate: true,
        rates: currencyRates.rates,
        isFallbackRate: currencyRates.isFallback,
      })
    : null;
  const nightlyDisplayPrice = priceDetails
    ? formatDisplayPrice({
        amount: priceDetails.pricePerNight,
        sourceCurrency: priceDetails.currency,
        displayCurrency: selectedOption.currency,
        convertSourceEstimate: true,
        rates: currencyRates.rates,
        isFallbackRate: currencyRates.isFallback,
      })
    : null;
  const priceUnavailableText =
    t("hotelResults.priceUnavailable") || "Price unavailable";
  const liveRateUnavailableText =
    t("hotelResults.liveRateUnavailable") ||
    "No live room rate is available for the selected dates.";
  const saveRequiresLiveRateText =
    t("hotelResults.saveRequiresLiveRate") ||
    "Saving is available once a live room rate is provided.";
  const discoveryBookingUnavailableText =
    t("hotelDetails.discoveryBookingUnavailable") ||
    "This property is available for discovery, but a live booking quote is not available yet.";
  const starRating =
    normalizeHotelClassificationStars(hotel.classificationStars) ?? null;
  const galleryCandidates = buildHotelGalleryCandidates(
    hotel.imageUrls,
    hotel.imageUrl,
  );
  const displayCandidates = galleryCandidates;
  const activeIndex = resolveHotelGalleryIndex(
    displayCandidates,
    failedImageUrls,
    preferredImageIndex,
  );
  const usableIndices = displayCandidates.reduce<number[]>(
    (indices, url, index) => {
      if (!failedImageUrls.has(url)) indices.push(index);
      return indices;
    },
    [],
  );
  const activeUrl = activeIndex >= 0 ? displayCandidates[activeIndex] : "";
  const showGalleryControls = usableIndices.length > 1;
  const photoPosition = getHotelGalleryPhotoPosition(
    usableIndices,
    activeIndex,
  );
  const activePosition = photoPosition.current;
  const photoCounter = (
    t("hotelResults.photoCounter") || "{{current}} of {{total}} photos"
  )
    .replace("{{current}}", String(activePosition))
    .replace("{{total}}", String(photoPosition.total));
  const photoPositionAnnouncement = (
    t("hotelDetails.photoPositionAnnouncement") ||
    "Photo {{current}} of {{total}}"
  )
    .replace("{{current}}", String(activePosition))
    .replace("{{total}}", String(photoPosition.total));
  const roomType = hotel.roomType
    ? translateKnownHotelDetailsLabel(
        toHotelDetailsTitleCase(hotel.roomType),
        t,
      )
    : "";
  const mealPlan = getHotelDetailsMealPlan(hotel, roomType, t);
  const cancellationText = getHotelDetailsCancellationText(
    hotel.cancellationInfo,
    t,
  );
  const distanceText = getMeaningfulHotelDistance(hotel.distanceFromCenter);
  const locationParts = getDistinctHotelDetailsLocationParts(
    hotel,
    distanceText,
  );
  const amenityItems = localizeHotelDetailsAmenityItems(
    buildHotelAmenityPresentation(hotel.amenities, hotel.amenities.length),
    t,
  );
  const reviewScale = normalizeHotelReviewScale(hotel.reviewScale);
  const normalizedReviewScore = normalizeHotelReviewScore(
    hotel.reviewScore,
    reviewScale,
  );
  const reviewBand = getHotelReviewBand(normalizedReviewScore, reviewScale);
  const reviewCount = getHotelReviewCount(hotel.reviewCount);
  const reviewLabel = providerDetails?.reviews?.sentiment?.trim() || hotel.reviewSentiment?.trim() || "";
  const reviewScore =
    reviewBand && reviewScale
      ? `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(normalizedReviewScore ?? 0)} / ${reviewScale}`
      : "";
  const compactReviewScore =
    reviewBand && reviewScale
      ? `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(
          normalizedReviewScore ?? 0,
        )}${reviewScale === 5 ? ` / ${reviewScale}` : ""}`
      : "";
  const reviewCountText =
    reviewCount !== null
      ? (reviewCount === 1
          ? t("hotelResults.review.single") || "{{count}} review"
          : t("hotelResults.review.multiple") || "{{count}} reviews"
        ).replace(
          "{{count}}",
          new Intl.NumberFormat(locale).format(reviewCount),
        )
      : "";
  const taxesAndFeesIncluded = getHotelDetailsTaxesAndFeesIncluded(
    mode,
    hotel.taxesAndFeesIncluded,
    selectedRoom,
  );
  const taxesText =
    taxesAndFeesIncluded === true
      ? t("hotelResults.taxesFeesIncluded")
      : taxesAndFeesIncluded === false
        ? t("hotelResults.taxesFeesNotIncluded")
        : "";
  const providerEnabled = canUseHotelDetailsProviderLink(hotel);
  const providerText =
    hotel.provider &&
    (hotel.dataSource !== "demo" || hotel.provider === "KAYAK sandbox") &&
    hotel.provider !== "Kurioticket static catalogue"
      ? `${t("providedBy")} ${hotel.provider}`
      : "";
  const providerUnavailableText =
    hotel.provider === "Kurioticket static catalogue"
      ? "Prices shown are estimated for trip planning. Live booking availability will be introduced before launch."
      : hotel.dataSource === "demo" && hotel.provider !== "KAYAK sandbox"
        ? ""
        : hotel.inventoryKind === "discovery" || !hasValidPrice
          ? discoveryBookingUnavailableText
          : !providerEnabled
            ? t("hotelDetails.directLinkUnavailable")
            : "";

  const standaloneProviderOffers: HotelDetailsProviderOffer[] = mode === "standalone"
    ? (propertyOffers.length ? propertyOffers : [{ hotel, providerDetails }]).flatMap(({ hotel: offer, providerDetails: supplied }) => {
        const price = getHotelPriceDetails(offer);
        if (!price || !canUseHotelDetailsProviderLink(offer) || offer.provider === "Kurioticket static catalogue") return [];
        const format = (amount: number) => formatDisplayPrice({
          amount, sourceCurrency: price.currency, displayCurrency: selectedOption.currency,
          convertSourceEstimate: true, rates: currencyRates.rates, isFallbackRate: currencyRates.isFallback,
        });
        const nightly = format(price.pricePerNight);
        return [{
          id: offer.id,
          providerName: offer.bookingProviderName?.trim() || offer.provider,
          providerLogoUrl: offer.providerLogoUrl,
          roomName: supplied?.rate?.roomName || offer.roomType || undefined,
          cancellationLabel: offer.cancellationInfo || undefined,
          suppliedRateFacts: [...(supplied?.rate?.conditions ?? []), ...(supplied?.rate?.rateBreakdown ?? []), ...(supplied?.rate?.bundledRate === undefined ? [] : [{ label: "Bundled rate", value: supplied.rate.bundledRate ? "Yes" : "No" }])],
          paymentLabel: supplied?.rate?.payLater === undefined ? undefined : supplied.rate.payLater ? "Pay later" : "Pay later not offered",
          nightlyPrice: nightly.formatted, nightlyPriceTitle: nightly.title,
          nightlyPriceAriaLabel: nightly.ariaLabel, totalPrice: format(price.totalPrice).formatted,
          taxesAndFeesLabel: offer.taxesAndFeesIncluded === undefined ? undefined : t(offer.taxesAndFeesIncluded ? "hotelResults.taxesFeesIncluded" : "hotelResults.taxesFeesNotIncluded"),
          action: { kind: "provider-handoff" as const, providerOfferId: offer.id },
        }];
      }) : [];
  const guidedHotelNextProduct = guidedSearch
    ? getGuidedDealsDownstreamProducts(guidedSearch.mode, "hotel")[0]
    : undefined;
  const guidedActionLabel =
    usingStayOffer ? t("deals.guided.hotelDetails.continueStay")
    : guidedHotelNextProduct === "car"
      ? t("deals.guided.hotelDetails.continueCars") ||
        "Continue with this room to cars"
      : t("deals.guided.hotelDetails.continueReview") ||
        "Continue with this room to review";
  const guidedUnavailableText =
    guidedPriceState === "selection-required"
      ? t("deals.guided.hotelDetails.selectRoomToContinue")
      : t("deals.guided.hotelDetails.optionsUnavailable");
  const lowestEstimateRoomId = getLowestEstimateRoomId(roomOptions);
  const savedHotelLabel = (
    isSaved
      ? t("hotelResults.removeSavedHotel") ||
        "Remove {{name}} from saved hotels"
      : hasValidPrice
        ? t("hotelResults.saveHotel") || "Save {{name}}"
        : saveRequiresLiveRateText
  ).replace("{{name}}", hotel.name);

  const saveActionText = isSaved ? t("saved") || "Saved" : t("save") || "Save";

  const sourceAttributions = (hotel.sourceAttributions || [])
    .map((attribution) => ({
      provider: attribution.provider.trim(),
      providerUri: attribution.providerUri?.trim(),
    }))
    .filter((attribution) => attribution.provider);

  const staySummary = (() => {
    const checkInDate = parseHotelDetailsSearchDate(searchContext?.checkIn);
    const checkOutDate = parseHotelDetailsSearchDate(searchContext?.checkOut);
    const guestCount = parseHotelDetailsSearchCount(
      searchContext?.guests,
      1,
      12,
    );
    const roomCount = parseHotelDetailsSearchCount(searchContext?.rooms, 1, 6);

    if (
      checkInDate === null ||
      checkOutDate === null ||
      guestCount === null ||
      roomCount === null
    ) {
      return null;
    }

    const nightCount = getHotelDetailsNightCount(checkInDate, checkOutDate);

    if (nightCount === null) {
      return null;
    }

    const dateFormatter = new Intl.DateTimeFormat(
      normalizeHotelCalendarLocale(locale),
      {
        month: "short",
        day: "numeric",
        year: "numeric",
      },
    );

    const numberFormatter = new Intl.NumberFormat(locale);

    const guestLabel =
      guestCount === 1
        ? t("guestSingular") || "guest"
        : t("guestPlural") || "guests";

    const roomLabel =
      roomCount === 1
        ? t("roomSingular") || "room"
        : t("roomPlural") || "rooms";

    const nightLabel =
      nightCount === 1
        ? t("hotelDetails.nightSingular") || "night"
        : t("hotelDetails.nightPlural") || "nights";

    return {
      dateText: `${dateFormatter.format(checkInDate)} – ${dateFormatter.format(checkOutDate)}`,
      occupancyText:
        `${numberFormatter.format(guestCount)} ${guestLabel}, ` +
        `${numberFormatter.format(roomCount)} ${roomLabel}`,
      nightText: `${numberFormatter.format(nightCount)} ${nightLabel}`,
    };
  })();

  function markImageFailed(url: string) {
    setFailedImageUrls((current) => {
      if (current.has(url)) return current;
      const next = new Set(current);
      next.add(url);
      return next;
    });
  }

  function selectAdjacentImage(direction: -1 | 1) {
    const nextIndex = getAdjacentHotelGalleryIndex(
      displayCandidates,
      failedImageUrls,
      activeIndex,
      direction,
    );
    if (nextIndex !== -1) setPreferredImageIndex(nextIndex);
  }

  const guidedRoomSelector =
    mode === "guided" && !usingStayOffer ? (
      <fieldset
        className="min-w-0 border-t border-slate-200 pt-6 sm:pt-8 lg:pt-10"
        data-guided-room-selector
      >
        <legend className="text-xl font-extrabold text-slate-950">
          {t("deals.guided.hotelDetails.chooseRoom")}
        </legend>
        {roomOptions.length ? (
          <div
            className="mt-6 grid min-w-0 grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3"
            data-guided-room-grid
          >
            {roomOptions.map((option) => {
              const checked = selectedRoomId === option.id;
              const nightly = formatDisplayPrice({
                amount: option.pricePerNight,
                sourceCurrency: option.currency,
                displayCurrency: selectedOption.currency,
                convertSourceEstimate: true,
                rates: currencyRates.rates,
                isFallbackRate: currencyRates.isFallback,
              });
              const total = formatDisplayPrice({
                amount: option.totalPrice,
                sourceCurrency: option.currency,
                displayCurrency: selectedOption.currency,
                convertSourceEstimate: true,
                rates: currencyRates.rates,
                isFallbackRate: currencyRates.isFallback,
              });
              return (
                <GuidedHotelRoomCard
                  key={option.id}
                  option={option}
                  nightlyPrice={nightly}
                  totalPrice={total}
                  selected={checked}
                  lowestEstimate={option.id === lowestEstimateRoomId}
                  planningOptionText={t(
                    "deals.guided.hotelDetails.planningOption",
                  )}
                  lowestEstimateText={t(
                    "deals.guided.hotelDetails.lowestEstimate",
                  )}
                  perRoomNightText={t("deals.guided.hotelDetails.perRoomNight")}
                  indicativeTotalText={t(
                    "deals.guided.hotelDetails.indicativeTotal",
                  )}
                  selectRoomText={t("deals.guided.hotelDetails.selectRoom")}
                  selectedText={t("deals.guided.hotelDetails.selected")}
                  onSelect={() => setSelectedRoomId(option.id)}
                />
              );
            })}
          </div>
        ) : (
          <p
            role="status"
            className="mt-5 rounded-xl bg-amber-50 p-4 font-semibold text-amber-950"
          >
            {t("deals.guided.hotelDetails.optionsUnavailable")}
          </p>
        )}
      </fieldset>
    ) : null;

  const detailsHeader = (
    <HotelDetailsHeader
      embedded={mode === "standalone"}
      resultsHref={resultsHref}
      backToResultsText={backToResultsText}
      badges={hotel.badges}
      name={hotel.name}
      savedHotelLabel={savedHotelLabel}
      isSaved={isSaved}
      hasValidPrice={hasValidPrice}
      saveRequiresLiveRateText={saveRequiresLiveRateText}
      onSave={() => {
        if (isSaved || hasValidPrice) void toggleSavedHotel();
      }}
      saveActionText={saveActionText}
      starRating={starRating}
      starRatingAriaLabel={
        starRating
          ? t("hotelResults.starHotelAria").replace(
              "{{rating}}",
              formatHotelDetailsRating(starRating, locale),
            )
          : ""
      }
      isGoogleMapsProvider={hotel.provider === "Google Maps"}
      locationParts={locationParts}
      reviewBandVisible={Boolean(reviewBand)}
      reviewScore={reviewScore}
      reviewLabel={reviewLabel}
      reviewCountText={reviewCountText}
      sourceAttributions={sourceAttributions}
      isSafeAttributionUrl={isSafeHotelDetailsHttpUrl}
      headingLevel={mode === "guided" ? "h2" : "h1"}
      showBackLink={false}
      showSave={mode !== "guided"}
      allowExternalAttribution={mode !== "guided"}
      headingRef={mode === "guided" ? headingRef : undefined}
    />
  );

  if (mode === "standalone") {
    const roomChoices = roomOptions.map((option) => {
      const nightly = formatDisplayPrice({
        amount: option.pricePerNight,
        sourceCurrency: option.currency,
        displayCurrency: selectedOption.currency,
        convertSourceEstimate: true,
        rates: currencyRates.rates,
        isFallbackRate: currencyRates.isFallback,
      });
      const total = formatDisplayPrice({
        amount: option.totalPrice,
        sourceCurrency: option.currency,
        displayCurrency: selectedOption.currency,
        convertSourceEstimate: true,
        rates: currencyRates.rates,
        isFallbackRate: currencyRates.isFallback,
      });
      return {
        id: option.id,
        name: option.name,
        details: [option.bedConfiguration, option.mealPlan].filter(Boolean).join(" · "),
        nightly: (t("hotelResults.pricePerNight") || "{{price}} per night").replace("{{price}}", nightly.formatted),
        total: total.formatted,
      };
    });

    return (
      <main className="flex-1 bg-white sm:bg-[#f8fafc] lg:bg-[#F7F9FC]">
        <section className="py-0 lg:py-2">
          <div className="mx-auto w-full max-w-[1400px] px-0 lg:max-w-[1080px] lg:px-[30px]" data-hotel-details-page-shell>
            <div>
              <StandaloneHotelDetails
                hotelResultId={hotel.id}
                rateDisclosureContext={openedHotel ? { key: detailContext, selectionId: id } : null}
                locationIsSimulated={hotel.provider === "KAYAK sandbox"}
                hotelName={hotel.name}
                starRating={starRating}
                starRatingAriaLabel={starRating ? t("hotelResults.starHotelAria").replace("{{rating}}", formatHotelDetailsRating(starRating, locale)) : ""}
                locationParts={propertyDetails ? [
                  [propertyDetails.city, propertyDetails.country].filter(Boolean).join(", "),
                  propertyDetails.neighbourhood,
                ].filter(Boolean) : locationParts}
                propertyDetails={propertyDetails}
                locationDetails={locationDetails}
                providerDetails={providerDetails}
                reviewScore={compactReviewScore}
                mobileReviewScale={reviewScale}
                reviewLabel={reviewLabel}
                reviewCountText={reviewCountText}
                reviewSource={hotel.reviewSource}
                relatedHotels={relatedHotels}
                relatedSearchContext={{
                  destinationId: searchContext?.destinationId,
                  destination: propertyDetails?.city || locationDetails?.city || searchContext?.destination,
                  checkIn: requestCheckIn,
                  checkOut: requestCheckOut,
                  guests: requestGuests,
                  adults: requestAdults,
                  children: requestChildren,
                  destinationLocation: searchContext?.destinationLocation,
                  rooms: requestRooms,
                  petFriendly: searchContext?.petFriendly,
                  roomComposition: searchContext?.roomComposition,
                  provider: searchContext?.provider,
                }}
                priceAlert={staySummary && hasValidPrice && searchContext?.destination?.trim() ? {
                  hotel,
                  selectionId: openedHotel && validAlertOccupancy && searchContext.petFriendly !== null && searchContext.roomComposition !== null ? id : undefined,
                  search: {
                    destination: searchContext.destination.trim(),
                    checkIn: requestCheckIn,
                    checkOut: requestCheckOut,
                    guests: Number(requestGuests),
                    adults: requestAdults === undefined ? undefined : Number(requestAdults),
                    children: requestChildren === undefined ? undefined : Number(requestChildren),
                    rooms: Number(requestRooms),
                    petFriendly: searchContext.petFriendly ?? undefined,
                    roomComposition: searchContext.roomComposition ?? undefined,
                  },
                } : undefined}
                amenityItems={amenityItems}
                isSaved={isSaved}
                savedHotelLabel={savedHotelLabel}
                saveText={saveActionText}
                onSave={() => { if (isSaved || hasValidPrice) void toggleSavedHotel(); }}
                resultsHref={resultsHref}
                staySummary={staySummary}
                totalDisplayPrice={totalDisplayPrice}
                nightlyDisplayPrice={nightlyDisplayPrice}
                estimatedTotalText={t("hotelResults.estimatedStayTotal") || "Estimated total"}
                perNightText={t("hotelResults.pricePerNight") || "{{price}} per night"}
                taxesText={taxesText}
                planningPriceText={t("hotelDetails.planningPriceMayVary") || "Final taxes, availability, and terms may vary."}
                roomChoices={roomChoices}
                providerOffers={standaloneProviderOffers}
                onProviderOfferHandoff={
                  standaloneProviderOffers.length
                    ? async (providerOfferId, targetWindow) => {
                        await runProviderRedirect(targetWindow, providerOfferId);
                      }
                    : undefined
                }
                galleryProps={{
                  activeUrl,
                  hotelName: hotel.name,
                  imageAlt: t("hotelResults.hotelImageAlt").replace("{{name}}", hotel.name).replace("{{location}}", hotel.location ? ` ${t("hotelResults.nearLocation").replace("{{location}}", hotel.location)}` : ""),
                  imageUnavailableText: t("hotelResults.imageUnavailable"),
                  showGalleryControls,
                  onPrevious: () => selectAdjacentImage(-1),
                  onNext: () => selectAdjacentImage(1),
                  previousPhotoLabel: t("hotelResults.previousPhoto") || "Previous photo",
                  nextPhotoLabel: t("hotelResults.nextPhoto") || "Next photo",
                  photoCounter,
                  photoPositionAnnouncement,
                  usableIndices,
                  displayCandidates,
                  activeIndex,
                  activePosition,
                  selectPhotoLabel: t("hotelResults.selectPhoto") || "Show photo {{number}}",
                  viewAllPhotosLabel: t("hotelDetails.viewAllPhotos") || "View all photos",
                  remainingPhotosLabel: t("hotelDetails.remainingPhotos") || "+{{count}} photos",
                  openPhotoViewerLabel: t("hotelDetails.openPhotoViewer") || "Open photo {{current}} of {{total}} for {{hotelName}}",
                  closePhotoViewerLabel: t("hotelDetails.closePhotoViewer") || "Close photo viewer",
                  photoViewerTitle: (t("hotelDetails.photoViewerTitle") || "Photos for {{hotelName}}").replace("{{hotelName}}", hotel.name),
                  onSelectImage: setPreferredImageIndex,
                  onImageError: markImageFailed,
                }}
                labels={{
                  backToResults: t("hotelDetails.backToHotelResults") || "Back to hotel results",
                  share: t("hotelDetails.share") || "Share",
                  shared: t("hotelDetails.shared") || "Copied",
                  map: t("hotelDetails.map") || "Map",
                  streetView: t("hotelDetails.streetView") || "Street View",
                  yourStay: t("hotelDetails.yourStay") || "Your stay",
                  edit: t("edit") || "Edit",
                  continueBooking: t("hotelDetails.continueBooking") || "Continue booking",
                  viewDeal: t("hotelDetails.viewDeal") || "View deal",
                  roomTitle: t("hotelDetails.roomOptionsTitle") || "Room options",
                  closeRooms: t("hotelDetails.closeRoomOptions") || "Close room options",
                  roomTerms: t("hotelDetails.termsBody") || "Final room availability and terms must be confirmed.",
                  moreHotelsIn: t("hotelDetails.moreHotelsIn") || "More hotels in {{destination}}",
                  viewHotel: t("hotelResults.viewHotel") || "View hotel",
                  pricePerNight: t("hotelResults.pricePerNight") || "{{price}} per night",
                  estimatedStayTotal: t("hotelResults.estimatedStayTotal") || "estimated stay total",
                  priceUnavailable: t("hotelDetails.priceUnavailable") || "Price unavailable",
                  imageUnavailable: t("hotelResults.imageUnavailable") || "Image unavailable",
                  imageAlt: t("hotelResults.hotelImageAlt") || "{{name}} stay option{{location}}",
                  nearLocation: t("hotelResults.nearLocation") || "near {{location}}",
                  starHotelAria: t("hotelResults.starHotelAria") || "{{rating}}-star hotel",
                }}
              />
            </div>
          </div>
        </section>
      </main>
    );
  }

  const detailsContent = (
    <section className="border-b border-border bg-white">
      <div
        className="py-6 sm:py-8 lg:py-10"
      >
        <div className="space-y-6 sm:space-y-8 lg:space-y-10">
          {detailsHeader}

          <div
            className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start lg:gap-8"
            data-hotel-property-booking-layout
          >
            <Card
              variant="flat"
              className="min-w-0 overflow-hidden p-0 shadow-[0_12px_32px_-26px_rgba(2,28,43,0.32)]"
            >
              <HotelDetailsGallery
                embedded
                activeUrl={activeUrl}
                hotelName={hotel.name}
                imageAlt={t("hotelResults.hotelImageAlt")
                  .replace("{{name}}", hotel.name)
                  .replace(
                    "{{location}}",
                    hotel.location
                      ? ` ${t("hotelResults.nearLocation").replace("{{location}}", hotel.location)}`
                      : "",
                  )}
                imageUnavailableText={t("hotelResults.imageUnavailable")}
                showGalleryControls={showGalleryControls}
                onPrevious={() => selectAdjacentImage(-1)}
                onNext={() => selectAdjacentImage(1)}
                previousPhotoLabel={
                  t("hotelResults.previousPhoto") || "Previous photo"
                }
                nextPhotoLabel={t("hotelResults.nextPhoto") || "Next photo"}
                photoCounter={photoCounter}
                photoPositionAnnouncement={photoPositionAnnouncement}
                usableIndices={usableIndices}
                displayCandidates={displayCandidates}
                activeIndex={activeIndex}
                activePosition={activePosition}
                selectPhotoLabel={
                  t("hotelResults.selectPhoto") || "Show photo {{number}}"
                }
                viewAllPhotosLabel={
                  t("hotelDetails.viewAllPhotos") || "View all photos"
                }
                openPhotoViewerLabel={
                  t("hotelDetails.openPhotoViewer") ||
                  "Open photo {{current}} of {{total}} for {{hotelName}}"
                }
                closePhotoViewerLabel={
                  t("hotelDetails.closePhotoViewer") || "Close photo viewer"
                }
                photoViewerTitle={(
                  t("hotelDetails.photoViewerTitle") ||
                  "Photos for {{hotelName}}"
                ).replace("{{hotelName}}", hotel.name)}
                onSelectImage={setPreferredImageIndex}
                onImageError={markImageFailed}
              />

              <HotelDetailsSections
                embedded
                roomTitle={
                  mode === "guided"
                    ? t("deals.guided.hotelDetails.roomInformation") ||
                      "Room information"
                    : t("hotelResults.roomDetails") || "Room"
                }
                roomItems={mode === "guided" ? [] : [roomType, mealPlan]}
                cancellationTitle={
                  t("hotelResults.cancellationDetails") || "Cancellation"
                }
                cancellationItems={mode === "guided" ? [] : [cancellationText]}
                amenitiesTitle={
                  t("hotelResults.amenitiesDetails") || "Amenities"
                }
                amenityItems={amenityItems}
              />
            </Card>

            <HotelDetailsBookingPanel
              priceDetailsAvailable={Boolean(priceDetails)}
              totalDisplayPrice={totalDisplayPrice}
              nightlyDisplayPrice={nightlyDisplayPrice}
              estimatedStayTotalText={t("hotelResults.estimatedStayTotal")}
              pricePerNightText={t("hotelResults.pricePerNight")}
              taxesText={taxesText}
              priceUnavailableText={priceUnavailableText}
              liveRateUnavailableText={liveRateUnavailableText}
              unavailablePresentation={
                guidedPriceState === "selection-required"
                  ? {
                      title: t(
                        "deals.guided.hotelDetails.selectionRequiredTitle",
                      ),
                      body: t(
                        "deals.guided.hotelDetails.selectionRequiredBody",
                      ),
                    }
                  : guidedPriceState === "room-options-unavailable"
                    ? {
                        title: t(
                          "deals.guided.hotelDetails.optionsUnavailable",
                        ),
                        body: t(
                          "deals.guided.hotelDetails.optionsUnavailableBody",
                        ),
                      }
                    : undefined
              }
              staySummary={staySummary}
              changeSearchHref={resultsHref}
              changeSearchText={
                t("hotelDetails.changeDatesGuests") || "Change dates and guests"
              }
              changeSearchAction={
                mode === "guided"
                  ? { kind: "hidden" }
                  : {
                      kind: "link",
                      href: resultsHref,
                      label:
                        t("hotelDetails.changeDatesGuests") ||
                        "Change dates and guests",
                    }
              }
              providerPriceLabel={
                mode === "guided"
                  ? t("deals.guided.hotelDetails.sourceEstimate") ||
                    enTranslations["deals.guided.hotelDetails.sourceEstimate"]
                  : t("hotelDetails.providerPrice") || "Provider price"
              }
              providerText={providerText}
              providerUnavailableText={
                mode === "guided" ? "" : providerUnavailableText
              }
              redirectError={redirectError}
              providerEnabled={providerEnabled}
              redirecting={redirecting}
              continueToProviderText={t("continueToProvider")}
              onContinue={continueToProvider}
              providerDisclaimerText={
                t("hotelDetails.providerDisclaimer") ||
                enTranslations["hotelDetails.providerDisclaimer"]
              }
              primaryAction={
                mode === "guided"
                  ? {
                      kind: "guided-room",
                      enabled: Boolean(guidedSelection) && !confirming,
                      pending: confirming,
                      label: guidedActionLabel,
                      accessibleLabel: `${guidedActionLabel}: ${selectedRoom?.name ?? hotel.name}, ${hotel.name}`,
                      unavailableMessage: guidedSelection
                        ? ""
                        : guidedUnavailableText,
                      error: confirmationError,
                      onActivate: () => {
                        if (guidedSelection)
                          onGuidedSelection?.(guidedSelection, guidedDetailsScope && openedHotel
                            ? journeyEvents.interactionRequestId("hotel", id, undefined, guidedDetailsScope) : null);
                      },
                    }
                  : undefined
              }
            />
          </div>
          {guidedRoomSelector}
        </div>
      </div>
    </section>
  );
  return mode === "guided" ? (
    <div data-guided-hotel-details-experience>{detailsContent}</div>
  ) : (
    <main className="flex-1 bg-surface-muted/40">{detailsContent}</main>
  );
}
