"use client";
import { readHotelDestinationSelection, writeHotelDestinationSelection } from "@/lib/hotels/destinationSelection";
import { readHotelPetFriendlyParam, readHotelRoomCompositionParam } from "@/lib/hotels/hotelSearchRouteCriteria";

import {
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import {
  BedDouble,
  Calendar,
  ChevronDown,
  ChevronRight,
  LoaderCircle,
  MapPin,
  Minus,
  PencilLine,
  Plus,
  Search,
  SlidersHorizontal,
  UserRound,
} from "lucide-react";

import { useRouteProgress } from "@/components/layout/RouteProgress";
import { HotelMobileResultsSummary } from "@/components/results/HotelMobileResultsSummary";
import { useLocale } from "@/components/layout/LocaleProvider";
import { HotelDestinationMobilePicker } from "@/components/search/HotelDestinationMobilePicker";
import { openMobilePickerWithKeyboard } from "@/components/search/mobilePickerKeyboardFocus";
import { HotelDesktopPopover } from "@/components/search/HotelDesktopPopover";
import { MessageBanner } from "@/components/ui/MessageBanner";
import { HotelMobilePickerShell } from "@/components/search/HotelMobilePickerShell";
import { MobileHotelGuestsRoomsPicker } from "@/components/search/MobileHotelGuestsRoomsPicker";
import appPickerStyles from "./HotelAppPickers.module.css";
import { MobileDatePickerDialog } from "@/components/search/MobileDateRangePicker";
import { useRegion } from "@/components/region/RegionProvider";
import {
  getHotelDestinationPrimaryLabel,
  getHotelDestinationSupportingLabel,
  normalizeHotelDestinationSearchValue,
  type HotelDestinationSuggestion,
} from "@/data/hotelDestinations";
import {
  hotelDestinationKindLabels,
  hotelDestinationKindTranslationKeys,
  useHotelDestinationAutocomplete,
} from "@/components/search/useHotelDestinationAutocomplete";
import { translations as enTranslations } from "@/lib/i18n/en";
import { formatTravelDateDisplay, formatTravelDateRangeDisplay } from "@/lib/dateFormatting/travelDateDisplay";
import {
  formatCompactHotelDateRange,
  normalizeHotelCalendarLocale,
} from "@/lib/hotelsDateFormatting";
import {
  buildHotelRecentSearch,
  syncBackendRecentSearch,
  upsertRecentSearch,
} from "@/lib/recent-searches";
import { cn } from "@/lib/utils";
import { getHotelLocationFieldDisplay } from "@/lib/search/hotelLocationFieldDisplay";

const parseIsoDate = (value: string) => {
  if (!value) return null;

  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) return null;

  const parsed = new Date(year, month - 1, day);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const toIsoDate = (date: Date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
};

const startOfLocalDay = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate());

const todayLocal = () => startOfLocalDay(new Date());

const isBeforeToday = (date: Date) =>
  startOfLocalDay(date).getTime() < todayLocal().getTime();

const addMonths = (date: Date, offset: number) =>
  new Date(date.getFullYear(), date.getMonth() + offset, 1);

const currentMonthStart = () => {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), 1);
};

type MonthCell = {
  date: Date;
  isCurrentMonth: boolean;
};

const buildMonthCells = (monthDate: Date): MonthCell[] => {
  const firstDay = new Date(monthDate.getFullYear(), monthDate.getMonth(), 1);
  const startOffset = firstDay.getDay();
  const startDate = new Date(
    monthDate.getFullYear(),
    monthDate.getMonth(),
    1 - startOffset,
  );

  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(
      startDate.getFullYear(),
      startDate.getMonth(),
      startDate.getDate() + index,
    );

    return {
      date,
      isCurrentMonth: date.getMonth() === monthDate.getMonth(),
    };
  });
};

const formatWeekdays = (locale: string) => {
  if (locale === "th-TH-u-ca-gregory") {
    return ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"];
  }

  return Array.from({ length: 7 }, (_, day) =>
    new Intl.DateTimeFormat(locale, { weekday: "short" }).format(
      new Date(2024, 0, 7 + day),
    ),
  );
};

const clampCount = (value: string, min: number, max: number) => {
  const parsed = Number.parseInt(value, 10);
  if (Number.isNaN(parsed)) return min;
  return Math.max(min, Math.min(max, parsed));
};

const normalizeGuestCount = (value: string | number | undefined) => {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  if (Number.isNaN(parsed)) return 1;
  return Math.max(1, Math.min(12, parsed));
};

const formatHotelSearchTemplate = (
  template: string,
  values: Record<string, string | number>,
) =>
  Object.entries(values).reduce(
    (formatted, [key, value]) =>
      formatted.replaceAll(`{{${key}}}`, String(value)),
    template,
  );

type HotelSearchDraft = {
  destinationId?: string;
  destination: string;
  checkIn: string;
  checkOut: string;
  guests: number;
  adults?: number;
  children?: number;
  rooms: number;
};

export type HotelSearchBarProps = {
  desktopPresentation?: "inline" | "sticky-dialog" | "results-flat";
  initialDesktopSection?: "destination" | "dates" | "guests" | null;
  submitOnDesktopOpen?: boolean;
  idPrefix?: string;
  onSubmitComplete?: () => void;
  initialDestination?: string;
  initialDestinationId?: string;
  initialCheckIn?: string;
  initialCheckOut?: string;
  initialGuests?: string | number;
  initialAdults?: string | number;
  initialChildren?: string | number;
  initialRooms?: string | number;
  initialSort?: string | null;
  introLabel?: string;
  desktopIdentityLabel?: string;
  errorRole?: "alert" | "status";
  compact?: boolean;
  mobileLayout?: "default" | "controls" | "drawer";
  mobileResultsSheet?: boolean;
  mobileLandingPresentation?: boolean;
  onOpenFilters?: () => void;
  onOpenMobileSearch?: () => void;
  onCloseMobileSearch?: () => void;
  onMobileDraftChange?: (draft: HotelSearchDraft) => void;
  onMobileNestedLayerChange?: (open: boolean) => void;
  onDesktopDraftChange?: (draft: HotelSearchDraft) => void;
  onSubmitStart?: (submittedParams: URLSearchParams) => void;
  className?: string;
  desktopFormRef?: (node: HTMLFormElement | null) => void;
};

export function HotelSearchBar({
  initialAdults,
  initialChildren,
  desktopPresentation = "inline",
  initialDesktopSection = null,
  submitOnDesktopOpen = false,
  idPrefix = "hotel-search",
  onSubmitComplete,
  initialDestination = "",
  initialDestinationId,
  initialCheckIn = "",
  initialCheckOut = "",
  initialGuests = 1,
  initialRooms = "1",
  initialSort = null,
  introLabel,
  desktopIdentityLabel,
  errorRole,
  compact = false,
  mobileLayout = "default",
  mobileResultsSheet = false,
  mobileLandingPresentation = false,
  onOpenFilters,
  onOpenMobileSearch,
  onCloseMobileSearch,
  onMobileDraftChange,
  onMobileNestedLayerChange,
  onDesktopDraftChange,
  onSubmitStart,
  className,
  desktopFormRef,
}: HotelSearchBarProps) {
  const { locale, t: dictionary } = useLocale();
  const { status: sessionStatus } = useSession();
  const t = useCallback(
    (key: string) => dictionary[key] ?? enTranslations[key] ?? "",
    [dictionary],
  );
  const getDestinationKindLabel = (kind: HotelDestinationSuggestion["kind"]) =>
    t(hotelDestinationKindTranslationKeys[kind]) || hotelDestinationKindLabels[kind];
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const currentSearchParams = searchParams.toString();
  const currentUrl = `${pathname}${currentSearchParams ? `?${currentSearchParams}` : ""}`;
  const { start: startRouteProgress } = useRouteProgress();
  const {
    selectedOption,
    selectedCountryCode,
    detectedCountryCode,
    hasUserSelectedRegion,
  } = useRegion();
  const [destination, setDestination] = useState(() => {
    const urlDestination = searchParams.get("destination") || "";
    const selected = readHotelDestinationSelection(searchParams.get("destinationLocation"), urlDestination);
    const initial = initialDestination || urlDestination;
    return selected && normalizeHotelDestinationSearchValue(initial) === normalizeHotelDestinationSearchValue(urlDestination)
      ? selected.submittedValue : initial;
  });
  const [destinationId, setDestinationId] = useState(
    initialDestinationId ?? searchParams.get("destinationId") ?? "",
  );
  const destinationDisplay = getHotelLocationFieldDisplay(destination, locale);
  const [selectedDestination, setSelectedDestination] = useState<HotelDestinationSuggestion>();
  const [checkIn, setCheckIn] = useState(initialCheckIn);
  const [checkOut, setCheckOut] = useState(initialCheckOut);
  const [hotelAdultCount, setHotelAdultCount] = useState(() =>
    normalizeGuestCount(initialAdults ?? searchParams.get("adults") ?? (normalizeGuestCount(initialGuests) - Number(initialChildren ?? searchParams.get("children") ?? 0))),
  );
  const [hotelChildCount, setHotelChildCount] = useState(() => clampCount(String(initialChildren ?? searchParams.get("children") ?? 0), 0, 11));
  const [rooms, setRooms] = useState(String(initialRooms || "1"));
  const [hotelPetFriendly, setHotelPetFriendly] = useState(
    () => searchParams.get("petFriendly") === "true",
  );
  const [draftHotelAdults, setDraftHotelAdults] = useState(1);
  const [draftHotelChildren, setDraftHotelChildren] = useState(0);
  const [draftHotelRooms, setDraftHotelRooms] = useState(1);
  const [draftHotelPetFriendly, setDraftHotelPetFriendly] = useState(false);
  const [error, setError] = useState("");
  const [datesOpen, setDatesOpen] = useState(false);
  const [guestsRoomsOpen, setGuestsRoomsOpen] = useState(false);
  const [previousGuestsRoomsOpen, setPreviousGuestsRoomsOpen] = useState(guestsRoomsOpen);
  if (previousGuestsRoomsOpen !== guestsRoomsOpen) {
    setPreviousGuestsRoomsOpen(guestsRoomsOpen);
    if (guestsRoomsOpen) {
      setDraftHotelAdults(hotelAdultCount);
      setDraftHotelChildren(hotelChildCount);
      setDraftHotelRooms(clampCount(rooms, 1, 6));
      setDraftHotelPetFriendly(hotelPetFriendly);
    }
  }
  const [internalMobileSearchOpen, setInternalMobileSearchOpen] =
    useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const destinationInputRef = useRef<HTMLInputElement>(null);
  const [destinationMobilePickerOpen, setDestinationMobilePickerOpen] =
    useState(false);
  useEffect(() => {
    onMobileNestedLayerChange?.(
      destinationMobilePickerOpen || datesOpen || guestsRoomsOpen,
    );
    return () => onMobileNestedLayerChange?.(false);
  }, [
    datesOpen,
    destinationMobilePickerOpen,
    guestsRoomsOpen,
    onMobileNestedLayerChange,
  ]);
  const destinationMobileLauncherRef = useRef<HTMLButtonElement>(null);
  const datesMobileLauncherRef = useRef<HTMLButtonElement>(null);
  const guestsRoomsMobileLauncherRef = useRef<HTMLButtonElement>(null);
  const destinationWrapperRef = useRef<HTMLLabelElement>(null);
  const datesWrapperRef = useRef<HTMLDivElement>(null);
  const guestsRoomsWrapperRef = useRef<HTMLDivElement>(null);
  const mobileSearchPanelRef = useRef<HTMLFormElement>(null);
  const setSearchPanelRef = useCallback(
    (node: HTMLFormElement | null) => {
      mobileSearchPanelRef.current = node;
      desktopFormRef?.(node);
    },
    [desktopFormRef],
  );
  const mobileSearchContentRef = useRef<HTMLDivElement>(null);
  const mobileSearchScrollLockRef = useRef<{ restore: () => void } | null>(
    null,
  );
  const submittingResetTimeoutRef = useRef<number | null>(null);
  const initialDesktopActionConsumedRef = useRef(false);
  const mobileSearchOpen =
    mobileLayout === "drawer" ||
    (mobileLayout === "default" && internalMobileSearchOpen);
  const isPageLevelMobileDrawer = compact && mobileLayout === "drawer";

  const [hotelVisibleMonthDate, setHotelVisibleMonthDate] = useState(() => {
    const parsedCheckIn = parseIsoDate(initialCheckIn);
    if (parsedCheckIn) {
      return new Date(parsedCheckIn.getFullYear(), parsedCheckIn.getMonth(), 1);
    }

    return currentMonthStart();
  });

  const calendarLocale = useMemo(
    () => normalizeHotelCalendarLocale(locale),
    [locale],
  );
  const weekdays = useMemo(
    () => formatWeekdays(calendarLocale),
    [calendarLocale],
  );

  const dateSummary = useMemo(() => {
    const range = formatTravelDateRangeDisplay(checkIn, checkOut, calendarLocale);
    if (range) return range;
    return formatTravelDateDisplay(checkIn, calendarLocale) ?? t("hotelSearchDatePlaceholder");
  }, [calendarLocale, checkIn, checkOut, t]);

  const totalHotelGuests = hotelAdultCount + hotelChildCount;

  const guestsRoomsSummary = useMemo(() => {
    const normalizedGuests = Math.max(1, Math.min(12, totalHotelGuests));
    const normalizedRooms = clampCount(rooms, 1, 6);

    const guestLabel = t(
      normalizedGuests === 1 ? "guestSingular" : "guestPlural",
    );
    const roomLabel = t(normalizedRooms === 1 ? "roomSingular" : "roomPlural");

    return formatHotelSearchTemplate(t("hotelSearch.guestsRoomsSummary"), {
      guests: normalizedGuests,
      guestLabel,
      rooms: normalizedRooms,
      roomLabel,
    });
  }, [rooms, t, totalHotelGuests]);

  const hotelSearchIntroLabel = introLabel ?? t("hotelSearchIntroLabel");
  const hotelSearchIdentityLabel = desktopIdentityLabel ?? t("hotels");

  const mobileSearchSummary = useMemo(() => {
    const trimmedDestination = destination.trim() || t("destination");
    return formatHotelSearchTemplate(t("hotelSearch.mobileSummary"), {
      destination: trimmedDestination,
      dates: dateSummary,
      summary: guestsRoomsSummary,
    });
  }, [dateSummary, destination, guestsRoomsSummary, t]);

  const resultsSearchSummary = useMemo(
    () =>
      formatHotelSearchTemplate(t("hotelSearch.resultsSummary"), {
        dates:
          formatCompactHotelDateRange(checkIn, checkOut, calendarLocale) ??
          dateSummary,
        summary: guestsRoomsSummary,
      }),
    [calendarLocale, checkIn, checkOut, dateSummary, guestsRoomsSummary, t],
  );

  const checkInParsed = parseIsoDate(checkIn);
  const checkOutParsed = parseIsoDate(checkOut);
  const selectedCountryHint = hasUserSelectedRegion
    ? selectedCountryCode ?? selectedOption.code
    : "";
  const detectedCountryHint = selectedCountryHint ? "" : detectedCountryCode ?? "";
  const {
    handleKeyDown: handleDestinationAutocompleteKeyDown,
    highlight: destinationHighlight,
    loading: destinationSuggestionsLoading,
    recoveryMessage: destinationSuggestionsRecovery,
    open: destinationSuggestionsOpen,
    select: commitDestinationSuggestion,
    setHighlight: setDestinationHighlight,
    setOpen: setDestinationSuggestionsOpen,
    shouldShow: shouldShowDestinationSuggestions,
    suggestions: visibleDestinationSuggestions,
  } = useHotelDestinationAutocomplete({
    query: destination,
    selectedCountryHint,
    detectedCountryHint,
    locale,
  });

  useEffect(() => {
    if (
      desktopPresentation !== "sticky-dialog" ||
      initialDesktopActionConsumedRef.current
    ) {
      return;
    }

    initialDesktopActionConsumedRef.current = true;
    window.requestAnimationFrame(() => {
      if (submitOnDesktopOpen) {
        mobileSearchPanelRef.current?.requestSubmit();
        return;
      }

      if (initialDesktopSection === "destination") {
        destinationInputRef.current?.focus({ preventScroll: true });
        setDestinationSuggestionsOpen(true);
      } else if (initialDesktopSection === "dates") {
        setDatesOpen(true);
        datesMobileLauncherRef.current?.focus({ preventScroll: true });
      } else if (initialDesktopSection === "guests") {
        setGuestsRoomsOpen(true);
        guestsRoomsMobileLauncherRef.current?.focus({ preventScroll: true });
      }
    });
  }, [desktopPresentation, initialDesktopSection, submitOnDesktopOpen, setDestinationSuggestionsOpen]);

  useEffect(() => {
    if (!compact || mobileLayout === "default") return;

    onMobileDraftChange?.({
      destinationId: destinationId || undefined,
      destination,
      checkIn,
      checkOut,
      guests: Math.max(1, Math.min(12, totalHotelGuests)),
      adults: hotelAdultCount,
      children: hotelChildCount,
      rooms: clampCount(rooms, 1, 6),
    });
  }, [
    checkIn,
    checkOut,
    compact,
    destination,
    destinationId,
    mobileLayout,
    onMobileDraftChange,
    hotelAdultCount,
    hotelChildCount,
    rooms,
    totalHotelGuests,
  ]);

  useEffect(() => {
    if (!compact || mobileLayout !== "default" || !onDesktopDraftChange) {
      return;
    }

    onDesktopDraftChange({
      destinationId: destinationId || undefined,
      destination,
      checkIn,
      checkOut,
      guests: Math.max(1, Math.min(12, totalHotelGuests)),
      adults: hotelAdultCount,
      children: hotelChildCount,
      rooms: clampCount(rooms, 1, 6),
    });
  }, [
    checkIn,
    checkOut,
    compact,
    destination,
    destinationId,
    mobileLayout,
    onDesktopDraftChange,
    hotelAdultCount,
    hotelChildCount,
    rooms,
    totalHotelGuests,
  ]);

  useEffect(() => {
    const resetId = window.setTimeout(() => {
      setIsSubmitting(false);

      if (submittingResetTimeoutRef.current !== null) {
        window.clearTimeout(submittingResetTimeoutRef.current);
        submittingResetTimeoutRef.current = null;
      }
    }, 0);

    return () => window.clearTimeout(resetId);
  }, [currentUrl]);

  useEffect(() => {
    return () => {
      if (submittingResetTimeoutRef.current !== null) {
        window.clearTimeout(submittingResetTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;

      if (!(target instanceof Node)) return;

      if (target instanceof Element) {
        if (target.closest("[data-hotel-desktop-popover]")) return;

        const mobilePickerShell = target.closest(
          "[data-flight-mobile-picker-shell]",
        );

        if (mobilePickerShell) return;
      }

      if (!destinationWrapperRef.current?.contains(target)) {
        setDestinationSuggestionsOpen(false);
      }

      if (datesOpen && !datesWrapperRef.current?.contains(target)) {
        setDatesOpen(false);
      }

      if (guestsRoomsOpen && !guestsRoomsWrapperRef.current?.contains(target)) {
        setGuestsRoomsOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;

      if (destinationSuggestionsOpen) {
        event.stopImmediatePropagation();
        setDestinationSuggestionsOpen(false);
      } else if (datesOpen) {
        event.stopImmediatePropagation();
        setDatesOpen(false);
      } else if (guestsRoomsOpen) {
        event.stopImmediatePropagation();
        setGuestsRoomsOpen(false);
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [datesOpen, destinationSuggestionsOpen, guestsRoomsOpen, setDestinationSuggestionsOpen]);

  useEffect(() => {
    const releaseExistingLock = () => {
      mobileSearchScrollLockRef.current?.restore();
      mobileSearchScrollLockRef.current = null;
    };

    if (
      mobileLayout !== "default" ||
      !mobileSearchOpen ||
      typeof window === "undefined"
    ) {
      releaseExistingLock();
      return releaseExistingLock;
    }

    const mobileQuery = window.matchMedia("(max-width: 639px)");

    if (!mobileQuery.matches) {
      releaseExistingLock();
      return releaseExistingLock;
    }

    const bodyElement = document.body;
    const rootElement = document.documentElement;
    const scrollY = window.scrollY;
    const previousBodyStyles = {
      left: bodyElement.style.left,
      overflow: bodyElement.style.overflow,
      overscrollBehavior: bodyElement.style.overscrollBehavior,
      position: bodyElement.style.position,
      right: bodyElement.style.right,
      top: bodyElement.style.top,
      touchAction: bodyElement.style.touchAction,
      width: bodyElement.style.width,
    };
    const previousRootStyles = {
      overflow: rootElement.style.overflow,
      overscrollBehavior: rootElement.style.overscrollBehavior,
    };

    bodyElement.style.left = "0";
    bodyElement.style.overflow = "hidden";
    bodyElement.style.overscrollBehavior = "none";
    bodyElement.style.position = "fixed";
    bodyElement.style.right = "0";
    bodyElement.style.top = `-${scrollY}px`;
    bodyElement.style.touchAction = "none";
    bodyElement.style.width = "100%";
    rootElement.style.overflow = "hidden";
    rootElement.style.overscrollBehavior = "none";

    mobileSearchScrollLockRef.current = {
      restore: () => {
        bodyElement.style.left = previousBodyStyles.left;
        bodyElement.style.overflow = previousBodyStyles.overflow;
        bodyElement.style.overscrollBehavior =
          previousBodyStyles.overscrollBehavior;
        bodyElement.style.position = previousBodyStyles.position;
        bodyElement.style.right = previousBodyStyles.right;
        bodyElement.style.top = previousBodyStyles.top;
        bodyElement.style.touchAction = previousBodyStyles.touchAction;
        bodyElement.style.width = previousBodyStyles.width;
        rootElement.style.overflow = previousRootStyles.overflow;
        rootElement.style.overscrollBehavior =
          previousRootStyles.overscrollBehavior;
        window.scrollTo(0, scrollY);
      },
    };

    return releaseExistingLock;
  }, [mobileLayout, mobileSearchOpen]);

  const selectDestinationSuggestion = (suggestion: HotelDestinationSuggestion) => {
    setSelectedDestination(suggestion);
    setDestination(commitDestinationSuggestion(suggestion));
    setDestinationId(suggestion.id);
    setError("");
    window.requestAnimationFrame(() =>
      destinationInputRef.current?.focus({ preventScroll: true }),
    );
  };

  const handleDestinationKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) =>
    handleDestinationAutocompleteKeyDown(event, selectDestinationSuggestion);

  const closeHotelSearchPopovers = () => {
    setDestinationSuggestionsOpen(false);
    setDestinationMobilePickerOpen(false);
    setDatesOpen(false);
    setGuestsRoomsOpen(false);
  };

  const resetMobileSearchPanelScroll = useCallback(() => {
    const scrollContainers = [
      mobileSearchPanelRef.current,
      mobileSearchContentRef.current,
    ];

    scrollContainers.forEach((scrollContainer) => {
      if (!scrollContainer) return;

      scrollContainer.scrollTop = 0;
      scrollContainer.scrollTo({ left: 0, top: 0 });
    });
  }, []);

  useEffect(() => {
    if (!mobileSearchOpen || typeof window === "undefined") return;

    const frame = window.requestAnimationFrame(resetMobileSearchPanelScroll);

    return () => window.cancelAnimationFrame(frame);
  }, [mobileSearchOpen, resetMobileSearchPanelScroll]);

  const closeMobileSearchPanel = () => {
    closeHotelSearchPopovers();

    if (mobileLayout === "drawer") {
      onCloseMobileSearch?.();
      return;
    }

    setInternalMobileSearchOpen(false);
  };

  const openMobileSearchPanel = () => {
    closeHotelSearchPopovers();

    if (mobileLayout === "controls") {
      onOpenMobileSearch?.();
      return;
    }

    setInternalMobileSearchOpen(true);

    if (typeof window === "undefined") return;

    window.requestAnimationFrame(resetMobileSearchPanelScroll);
  };

  const handleToggleDates = () => {
    setDatesOpen((prev) => {
      const nextOpen = !prev;

      if (nextOpen) {
        setDestinationSuggestionsOpen(false);
        setDestinationMobilePickerOpen(false);
        setGuestsRoomsOpen(false);
      }

      return nextOpen;
    });
  };

  const handleToggleGuestsRooms = () => {
    setGuestsRoomsOpen((prev) => {
      const nextOpen = !prev;

      if (nextOpen) {
        setDestinationSuggestionsOpen(false);
        setDestinationMobilePickerOpen(false);
        setDatesOpen(false);
      }

      return nextOpen;
    });
  };

  const handleSelectHotelDate = (date: Date) => {
    if (isBeforeToday(date)) {
      return;
    }

    const selectedIso = toIsoDate(date);

    if (!checkIn || (checkIn && checkOut)) {
      setCheckIn(selectedIso);
      setCheckOut("");
      return;
    }

    if (selectedIso <= checkIn) {
      setCheckIn(selectedIso);
      setCheckOut("");
      return;
    }

    setCheckOut(selectedIso);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (isSubmitting) {
      return;
    }

    const trimmedDestination = destination.trim();
    const parsedRooms = Number.parseInt(rooms, 10);
    const normalizedGuests = Math.max(1, Math.min(12, totalHotelGuests));
    const normalizedRooms = Number.isNaN(parsedRooms)
      ? 1
      : Math.max(1, Math.min(6, parsedRooms));

    if (!trimmedDestination) {
      setError(t("hotelErrorEnterDestination"));
      destinationInputRef.current?.focus({ preventScroll: true });
      return;
    }

    setDestinationSuggestionsOpen(false);

    if (!checkIn) {
      setError(t("hotelErrorSelectCheckIn"));
      setDatesOpen(true);
      datesMobileLauncherRef.current?.focus({ preventScroll: true });
      return;
    }

    if (!checkOut) {
      setError(t("hotelErrorSelectCheckOut"));
      setDatesOpen(true);
      datesMobileLauncherRef.current?.focus({ preventScroll: true });
      return;
    }

    if (new Date(checkOut) <= new Date(checkIn)) {
      setError(t("hotelErrorCheckoutAfterCheckin"));
      setDatesOpen(true);
      datesMobileLauncherRef.current?.focus({ preventScroll: true });
      return;
    }

    if (normalizedGuests < 1 || normalizedGuests > 12) {
      setError(t("hotelErrorGuestsRange"));
      return;
    }

    if (normalizedRooms < 1 || normalizedRooms > 6) {
      setError(t("hotelErrorRoomsRange"));
      return;
    }

    // Retain the selected geography; a city-only display label is not a search identity.
    const searchDestination = trimmedDestination;

    const params = new URLSearchParams({
      destination: searchDestination,
      checkIn,
      checkOut,
      guests: String(normalizedGuests),
      adults: String(hotelAdultCount),
      children: String(hotelChildCount),
      rooms: String(normalizedRooms),
    });

    if (destinationId) {
      params.set("destinationId", destinationId);
    }
    const retainedLocation = readHotelDestinationSelection(searchParams.get("destinationLocation"), trimmedDestination);
    if (retainedLocation) {
      params.set("destination", trimmedDestination);
      params.set("destinationLocation", JSON.stringify(retainedLocation));
    }
    if (selectedDestination?.searchValue.trim() === trimmedDestination) {
      params.set("destination", trimmedDestination);
      writeHotelDestinationSelection(params, selectedDestination, trimmedDestination);
    }

    const previousPetFriendly = readHotelPetFriendlyParam(searchParams.get("petFriendly"));
    if (hotelPetFriendly) {
      params.set("petFriendly", "true");
    } else if (previousPetFriendly !== undefined && previousPetFriendly !== null) {
      params.set("petFriendly", "false");
    }

    const roomComposition = readHotelRoomCompositionParam(searchParams.get("roomComposition"));
    if (roomComposition?.length === normalizedRooms
      && roomComposition.reduce((total, room) => total + room.adults, 0) === hotelAdultCount
      && roomComposition.reduce((total, room) => total + room.children, 0) === hotelChildCount) {
      params.set("roomComposition", JSON.stringify(roomComposition));
    }

    if (initialSort) {
      params.set("sort", initialSort);
    }

    const providerMode = searchParams.get("provider");
    if (providerMode === "kayak-sandbox") {
      params.set("provider", providerMode);
    }

    const nextUrl = `/hotels/results?${params.toString()}`;

    setRooms(String(normalizedRooms));
    setError("");
    closeHotelSearchPopovers();
    const currentParams = new URLSearchParams(searchParams.toString());
    const submittedParams = new URLSearchParams(params);
    currentParams.sort();
    submittedParams.sort();
    if (pathname === "/hotels/results" && currentParams.toString() === submittedParams.toString()) {
      setIsSubmitting(false);
      if (mobileLayout === "drawer") {
        closeMobileSearchPanel();
      }
      onSubmitComplete?.();
      return;
    }

    setIsSubmitting(true);
    onSubmitStart?.(submittedParams);

    if (mobileLayout === "drawer") {
      closeMobileSearchPanel();
    }

    if (submittingResetTimeoutRef.current !== null) {
      window.clearTimeout(submittingResetTimeoutRef.current);
    }

    submittingResetTimeoutRef.current = window.setTimeout(() => {
      setIsSubmitting(false);
      submittingResetTimeoutRef.current = null;
    }, 15000);

    startRouteProgress();
    try {
      const recentSearch = buildHotelRecentSearch({
        destinationId: destinationId || undefined,
        destination: searchDestination,
        checkIn,
        checkOut,
        guests: normalizedGuests,
        adults: hotelAdultCount,
        children: hotelChildCount,
        rooms: normalizedRooms,
      });
      if (sessionStatus === "authenticated") {
        void syncBackendRecentSearch(recentSearch);
      } else {
        upsertRecentSearch(recentSearch);
      }
    } catch {
      // best effort only
    }
    router.push(nextUrl);
    onSubmitComplete?.();
  };

  const isStickyDialog = desktopPresentation === "sticky-dialog";
  const isResultsFlat = desktopPresentation === "results-flat";
  const isNavbarResultsSearch = isResultsFlat && idPrefix === "hotel-results-nav-search";
  const ResultsDestinationIcon = isNavbarResultsSearch ? BedDouble : MapPin;
  const fieldClassName = cn(
    "relative rounded-xl border border-slate-300 bg-white transition-colors hover:border-slate-400 focus-within:border-[#004BB8] focus-within:ring-2 focus-within:ring-[#004BB8]/25",
    isStickyDialog
      ? "min-h-[58px] rounded-none border-0 border-e border-slate-200/80 bg-white/90 px-3 py-1.5 flex flex-col justify-center outline-none hover:border-slate-200/80 focus-within:z-10 focus-within:border-slate-200/80 focus-within:bg-white focus-within:outline-none focus-within:ring-0"
      : compact
        ? cn(
            "min-h-[56px] px-3 py-2 sm:min-h-[54px] sm:px-3 sm:py-1.5 lg:rounded-none lg:border-0 lg:border-e lg:border-slate-200 lg:hover:border-slate-200 lg:focus-within:border-slate-200 lg:focus-within:ring-0",
            mobileSearchOpen &&
              cn(
                "min-h-[60px] rounded-none border-0 px-4 py-2.5 shadow-none sm:min-h-[54px] sm:rounded-xl sm:border-slate-300 sm:px-3 sm:py-1.5 sm:shadow-none lg:rounded-none lg:border-0 lg:border-e lg:border-slate-200",
                mobileResultsSheet && "min-h-16 rounded-[14px] border-[#D8E1EC] px-4 py-2 shadow-none hover:border-slate-400 hover:bg-slate-50 focus-within:border-[#004BB8] focus-within:bg-white focus-within:ring-2 focus-within:ring-[#004BB8]/25",
              ),
          )
        : "min-h-[54px] px-3 py-1.5 lg:rounded-none lg:border-0 lg:border-e lg:border-slate-200 lg:hover:border-slate-200 lg:focus-within:border-slate-200 lg:focus-within:ring-0",
    isResultsFlat && "lg:bg-white",
  );
  const valueControlClassName = cn(
    "focus-ring w-full rounded-md border-0 bg-transparent px-0 outline-none transition-colors",
    isStickyDialog
      ? "mt-0.5 h-5 min-w-0 text-sm font-medium leading-5 text-slate-950 placeholder:text-slate-400"
      : compact
        ? cn(
            "h-7 text-[15px] font-bold text-slate-950 placeholder:text-slate-500 sm:h-8 sm:text-[16px] sm:font-semibold md:text-sm",
            mobileSearchOpen && "h-9 text-[16px] sm:h-8",
          )
        : "h-8 text-[16px] text-slate-900 md:text-sm",
  );
  const fieldLabelClassName = cn(
    "block font-semibold uppercase",
    isStickyDialog
      ? "text-[0.62rem] leading-3 tracking-[0.12em] text-slate-500"
      : compact
        ? cn(
            "text-[10px] leading-4 tracking-[0.08em] text-slate-600 sm:mb-1 sm:text-xs sm:tracking-wide sm:text-slate-600",
            mobileSearchOpen &&
              cn(
                "mb-1.5 text-[0.68rem] font-black tracking-[0.16em] text-slate-500 sm:mb-1 sm:text-xs sm:font-semibold sm:tracking-wide sm:text-slate-600",
                mobileResultsSheet && "mb-0.5 text-[11px] font-bold uppercase tracking-[0.1em] text-slate-500",
              ),
          )
        : "mb-1 text-xs leading-4 tracking-wide text-slate-600",
  );

  return (
    <section
      data-hotel-results-edit-card={isResultsFlat ? "" : undefined}
      className={cn(
        "mx-auto w-full",
        compact ? "max-w-full sm:max-w-5xl" : "max-w-[1040px] space-y-3",
        className,
      )}
    >
      {compact && !mobileResultsSheet ? (
        <div
          inert={mobileSearchOpen ? true : undefined}
          aria-hidden={mobileSearchOpen ? true : undefined}
          className={cn(
            "sm:hidden",
            mobileSearchOpen && "pointer-events-none",
          )}
        >
          {onOpenFilters && mobileLayout !== "controls" ? (
            <div className="mx-auto flex w-full max-w-3xl min-w-0 items-stretch gap-2.5">
              <button
                type="button"
                aria-label={t("hotelResults.openFilters")}
                onClick={onOpenFilters}
                className="focus-ring relative inline-flex h-16 w-[72px] shrink-0 items-center justify-center rounded-md border border-[#004BB8]/12 bg-white px-2 text-[11px] font-semibold text-slate-800 shadow-[0_6px_16px_rgba(15,23,42,0.06)] transition hover:border-[#004BB8]/20 hover:text-slate-950 hover:shadow-[0_8px_18px_rgba(0,75,184,0.12)] focus-visible:border-[#004BB8]"
              >
                <span className="flex flex-col items-center justify-center gap-1 leading-none">
                  <SlidersHorizontal
                    className="text-[#004BB8]"
                    size={17}
                    strokeWidth={2.3}
                  />
                  <span>{t("filters")}</span>
                </span>
              </button>

              <button
                type="button"
                onClick={openMobileSearchPanel}
                className="focus-ring flex h-16 min-w-0 max-w-full flex-1 items-center justify-between gap-3 overflow-hidden rounded-md border border-[#004BB8]/12 bg-white px-4 py-0 text-start shadow-[0_6px_16px_rgba(15,23,42,0.06)] transition hover:border-[#004BB8]/20 hover:shadow-[0_8px_18px_rgba(0,75,184,0.12)] focus-visible:border-[#004BB8]"
              >
                <span className="flex min-w-0 flex-1 flex-col justify-center overflow-hidden">
                  <span className="block truncate text-[15px] font-bold leading-5 text-slate-950">
                    {destination.trim() || t("destination")}
                  </span>
                  <span className="mt-1 block truncate text-[12px] font-semibold leading-4 text-slate-700">
                    {resultsSearchSummary}
                  </span>
                </span>
                <span
                  aria-hidden="true"
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[#004BB8]/12 bg-[#004BB8]/8 text-[#004BB8] shadow-[inset_0_1px_0_rgba(255,255,255,0.8)]"
                >
                  <PencilLine size={16} strokeWidth={2.1} />
                </span>
              </button>
            </div>
          ) : mobileLayout === "controls" ? (
            <HotelMobileResultsSummary
              destination={destination.trim() || t("destination")}
              summary={resultsSearchSummary}
              ariaLabel={t("editHotelSearch")}
              onClick={openMobileSearchPanel}
              className="relative z-10"
            />
          ) : (
            <button
              type="button"
              onClick={openMobileSearchPanel}
              className="focus-ring w-full touch-manipulation rounded-xl border border-[#004BB8]/12 bg-white px-4 py-4 text-start shadow-[0_12px_26px_rgba(15,23,42,0.10)] transition [-webkit-tap-highlight-color:transparent] hover:border-[#004BB8]/20 focus-visible:border-[#004BB8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#004BB8]/35"
            >
              <span className="block truncate text-sm font-semibold text-slate-950">
                {mobileSearchSummary}
              </span>
            </button>
          )}
        </div>
      ) : !compact ? (
        <p className="px-1 text-sm font-medium text-slate-600">
          {hotelSearchIntroLabel}
        </p>
      ) : null}
      <form
        onSubmit={handleSubmit}
        ref={setSearchPanelRef}
        className={cn(
          compact
            ? mobileSearchOpen
              ? isPageLevelMobileDrawer
                ? "flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden bg-slate-50 sm:hidden"
                : "fixed inset-0 z-[10000] flex h-[100dvh] min-h-0 w-full min-w-0 flex-col overflow-hidden bg-slate-50 sm:hidden"
              : "hidden sm:block sm:space-y-2"
            : "space-y-4",
          mobileResultsSheet && "bg-transparent",
        )}
        noValidate
      >
        {compact && !mobileResultsSheet ? (
          <div className="shrink-0 border-b border-slate-200/80 bg-white px-4 pb-3 pt-[calc(0.85rem+env(safe-area-inset-top))] sm:hidden">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-base font-bold tracking-tight text-slate-950">
                {t("editHotelSearch")}
              </h2>
              <button
                type="button"
                aria-label={t("closeSearchForm")}
                onClick={closeMobileSearchPanel}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white text-base font-medium leading-none text-slate-600 shadow-sm transition hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#004BB8]/25"
              >
                ×
              </button>
            </div>
          </div>
        ) : null}
        <div
          ref={mobileSearchContentRef}
          data-hotel-results-edit-frame={isResultsFlat ? "" : undefined}
          className={cn(
            "overflow-visible",
            isStickyDialog
              ? "p-0 shadow-none"
              : compact
                ? cn(
                    "rounded-xl border border-slate-300 bg-slate-50 p-2 shadow-[0_14px_32px_rgba(15,23,42,0.14)] sm:rounded-[1.35rem] sm:border-slate-200/90 sm:bg-white sm:p-1.5 sm:shadow-[0_16px_36px_-24px_rgba(15,23,42,0.32)] sm:ring-1 sm:ring-slate-950/[0.02] lg:p-1",
                    mobileSearchOpen &&
                      cn("min-h-0 flex-1 overflow-y-auto overscroll-contain rounded-none border-0 bg-slate-50 px-4 py-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-none", mobileResultsSheet && "overflow-visible bg-transparent p-0 pb-0"),
                  )
                : "rounded-2xl border border-slate-200 bg-white p-1 shadow-[0_10px_28px_rgba(15,23,42,0.10)]",
            isResultsFlat && "lg:rounded-xl lg:border-[#CFD9E5] lg:bg-white lg:p-0 lg:shadow-[0_6px_20px_-13px_rgba(20,32,51,0.28)] lg:ring-0",
          )}
        >
          {!compact && desktopIdentityLabel ? (
            <div className="flex items-center px-1 pb-2 sm:hidden">
              <span
                className={cn(
                  "inline-flex items-center rounded-lg bg-[#004BB8]/8 px-3 font-semibold text-navy shadow-sm ring-1 ring-[#004BB8]/10",
                  mobileLandingPresentation
                    ? "gap-2 py-2 text-[16px]"
                    : "gap-1.5 py-1.5 text-[0.86rem]",
                )}
              >
                <BedDouble
                  aria-hidden="true"
                  className={cn(
                    "text-[#004BB8]",
                    mobileLandingPresentation ? "h-5 w-5" : "h-4 w-4",
                  )}
                  strokeWidth={2.15}
                />
                {hotelSearchIdentityLabel}
              </span>
            </div>
          ) : null}
          {!compact && desktopIdentityLabel ? (
            <div className="hidden items-center px-1 pb-2 sm:flex lg:pb-2.5">
              <span className="inline-flex items-center gap-2 rounded-lg bg-[#004BB8]/8 px-3.5 py-1.5 text-[0.925rem] font-semibold text-navy shadow-sm ring-1 ring-[#004BB8]/10">
                <BedDouble
                  aria-hidden="true"
                  className="h-[1.125rem] w-[1.125rem] text-[#004BB8]"
                  strokeWidth={2.15}
                />
                {hotelSearchIdentityLabel}
              </span>
            </div>
          ) : null}
          <div
            className={cn(
              isStickyDialog
                ? "grid min-h-[58px] grid-cols-[minmax(0,2.5fr)_minmax(0,1.45fr)_minmax(0,1.2fr)_112px] items-stretch gap-0 overflow-visible rounded-xl border border-slate-200/85 bg-white/90 shadow-[0_14px_34px_-28px_rgba(15,23,42,0.64)]"
                : "grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:gap-0",
              !isStickyDialog && compact
                ? cn(
                    isResultsFlat
                      ? "lg:grid-cols-[minmax(0,1fr)_260px_180px_52px]"
                      : "lg:grid-cols-[minmax(0,2.5fr)_minmax(0,1.45fr)_minmax(0,1.2fr)_112px]",
                    mobileSearchOpen &&
                      (mobileResultsSheet
                        ? "mx-auto flex w-full max-w-xl flex-col gap-0 overflow-visible bg-transparent sm:flex sm:max-w-none"
                        : "mx-auto flex w-full max-w-xl flex-col gap-0 overflow-hidden rounded-[14px] border border-slate-200 bg-white divide-y divide-slate-200 sm:grid sm:max-w-none sm:gap-1.5 lg:gap-0"),
                  )
                : !isStickyDialog
                  ? "lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1.4fr)_minmax(0,1.15fr)_104px]"
                  : undefined,
            )}
          >
            <div
              data-hotel-results-edit-fields={
                mobileResultsSheet ? "" : undefined
              }
              className={mobileResultsSheet ? "flex flex-col gap-2" : "contents"}
            >
            <label
              ref={destinationWrapperRef}
              data-hotel-results-edit-field={isResultsFlat ? "destination" : undefined}
              data-hotel-mobile-edit-row={
                mobileResultsSheet ? "destination" : undefined
              }
              className={cn(
                fieldClassName,
                "lg:rounded-s-xl",
                shouldShowDestinationSuggestions && "z-[1000]",
                mobileResultsSheet &&
                  "min-h-16 rounded-[12px] border border-[#D8E1EC] bg-white px-4 py-2 shadow-[0_2px_8px_rgba(15,23,42,0.035)] hover:bg-slate-50 focus-within:border-[#004BB8] focus-within:bg-white focus-within:ring-2 focus-within:ring-[#004BB8]/25",
              )}
            >
              {isResultsFlat ? <ResultsDestinationIcon data-hotel-results-edit-leading-icon="" aria-hidden="true" className="hidden lg:block" /> : null}
              <span data-hotel-results-edit-label={isResultsFlat ? "" : undefined} className={cn(fieldLabelClassName, mobileResultsSheet && "mb-1 text-[11px] font-bold leading-4 text-[#64748B]")}>
                {t("hotelSearchDestinationLabel")}
              </span>
              <span className="relative block">
                <button
                  ref={destinationMobileLauncherRef}
                  type="button"
                  onClick={() => {
                    openMobilePickerWithKeyboard(() => {
                      setDestinationMobilePickerOpen(true);
                      setDestinationSuggestionsOpen(false);
                      setDatesOpen(false);
                      setGuestsRoomsOpen(false);
                    }, `${idPrefix}-mobile-destination-input`);
                  }}
                  aria-haspopup="dialog"
                  aria-expanded={destinationMobilePickerOpen}
                  aria-label={t("chooseHotelDestination")}
                  data-hotel-mobile-edit-chevron={
                    mobileResultsSheet ? "false" : undefined
                  }
                  className={cn(
                    valueControlClassName,
                    "flex items-center gap-2 text-start sm:hidden",
                    !mobileLandingPresentation && "justify-between pe-2",
                    mobileResultsSheet &&
                      "mt-0.5 h-auto min-h-6 justify-start gap-0 pe-0 text-[16px] font-medium leading-5 text-slate-900",
                  )}
                >
                  {mobileLandingPresentation || mobileResultsSheet ? (
                    <span
                      data-hotel-destination-value={
                        mobileResultsSheet ? "" : undefined
                      }
                      className={cn(
                        "flex min-w-0 items-center gap-2",
                        mobileResultsSheet && "gap-2.5",
                      )}
                    >
                      <MapPin
                        aria-hidden="true"
                        className={cn(
                          "h-4 w-4 shrink-0 text-slate-700",
                          mobileResultsSheet && "h-[18px] w-[18px]",
                        )}
                      />
                      <span
                        className={cn(
                          "min-w-0",
                          !destination.trim() && "text-slate-400",
                        )}
                      >
                        <span className="block truncate">{destinationDisplay.primary || t("hotelSearchDestinationPlaceholder")}</span>
                        {destinationDisplay.secondary ? <span className="block truncate text-xs font-medium leading-4 text-slate-600">{destinationDisplay.secondary}</span> : null}
                      </span>
                    </span>
                  ) : (
                    <>
                      <span
                        className={cn(
                          "truncate",
                          !destination.trim() && "text-slate-400",
                        )}
                      >
                        {destination.trim() ||
                          t("hotelSearchDestinationPlaceholder")}
                      </span>
                      <ChevronDown
                        size={16}
                        className={cn(
                          "shrink-0 text-slate-500 transition-transform",
                          destinationMobilePickerOpen && "rotate-180",
                        )}
                      />
                    </>
                  )}
                </button>
                <MapPin
                  data-hotel-results-edit-inline-icon={isResultsFlat ? "" : undefined}
                  aria-hidden="true"
                  className="pointer-events-none absolute start-0 top-1/2 hidden h-4 w-4 -translate-y-1/2 text-slate-500 sm:block"
                />
                <input
                  data-hotel-results-edit-value={isResultsFlat ? "" : undefined}
                  ref={destinationInputRef}
                  type="text"
                  value={destination}
                  onChange={(event) => {
                    setDestination(event.target.value);
                    setDestinationId("");
                    setDestinationSuggestionsOpen(true);
                    setDestinationHighlight(0);
                    setError("");
                  }}
                  onFocus={() => {
                    setDestinationSuggestionsOpen(true);
                    setDatesOpen(false);
                    setGuestsRoomsOpen(false);
                  }}
                  onKeyDown={handleDestinationKeyDown}
                  role="combobox"
                  aria-autocomplete="list"
                  aria-expanded={shouldShowDestinationSuggestions}
                  aria-controls={`${idPrefix}-destination-suggestions`}
                  aria-activedescendant={
                    shouldShowDestinationSuggestions &&
                    visibleDestinationSuggestions[destinationHighlight]
                      ? `${idPrefix}-destination-suggestion-${visibleDestinationSuggestions[destinationHighlight].id}`
                      : undefined
                  }
                  placeholder={t("hotelSearchDestinationPlaceholder")}
                  className={cn(
                    valueControlClassName,
                    "placeholder:text-slate-400 max-sm:hidden sm:ps-6 focus:!shadow-none focus-visible:!shadow-none",
                    isResultsFlat && "lg:ps-0",
                  )}
                  required
                />
              </span>
              {shouldShowDestinationSuggestions ? (
                <HotelDesktopPopover
                  open={shouldShowDestinationSuggestions}
                  launcherRef={destinationInputRef}
                  preferredWidth={420}
                  desiredHeight={320}
                  onClose={() => setDestinationSuggestionsOpen(false)}
                  id={`${idPrefix}-destination-suggestions`}
                  role="listbox"
                  ariaLabel={t("hotelDestinationSuggestions")}
                  className={cn("p-1.5", isResultsFlat && "font-sans text-[#192024]")}
                >
                  {destinationSuggestionsLoading ? (
                    <div className="px-3 py-2.5 text-sm font-medium text-slate-500">
                      {t("findingDestinations")}
                    </div>
                  ) : visibleDestinationSuggestions.length ? (
                    visibleDestinationSuggestions.map((suggestion, index) => {
                      const isActive = destinationHighlight === index;
                      const detail = getHotelDestinationSupportingLabel(suggestion, locale);
                      const localizedName = getHotelDestinationPrimaryLabel(suggestion, locale);

                      return (
                        <button
                          key={suggestion.id}
                          id={`${idPrefix}-destination-suggestion-${suggestion.id}`}
                          type="button"
                          role="option"
                          aria-selected={isActive}
                          onClick={() =>
                            selectDestinationSuggestion(suggestion)
                          }
                          onMouseDown={(event) => event.preventDefault()}
                          onMouseEnter={() => setDestinationHighlight(index)}
                          className={cn(
                            "flex w-full items-start justify-between gap-3 rounded-xl px-3 py-2.5 text-start transition-colors",
                            isActive ? "bg-[#004BB8]/8" : "hover:bg-slate-50",
                          )}
                        >
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-semibold text-slate-950">
                              {localizedName}
                            </span>
                            <span className="mt-0.5 block truncate text-xs font-medium text-slate-600">
                              {detail || suggestion.country}
                            </span>
                          </span>
                          <span className="shrink-0 rounded-full bg-slate-100 px-2 py-1 text-[11px] font-bold text-slate-600">
                            {getDestinationKindLabel(suggestion.kind)}
                          </span>
                        </button>
                      );
                    })
                  ) : (
                    <div className="px-3 py-2.5 text-sm font-medium text-slate-500">
                      {destinationSuggestionsRecovery || t("noMatchingDestinationsYet")}
                    </div>
                  )}
                </HotelDesktopPopover>
              ) : null}
            </label>

            <div
              ref={datesWrapperRef}
              data-hotel-results-edit-field={isResultsFlat ? "dates" : undefined}
              data-hotel-mobile-edit-row={
                mobileResultsSheet ? "dates" : undefined
              }
              className={cn(
                fieldClassName,
                datesOpen && "z-[1000]",
                mobileResultsSheet &&
                  "min-h-16 rounded-[12px] border border-[#D8E1EC] bg-white px-4 py-2 shadow-[0_2px_8px_rgba(15,23,42,0.035)] hover:bg-slate-50 focus-within:border-[#004BB8] focus-within:bg-white focus-within:ring-2 focus-within:ring-[#004BB8]/25",
              )}
            >
              {isResultsFlat ? <Calendar data-hotel-results-edit-leading-icon="" aria-hidden="true" className="hidden lg:block" /> : null}
              <span data-hotel-results-edit-label={isResultsFlat ? "" : undefined} className={cn(fieldLabelClassName, mobileResultsSheet && "mb-1 text-[11px] font-bold leading-4 text-[#64748B]")}>
                {t("hotelSearchTravelDatesLabel")}
              </span>
              <button
                data-hotel-results-nav-date={isNavbarResultsSearch ? "" : undefined}
                data-hotel-results-edit-value={isResultsFlat ? "" : undefined}
                ref={datesMobileLauncherRef}
                type="button"
                onClick={handleToggleDates}
                aria-expanded={datesOpen}
                aria-haspopup="dialog"
                aria-label={t("chooseTravelDates")}
                data-hotel-mobile-edit-chevron={
                  mobileResultsSheet ? "true" : undefined
                }
                className={cn(
                  valueControlClassName,
                  "flex items-center gap-1.5 text-start",
                  mobileResultsSheet &&
                    "mt-0.5 grid h-auto min-h-6 grid-cols-[20px_minmax(0,1fr)_16px] items-center gap-2 text-[16px] font-medium leading-5 text-slate-900",
                )}
              >
                {isNavbarResultsSearch ? (
                  <>
                    <span data-hotel-results-nav-date-part="">
                      <Calendar aria-hidden="true" />
                      <span className="truncate">{checkInParsed?.toLocaleDateString(calendarLocale, { month: "short", day: "numeric" }) ?? t("deals.handoff.checkIn")}</span>
                    </span>
                    <span data-hotel-results-nav-date-part="">
                      <Calendar aria-hidden="true" />
                      <span className="truncate">{checkOutParsed?.toLocaleDateString(calendarLocale, { month: "short", day: "numeric" }) ?? t("deals.handoff.checkOut")}</span>
                    </span>
                  </>
                ) : (
                  <>
                    <Calendar
                      data-hotel-results-edit-inline-icon={isResultsFlat ? "" : undefined}
                      aria-hidden="true"
                      className={cn(
                        "h-4 w-4 shrink-0 text-slate-700",
                        mobileResultsSheet && "h-[18px] w-[18px]",
                      )}
                    />
                    <span className="truncate">{mobileResultsSheet || isResultsFlat ? formatCompactHotelDateRange(checkIn, checkOut, calendarLocale) ?? dateSummary : dateSummary}</span>
                  </>
                )}
                {mobileResultsSheet ? <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-slate-400" /> : null}
              </button>
              {datesOpen ? (
                <HotelDesktopPopover
                  open={datesOpen}
                  launcherRef={datesMobileLauncherRef}
                  preferredWidth={570}
                  desiredHeight={isStickyDialog ? 360 : 420}
                  onClose={() => setDatesOpen(false)}
                  className={cn(isStickyDialog ? "overflow-hidden p-2" : "p-3", isResultsFlat && "font-sans text-[#192024]")}
                >
                  <p className={cn("text-sm font-semibold text-slate-900", isStickyDialog ? "mb-1.5" : "mb-2.5")}>
                    {t("chooseTravelDates")}
                  </p>
                  <div className={cn("flex items-center justify-between", isStickyDialog ? "mb-2" : "mb-3")}>
                    <button
                      type="button"
                      aria-label={t("previousMonth")}
                      onClick={() =>
                        setHotelVisibleMonthDate((prev) => addMonths(prev, -1))
                      }
                      className={cn("focus-ring rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50", isStickyDialog ? "py-1" : "py-1.5")}
                    >
                      {t("previousMonthShort")}
                    </button>
                    <button
                      type="button"
                      aria-label={t("nextMonth")}
                      onClick={() =>
                        setHotelVisibleMonthDate((prev) => addMonths(prev, 1))
                      }
                      className={cn("focus-ring rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50", isStickyDialog ? "py-1" : "py-1.5")}
                    >
                      {t("nextMonthShort")}
                    </button>
                  </div>
                  <div className={cn("grid grid-cols-1 sm:grid-cols-2", isStickyDialog ? "gap-2" : "gap-3")}>
                    {[0, 1].map((monthOffset) => {
                      const monthDate = addMonths(
                        hotelVisibleMonthDate,
                        monthOffset,
                      );
                      const cells = buildMonthCells(monthDate);

                      return (
                        <div key={monthOffset}>
                          <p className={cn("text-center text-sm font-semibold text-slate-800", isStickyDialog ? "mb-1" : "mb-1.5")}>
                            {monthDate.toLocaleDateString(calendarLocale, {
                              month: "long",
                              year: "numeric",
                            })}
                          </p>
                          <div className={cn("grid grid-cols-7 text-center text-xs font-semibold text-slate-600", isStickyDialog ? "mb-1 gap-0.5" : "mb-1.5 gap-1")}>
                            {weekdays.map((weekday) => (
                              <span key={weekday}>{weekday}</span>
                            ))}
                          </div>
                          <div className={cn("grid grid-cols-7", isStickyDialog ? "gap-0.5" : "gap-1")}>
                            {cells.map((cell) => {
                              const day = cell.date;
                              const iso = toIsoDate(day);
                              const isCheckIn = iso === checkIn;
                              const isCheckOut = iso === checkOut;
                              const isPastDate = isBeforeToday(day);
                              const isInRange = !!(
                                checkInParsed &&
                                checkOutParsed &&
                                !isPastDate &&
                                day > checkInParsed &&
                                day < checkOutParsed
                              );

                              if (!cell.isCurrentMonth) {
                                return (
                                  <span
                                    key={`placeholder-${iso}`}
                                    aria-hidden="true"
                                    className={cn("justify-self-center", isStickyDialog ? "h-7 w-7" : "h-8 w-8")}
                                  />
                                );
                              }

                              return (
                                <button
                                  key={iso}
                                  type="button"
                                  aria-label={`${t(
                                    "hotelResults.selectDateAriaPrefix",
                                  )} ${day.toLocaleDateString(calendarLocale, {
                                    month: "long",
                                    day: "numeric",
                                    year: "numeric",
                                  })}`}
                                  onClick={() => handleSelectHotelDate(day)}
                                  disabled={isPastDate}
                                  className={`focus-ring flex items-center justify-center justify-self-center rounded-full transition-colors disabled:cursor-not-allowed ${isStickyDialog ? "h-7 w-7 text-xs" : "h-8 w-8 text-sm"} ${
                                    isPastDate
                                      ? "text-slate-300 hover:bg-transparent"
                                      : "text-slate-900 hover:bg-[#004BB8]/8"
                                  } ${
                                    isInRange
                                      ? "rounded-md bg-[#004BB8]/10 text-[#021C2B] hover:bg-[#004BB8]/10"
                                      : ""
                                  } ${
                                    isCheckIn || isCheckOut
                                      ? "bg-[#004BB8] text-white hover:bg-[#004BB8]"
                                      : ""
                                  }`}
                                >
                                  {day.getDate()}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <div className={cn("flex items-center justify-between gap-3 border-t border-slate-200", isStickyDialog ? "mt-2 pt-2" : "mt-4 pt-3")}>
                    <button
                      type="button"
                      onClick={() => {
                        setCheckIn("");
                        setCheckOut("");
                      }}
                      className={cn("focus-ring rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50", isStickyDialog ? "py-1.5" : "py-2")}
                    >
                      {t("clear")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setDatesOpen(false)}
                      className={cn("focus-ring rounded-lg bg-[#004BB8] px-4 text-sm font-semibold text-white shadow-[0_8px_18px_rgba(0,75,184,0.20)] transition-colors hover:bg-[#021C2B] active:bg-[#021C2B] focus-visible:ring-[#004BB8]/35", isStickyDialog ? "py-1.5" : "py-2")}
                    >
                      {t("done")}
                    </button>
                  </div>
                </HotelDesktopPopover>
              ) : null}
            </div>

            <div
              ref={guestsRoomsWrapperRef}
              data-hotel-results-edit-field={isResultsFlat ? "guests" : undefined}
              data-hotel-mobile-edit-row={
                mobileResultsSheet ? "guests" : undefined
              }
              className={cn(
                fieldClassName,
                guestsRoomsOpen && "z-[1000]",
                mobileResultsSheet &&
                  "min-h-16 rounded-[12px] border border-[#D8E1EC] bg-white px-4 py-2 shadow-[0_2px_8px_rgba(15,23,42,0.035)] hover:bg-slate-50 focus-within:border-[#004BB8] focus-within:bg-white focus-within:ring-2 focus-within:ring-[#004BB8]/25",
              )}
            >
              {isResultsFlat ? <UserRound data-hotel-results-edit-leading-icon="" aria-hidden="true" className="hidden lg:block" /> : null}
              <span data-hotel-results-edit-label={isResultsFlat ? "" : undefined} className={cn(fieldLabelClassName, mobileResultsSheet && "mb-1 text-[11px] font-bold leading-4 text-[#64748B]")}>
                {t("hotelSearchGuestsLabel")}
              </span>
              <button
                data-hotel-results-edit-value={isResultsFlat ? "" : undefined}
                ref={guestsRoomsMobileLauncherRef}
                type="button"
                onClick={handleToggleGuestsRooms}
                aria-expanded={guestsRoomsOpen}
                aria-haspopup="dialog"
                aria-label={t("chooseGuestsAndRooms")}
                data-hotel-mobile-edit-chevron={
                  mobileResultsSheet ? "true" : undefined
                }
                className={cn(
                  valueControlClassName,
                  "flex items-center justify-between gap-1.5 text-start",
                  mobileResultsSheet &&
                    "mt-0.5 grid h-auto min-h-6 grid-cols-[20px_minmax(0,1fr)_16px] items-center gap-2 text-[16px] font-medium leading-5 text-slate-900",
                )}
              >
                <span className={cn("flex min-w-0 items-center gap-2", mobileResultsSheet && "contents")}>
                  <UserRound
                    data-hotel-results-edit-inline-icon={isResultsFlat ? "" : undefined}
                    aria-hidden="true"
                    className={cn(
                      "h-4 w-4 shrink-0 text-slate-700",
                      mobileResultsSheet && "h-[18px] w-[18px]",
                      !mobileLandingPresentation && !mobileResultsSheet && "max-sm:hidden",
                    )}
                  />
                  <span className="truncate">{guestsRoomsSummary}</span>
                </span>
                {mobileResultsSheet ? (
                  <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-slate-400" />
                ) : (
                  <ChevronDown
                    data-hotel-results-edit-chevron={isResultsFlat ? "" : undefined}
                    size={16}
                    className={`shrink-0 text-slate-500 transition-transform ${
                      guestsRoomsOpen ? "rotate-180" : ""
                    }`}
                  />
                )}
              </button>
              {guestsRoomsOpen ? (
                <HotelDesktopPopover
                  open={guestsRoomsOpen}
                  launcherRef={guestsRoomsMobileLauncherRef}
                  preferredWidth={360}
                  desiredHeight={420}
                  align="end"
                  onClose={() => setGuestsRoomsOpen(false)}
                  className={cn(
                    "rounded-2xl border-slate-200 p-0 shadow-[0_24px_64px_-18px_rgba(15,23,42,0.28)]",
                    isResultsFlat && "font-sans text-[#192024]",
                  )}
                >
                  <div className="px-4 py-3.5 text-center">
                    <h2 className="text-base font-bold tracking-[-0.01em] text-slate-950">
                      {t("hotelGuestsRooms.mobileTitle")}
                    </h2>
                  </div>
                  <div className="px-4 py-3">
                    <section aria-labelledby={`${idPrefix}-desktop-guests-heading`}>
                      <h3 id={`${idPrefix}-desktop-guests-heading`} className="mb-2 text-[12px] font-semibold uppercase tracking-[0.12em] text-slate-600">
                        {t("guests")}
                      </h3>
                      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                        {[
                          {
                            key: "adults",
                            label: t("adults"),
                            description: t("hotelGuests.adultDescription"),
                            value: hotelAdultCount,
                            min: 1,
                            max: 12 - hotelChildCount,
                            onDecrement: () =>
                              setHotelAdultCount((prev) => Math.max(1, prev - 1)),
                            onIncrement: () =>
                              setHotelAdultCount((prev) =>
                                Math.min(12 - hotelChildCount, prev + 1),
                              ),
                          },
                          {
                            key: "children",
                            label: t("children"),
                            description: t("hotelGuests.childDescription"),
                            value: hotelChildCount,
                            min: 0,
                            max: 12 - hotelAdultCount,
                            onDecrement: () =>
                              setHotelChildCount((prev) => Math.max(0, prev - 1)),
                            onIncrement: () =>
                              setHotelChildCount((prev) =>
                                Math.min(12 - hotelAdultCount, prev + 1),
                              ),
                          },
                        ].map((row, index) => {
                          const canDecrement = row.value > row.min;
                          const canIncrement = row.value < row.max;

                          return (
                            <div
                              key={row.key}
                              className={cn(
                                "flex min-h-[68px] items-center justify-between gap-3 px-3.5 py-2.5",
                                index > 0 && "border-t border-slate-200",
                              )}
                            >
                              <span className="min-w-0">
                                <span className="block text-sm font-semibold text-slate-950">
                                  {row.label}
                                </span>
                                <span className="mt-0.5 block text-xs font-normal text-slate-500">
                                  {row.description}
                                </span>
                              </span>
                              <div className="flex shrink-0 items-center gap-2">
                                <button
                                  type="button"
                                  onClick={row.onDecrement}
                                  disabled={!canDecrement}
                                  aria-label={`${t("decrease")} ${row.label}`}
                                  className="focus-ring inline-flex h-[34px] w-[34px] items-center justify-center rounded-full border border-slate-300 bg-white text-slate-800 transition-colors hover:border-[#004BB8] hover:bg-blue-50 hover:text-[#004BB8] disabled:cursor-not-allowed disabled:border-slate-200 disabled:text-slate-300 disabled:hover:bg-white"
                                >
                                  <Minus className="h-4 w-4" />
                                </button>
                                <span className="min-w-7 text-center text-sm font-semibold tabular-nums text-slate-950">
                                  {row.value}
                                </span>
                                <button
                                  type="button"
                                  onClick={row.onIncrement}
                                  disabled={!canIncrement}
                                  aria-label={`${t("increase")} ${row.label}`}
                                  className="focus-ring inline-flex h-[34px] w-[34px] items-center justify-center rounded-full border border-slate-300 bg-white text-slate-800 transition-colors hover:border-[#004BB8] hover:bg-blue-50 hover:text-[#004BB8] disabled:cursor-not-allowed disabled:border-slate-200 disabled:text-slate-300 disabled:hover:bg-white"
                                >
                                  <Plus className="h-4 w-4" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </section>

                    <section aria-labelledby={`${idPrefix}-desktop-rooms-heading`} className="mt-3">
                      <h3 id={`${idPrefix}-desktop-rooms-heading`} className="mb-2 text-[12px] font-semibold uppercase tracking-[0.12em] text-slate-600">
                        {t("rooms")}
                      </h3>
                      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                        <div className="flex min-h-[68px] items-center justify-between gap-3 px-3.5 py-2.5">
                          <span className="min-w-0">
                            <span className="block text-sm font-semibold text-slate-950">
                              {t("rooms")}
                            </span>
                            <span className="mt-0.5 block text-xs font-normal text-slate-500">
                              {t("hotelGuests.roomDescription")}
                            </span>
                          </span>
                          <div className="flex shrink-0 items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setRooms((prev) =>
                                  String(Math.max(1, clampCount(prev, 1, 6) - 1)),
                                )
                              }
                              disabled={clampCount(rooms, 1, 6) <= 1}
                              aria-label={`${t("decrease")} ${t("rooms")}`}
                              className="focus-ring inline-flex h-[34px] w-[34px] items-center justify-center rounded-full border border-slate-300 bg-white text-slate-800 transition-colors hover:border-[#004BB8] hover:bg-blue-50 hover:text-[#004BB8] disabled:cursor-not-allowed disabled:border-slate-200 disabled:text-slate-300 disabled:hover:bg-white"
                            >
                              <Minus className="h-4 w-4" />
                            </button>
                            <span className="min-w-7 text-center text-sm font-semibold tabular-nums text-slate-950">
                              {clampCount(rooms, 1, 6)}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setRooms((prev) =>
                                  String(Math.min(6, clampCount(prev, 1, 6) + 1)),
                                )
                              }
                              disabled={clampCount(rooms, 1, 6) >= 6}
                              aria-label={`${t("increase")} ${t("rooms")}`}
                              className="focus-ring inline-flex h-[34px] w-[34px] items-center justify-center rounded-full border border-slate-300 bg-white text-slate-800 transition-colors hover:border-[#004BB8] hover:bg-blue-50 hover:text-[#004BB8] disabled:cursor-not-allowed disabled:border-slate-200 disabled:text-slate-300 disabled:hover:bg-white"
                            >
                              <Plus className="h-4 w-4" />
                            </button>
                          </div>
                        </div>

                        {!mobileSearchOpen ? (
                          <div className="flex min-h-[68px] items-center justify-between gap-4 border-t border-slate-200 px-3.5 py-2.5">
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-slate-950">
                                {t("petFriendly")}
                              </p>
                              <p className="mt-0.5 text-xs font-normal leading-5 text-slate-500">
                                {t("onlyShowPetFriendlyStays")}
                              </p>
                            </div>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={hotelPetFriendly}
                              aria-label={t("togglePetFriendlyStays")}
                              onClick={() => setHotelPetFriendly((prev) => !prev)}
                              className={`focus-ring relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors ${
                                hotelPetFriendly
                                  ? "border-[#004BB8] bg-[#004BB8]"
                                  : "border-slate-300 bg-slate-200"
                              }`}
                            >
                              <span
                                className={`inline-block h-6 w-6 transform rounded-full bg-white shadow-sm transition-transform ${
                                  hotelPetFriendly
                                    ? "translate-x-5"
                                    : "translate-x-0.5"
                                }`}
                              />
                            </button>
                          </div>
                        ) : null}
                      </div>
                    </section>
                  </div>
                </HotelDesktopPopover>
              ) : null}
            </div>
            </div>

            <div
              data-hotel-results-edit-action-cell={isResultsFlat ? "" : undefined}
              data-hotel-mobile-edit-search-action={
                mobileResultsSheet ? "" : undefined
              }
              className={cn(
                "sm:col-span-2 lg:col-span-1 lg:self-stretch",
                compact ? "sm:min-h-[54px]" : "lg:min-h-[54px]",
              )}
            >
              <button
                data-hotel-results-edit-action={isResultsFlat ? "" : undefined}
                type="submit"
                className={cn(
                  isStickyDialog
                    ? "h-full min-h-[58px] w-full rounded-none rounded-e-xl bg-[#004BB8] px-4 text-sm font-bold text-white shadow-none transition-colors hover:bg-[#021C2B] disabled:cursor-not-allowed disabled:opacity-75"
                    : compact
                      ? "w-full rounded-xl bg-[#004BB8] px-4 text-sm font-bold text-white shadow-[0_12px_24px_rgba(0,75,184,0.18)] transition hover:bg-[#021C2B] hover:shadow-[0_14px_28px_rgba(0,75,184,0.24)] disabled:cursor-not-allowed disabled:opacity-75 lg:h-full lg:self-stretch lg:rounded-e-xl lg:border lg:border-s-0 lg:border-[#004BB8]/20"
                      : "h-12 w-full whitespace-nowrap rounded-xl bg-[#004BB8] px-4 text-sm font-bold text-white shadow-md shadow-[#004BB8]/20 enabled:hover:bg-[#021C2B] enabled:active:bg-[#021C2B] disabled:bg-[#004BB8] disabled:opacity-100 disabled:shadow-md disabled:shadow-[#004BB8]/20 lg:h-full lg:self-stretch lg:min-h-[58px] lg:rounded-none lg:rounded-e-2xl lg:border lg:border-s-0 lg:border-[#004BB8]/20 lg:px-5 lg:text-[15px] lg:font-bold lg:shadow-[0_10px_22px_rgba(0,75,184,0.22)] lg:disabled:shadow-[0_10px_22px_rgba(0,75,184,0.22)]",
                  !isStickyDialog && compact
                    ? cn(
                        "h-[54px] shadow-lg sm:min-h-[54px] lg:min-w-[112px] lg:rounded-s-none",
                        isResultsFlat && "lg:min-w-0 lg:shadow-none",
                        mobileSearchOpen &&
                          cn(
                            "mt-3 h-12 rounded-[11px] text-[15px] sm:mt-0 sm:h-[54px] sm:rounded-xl lg:rounded-s-none",
                            mobileResultsSheet && "mt-[13px] h-12 rounded-[10px] text-[15px] font-semibold shadow-none active:bg-[#003f9c]",
                          ),
                      )
                    : !isStickyDialog
                      ? "h-12 lg:min-h-[54px] lg:rounded-none"
                      : undefined,
                )}
                disabled={isSubmitting}
                aria-busy={isSubmitting}
                aria-label={isResultsFlat ? (isSubmitting ? t("searchingHotels") : t("search")) : undefined}
              >
                {isResultsFlat ? (
                  <>
                    <span className="lg:hidden">{isSubmitting ? t("searchingHotels") : t("search")}</span>
                    {isSubmitting ? <LoaderCircle aria-hidden="true" className="mx-auto hidden h-5 w-5 animate-spin lg:block" /> : <Search aria-hidden="true" className="mx-auto hidden h-5 w-5 lg:block" />}
                  </>
                ) : isSubmitting ? t("searchingHotels") : compact ? t("search") : t("searchHotels")}
              </button>
            </div>
          </div>
        </div>

        {error ? (
          <MessageBanner tone="error" role={errorRole}>
            {error}
          </MessageBanner>
        ) : null}
      </form>

      <HotelDestinationMobilePicker
        appearance={mobileResultsSheet ? "app" : undefined}
        open={destinationMobilePickerOpen}
        value={destination}
        titleId={`${idPrefix}-mobile-destination-title`}
        inputId={`${idPrefix}-mobile-destination-input`}
        launcherRef={destinationMobileLauncherRef}
        selectedCountryHint={selectedCountryHint}
        detectedCountryHint={detectedCountryHint}
        onChange={(nextDestination) => {
          setDestination(nextDestination);
          setDestinationSuggestionsOpen(false);
          setError("");
        }}
        onSelect={(suggestion) => { setDestinationId(suggestion.id); setSelectedDestination(suggestion); }}
        onClose={() => setDestinationMobilePickerOpen(false)}
      />

      <MobileDatePickerDialog
        showBackAction
        headerVariant={mobileResultsSheet ? "close-right" : undefined}
        open={datesOpen}
        title={t("chooseTravelDates")}
        titleId={`${idPrefix}-mobile-dates-title`}
        dialogId={`${idPrefix}-mobile-dates`}
        launcherRef={datesMobileLauncherRef}
        startDate={checkIn}
        endDate={checkOut}
        rangeRequired
        firstMonth={hotelVisibleMonthDate}
        locale={calendarLocale}
        weekdays={weekdays}
        labels={{
          selectDates: t("carsResults.selectDates"),
          start: t("mobileDatePicker.start"),
          end: t("mobileDatePicker.end"),
          done: t("done"),
          selectDatePrefix: t("hotelResults.selectDateAriaPrefix"),
        }}
        isDateDisabled={isBeforeToday}
        onCommit={(nextCheckIn, nextCheckOut) => {
          setCheckIn(nextCheckIn);
          setCheckOut(nextCheckOut);
        }}
        onClose={() => setDatesOpen(false)}
      />

      <HotelMobilePickerShell
        showBackAction
        headerVariant={mobileResultsSheet ? "close-right" : undefined}
        appearance={mobileResultsSheet ? "app" : undefined}
        open={guestsRoomsOpen}
        title={t("hotelGuestsRooms.mobileTitle")}
        titleId={`${idPrefix}-mobile-guests-title`}
        className={mobileResultsSheet ? appPickerStyles.guestShell : undefined}
        launcherRef={guestsRoomsMobileLauncherRef}
        onClose={() => setGuestsRoomsOpen(false)}
        showCancelAction={false}
        showBackLabel={false}
        contentClassName={cn(
          "bg-[#fcfdfe] px-4",
          mobileResultsSheet ? "py-4" : "py-6",
        )}
        footer={(requestClose) => (
            <button type="button" onClick={() => {
              setHotelAdultCount(draftHotelAdults);
              setHotelChildCount(draftHotelChildren);
              setRooms(String(draftHotelRooms));
              setHotelPetFriendly(draftHotelPetFriendly);
              requestClose();
            }} className={mobileResultsSheet ? cn(appPickerStyles.primary, appPickerStyles.guestDone) : "focus-ring h-[52px] w-full rounded-[9px] bg-[#075ee8] text-[17px] font-bold text-white"}>
              {t("done")}
            </button>
        )}
      >
        <div className={mobileResultsSheet ? appPickerStyles.guests : undefined}><MobileHotelGuestsRoomsPicker adults={draftHotelAdults} childCount={draftHotelChildren} rooms={draftHotelRooms} petFriendly={draftHotelPetFriendly} density={mobileLandingPresentation || mobileResultsSheet ? "compact" : undefined}
          onAdultsChange={setDraftHotelAdults} onChildrenChange={setDraftHotelChildren} onRoomsChange={setDraftHotelRooms} onPetFriendlyChange={setDraftHotelPetFriendly}
          strings={{ guests: t("guests"), adults: t("adults"), adultDescription: t("hotelGuests.adultDescription") || "Ages 18+", children: t("children"), childDescription: t("hotelGuests.childDescription") || "Ages 0–17", rooms: t("rooms"), roomDescription: t("hotelGuests.roomDescription") || "Separate rooms", petFriendly: t("petFriendly"), petDescription: t("onlyShowPetFriendlyStays"), decrease: (label) => `Decrease ${label}`, increase: (label) => `Increase ${label}` }} /></div>
      </HotelMobilePickerShell>
    </section>
  );
}
