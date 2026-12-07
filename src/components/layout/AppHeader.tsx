"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";

import { signOut, useSession } from "next-auth/react";
import { revokeCurrentAccountSession } from "@/lib/currentSessionRevocation";
import Link from "next/link";
import { createPortal } from "react-dom";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import {
  ArrowLeft,
  Bed,
  Car,
  Check,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Compass,
  Info,
  LayoutDashboard,
  LogOut,
  Mail,
  MapPin,
  Menu,
  Plane,
  Scale,
  Search,
  ShieldCheck,
  Tag,
  UserCircle,
  X,
} from "lucide-react";

import { MobileSigninDialog } from "@/components/auth/MobileSigninDialog";
import { PackagesIcon } from "@/components/icons/PackagesIcon";
import { useLocale } from "@/components/layout/LocaleProvider";
import { CountryCurrencySelector } from "@/components/region/CountryCurrencySelector";
import { cn } from "@/lib/utils";

const RawImage = "img";

function SavedHeartIcon({
  className,
  size,
}: {
  className?: string;
  size?: number;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 20.2C6.3 16.2 3 13.1 3 9.1C3 6.3 5.2 4 8.1 4C9.8 4 11.4 4.8 12.4 6.1C13.4 4.8 15 4 16.7 4C19.6 4 21.8 6.3 21.8 9.1C21.8 13.1 18.5 16.2 12.8 20.2L12.4 20.5L12 20.2Z" />
      <path d="M15.7 7.4C16.8 7.4 17.7 8.3 17.7 9.4" className="opacity-70" />
    </svg>
  );
}

type AppHeaderProps = {
  mobileResultsSearch?: ReactNode;
  mobileResultsFilters?: ReactNode;
  mobileResultsLeadingAction?: ReactNode;
  mobileResultsTrailingActions?: boolean;
  mobileResultsSticky?: boolean;
  hideMobileResultsNavbarDivider?: boolean;
  carsResultsMobileInlineSearch?: boolean;
  hideMobileSecondaryNavLinks?: boolean;
  mobileHeroOverlay?: boolean;
  mobileHeroOverlayLowered?: boolean;
  hideMobileCategoryTabs?: boolean;
  hideTravelNav?: boolean;
  hideDesktopTravelNav?: boolean;
  simpleHeader?: boolean;
  flushDesktopBottom?: boolean;
  hotelDesktopBoundary?: boolean;
  hotelResultsDesktopSticky?: boolean;
  flightResultsDesktopSticky?: boolean;
  carsResultsDesktopSticky?: boolean;
  flushMobileBottom?: boolean;
  mobileSurface?: "white" | "muted";
  stableMobileSafeAreaTop?: boolean;
};

const signedInAccountMenuItems = [
  { href: "/dashboard/trips", labelKey: "accountMenu.myTrips.label", icon: LayoutDashboard },
  { href: "/saved?from=account", labelKey: "accountMenu.savedRecent.label", icon: SavedHeartIcon },
  { href: "/dashboard/alerts?from=account", labelKey: "accountMenu.priceAlerts.label", icon: Tag },
];

// Restore My Account in the desktop dropdown without changing the existing
// mobile account drawer entries or their order.
const desktopSignedInAccountMenuItems = [
  { href: "/dashboard/account", labelKey: "accountMenu.myAccount.label", icon: UserCircle },
  ...signedInAccountMenuItems,
];

const mobileSignedInAccountMenuItems = [
  {
    href: "/dashboard/account",
    labelKey: "accountMenu.myAccount.label",
    icon: LayoutDashboard,
  },
  ...signedInAccountMenuItems.slice(1),
];

const mobileInfoLegalMenuItems = [
  {
    href: "/about",
    labelKey: "footerAboutKurioticket",
    icon: Info,
  },
  {
    href: "/contact",
    labelKey: "footerContactUs",
    icon: Mail,
  },
  {
    href: "/faq",
    labelKey: "faqHeading",
    icon: CircleHelp,
  },
  {
    href: "/terms",
    labelKey: "footerTermsOfService",
    icon: Scale,
  },
  {
    href: "/privacy",
    labelKey: "footerPrivacyPolicy",
    icon: ShieldCheck,
  },
];

export function AppHeader({
  mobileResultsSearch,
  mobileResultsFilters,
  mobileResultsLeadingAction,
  mobileResultsTrailingActions = false,
  mobileResultsSticky = true,
  hideMobileResultsNavbarDivider = false,
  carsResultsMobileInlineSearch = false,
  hideMobileSecondaryNavLinks = false,
  hideMobileCategoryTabs = false,
  hideTravelNav = false,
  hideDesktopTravelNav = false,
  simpleHeader = false,
  flushDesktopBottom = false,
  hotelDesktopBoundary = false,
  hotelResultsDesktopSticky = false,
  flightResultsDesktopSticky = false,
  carsResultsDesktopSticky = false,
  flushMobileBottom = false,
  mobileSurface = "white",
  stableMobileSafeAreaTop = false,
}: AppHeaderProps = {}) {
  const { data: session } = useSession();

  const user = session?.user;
  const isSignedIn = user?.status === "ACTIVE" && (!user.twoFactorEnabled || user.twoFactorVerified);
  const resultsDesktopSticky =
    hotelResultsDesktopSticky || flightResultsDesktopSticky || carsResultsDesktopSticky;
  const fullscreenHotelMobileMenu = Boolean(hotelResultsDesktopSticky && mobileResultsSearch);

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileSigninOpen, setMobileSigninOpen] = useState(false);
  const closeMobileSignin = useCallback(() => setMobileSigninOpen(false), []);
  const [mobileAccountOpen, setMobileAccountOpen] = useState(false);
  const [languageOpen, setLanguageOpen] = useState(false);
  const [languageQuery, setLanguageQuery] = useState("");
  const [languageStatusMessage, setLanguageStatusMessage] = useState("");
  const [accountOpen, setAccountOpen] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);

  const { locale, setLocale, t, locales } = useLocale();

  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();

  const languageRef = useRef<HTMLDivElement | null>(null);
  const languageTriggerRef = useRef<HTMLButtonElement | null>(null);
  const languageMenuRef = useRef<HTMLElement | null>(null);
  const languageSearchInputRef = useRef<HTMLInputElement | null>(null);
  const languageReloadTimerRef = useRef<number | null>(null);
  const accountRef = useRef<HTMLDivElement | null>(null);
  const languageDialogId = useId();
  const languageTitleId = useId();
  const languageSearchId = useId();

  const closeLanguageDialog = useCallback(() => {
    setLanguageOpen(false);
    setLanguageQuery("");
    setLanguageStatusMessage("");
    window.setTimeout(() => {
      languageTriggerRef.current?.focus();
    }, 0);
  }, []);

  useEffect(() => {
    const onClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;

      if (accountRef.current && !accountRef.current.contains(target)) {
        setAccountOpen(false);
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMobileMenuOpen(false);
        setMobileAccountOpen(false);
        setAccountOpen(false);
      }
    };

    document.addEventListener("mousedown", onClickOutside);
    document.addEventListener("keydown", onKeyDown);

    return () => {
      document.removeEventListener("mousedown", onClickOutside);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  useEffect(() => {
    if (!languageOpen) {
      return;
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    window.setTimeout(() => {
      languageSearchInputRef.current?.focus();
    }, 0);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeLanguageDialog();
        return;
      }

      if (event.key !== "Tab" || !languageMenuRef.current) {
        return;
      }

      const focusableElements = Array.from(
        languageMenuRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.getClientRects().length > 0);

      const firstElement = focusableElements[0];
      const lastElement = focusableElements[focusableElements.length - 1];

      if (!firstElement || !lastElement) {
        return;
      }

      if (event.shiftKey && document.activeElement === firstElement) {
        event.preventDefault();
        lastElement.focus();
      }

      if (!event.shiftKey && document.activeElement === lastElement) {
        event.preventDefault();
        firstElement.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [closeLanguageDialog, languageOpen]);

  useEffect(() => {
    return () => {
      if (languageReloadTimerRef.current) {
        window.clearTimeout(languageReloadTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const closeMenuOnRouteChange = window.setTimeout(() => {
      setMobileMenuOpen(false);
      setMobileAccountOpen(false);
    }, 0);

    return () => {
      window.clearTimeout(closeMenuOnRouteChange);
    };
  }, [pathname]);

  useEffect(() => {
    if (!mobileMenuOpen && !mobileAccountOpen) {
      return;
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setMobileMenuOpen(false);
        setMobileAccountOpen(false);
      }
    };

    document.addEventListener("keydown", onKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [mobileAccountOpen, mobileMenuOpen]);

  const selectedLanguage = useMemo(
    () => locales.find((option) => option.code === locale) ?? locales[0],
    [locale, locales],
  );

  const selectedLanguageDisplayName = selectedLanguage.nativeLabel;
  const selectedLanguageDrawerName = selectedLanguageDisplayName
    .replace(/\s*\([^)]*\)\s*$/, "")
    .trim();

  const selectedLanguageDrawerFlag = selectedLanguage?.countryCode
    ? selectedLanguage.countryCode
        .toUpperCase()
        .replace(/./g, (character) =>
          String.fromCodePoint(127397 + character.charCodeAt(0)),
        )
    : "🌐";

  const accountDisplayName = useMemo(() => {
    const rawName = session?.user?.name?.trim();

    if (rawName) {
      return rawName.split(/\s+/)[0] || t.account;
    }

    return session?.user?.email?.split("@")[0] || t.account;
  }, [session?.user?.email, session?.user?.name, t.account]);

  const accountInitials = useMemo(() => {
    const source =
      session?.user?.name?.trim() || session?.user?.email?.trim() || t.account;

    return (
      source
        .split(/[\s@._-]+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((part) => part.charAt(0).toUpperCase())
        .join("") || "A"
    );
  }, [session?.user?.email, session?.user?.name, t.account]);

  const getLanguageDescriptionLabel = useCallback(
    (option: (typeof locales)[number]) =>
      option.localizedLabels?.[locale] ?? option.label,
    [locale],
  );

  const filteredLanguages = useMemo(() => {
    const query = languageQuery.trim().toLowerCase();

    if (!query) {
      return locales;
    }

    return locales.filter((option) => {
      const descriptionLabel = getLanguageDescriptionLabel(option);

      return (
        option.label.toLowerCase().includes(query) ||
        option.nativeLabel.toLowerCase().includes(query) ||
        descriptionLabel.toLowerCase().includes(query) ||
        option.locale.toLowerCase().includes(query) ||
        option.code.toLowerCase().includes(query)
      );
    });
  }, [getLanguageDescriptionLabel, languageQuery, locales]);

  const translatedSignedInAccountMenuItems = useMemo(
    () =>
      desktopSignedInAccountMenuItems.map((item) => ({
        ...item,
        label: t[item.labelKey],
      })),
    [t],
  );

  const translatedMobileSignedInAccountMenuItems = useMemo(
    () =>
      mobileSignedInAccountMenuItems.map((item) => ({
        ...item,
        label: t[item.labelKey],
      })),
    [t],
  );

  const navItems = useMemo(
    () => [
      {
        href: "/flights",
        label: t.flights,
        icon: Plane,
      },
      {
        href: "/hotels",
        label: t.hotels,
        icon: Bed,
      },
      {
        href: "/cars",
        label: t.cars,
        icon: Car,
      },
      {
        href: "/packages",
        label: t.deals,
        icon: PackagesIcon,
      },
      {
        href: "/destinations",
        label: t.destinations,
        icon: MapPin,
      },
      {
        href: "/explore",
        label: t.explore,
        icon: Compass,
      },
      {
        href: "/saved",
        label: t.saved,
        icon: SavedHeartIcon,
      },
      ...(isSignedIn
        ? [
            {
              href: "/dashboard",
              label: t.dashboard,
              icon: LayoutDashboard,
            },
          ]
        : []),
    ],
    [isSignedIn, t],
  );

  const isNavItemActive = (href: string) => {
    if (href.startsWith("/flights")) {
      return pathname.startsWith("/flights");
    }

    if (href.startsWith("/hotels")) {
      return pathname.startsWith("/hotels");
    }

    if (href.startsWith("/cars")) {
      return pathname.startsWith("/cars");
    }

    if (href === "/packages") {
      return pathname.startsWith("/packages");
    }

    if (href === "/destinations") {
      return pathname.startsWith("/destinations");
    }

    if (href === "/explore") {
      return pathname.startsWith("/explore");
    }

    return pathname === href;
  };

  const shouldHideDesktopTravelNavLinks = useMemo(() => {
    if (pathname.startsWith("/dashboard")) {
      return true;
    }

    const isAccountSource = searchParams?.get("from") === "account";

    return (pathname === "/saved" || pathname === "/faq") && isAccountSource;
  }, [pathname, searchParams]);

  const desktopPrimaryNavItems = useMemo(() => {
    if (
      simpleHeader ||
      hideTravelNav ||
      hideDesktopTravelNav ||
      shouldHideDesktopTravelNavLinks
    ) {
      return [];
    }

    const desktopPrimaryHrefs = new Set([
      "/flights",
      "/hotels",
      "/cars",
      "/packages",
    ]);

    return navItems.filter((item) => desktopPrimaryHrefs.has(item.href));
  }, [
    hideDesktopTravelNav,
    hideTravelNav,
    navItems,
    shouldHideDesktopTravelNavLinks,
    simpleHeader,
  ]);

  const mobilePrimaryNavItems = useMemo(() => {
    const mobilePrimaryHrefs = new Set([
      "/flights",
      "/hotels",
      "/cars",
      "/packages",
    ]);

    return navItems.filter(
      (item) => Boolean(item.icon) && mobilePrimaryHrefs.has(item.href),
    );
  }, [navItems]);

  const visibleMobilePrimaryNavItems = useMemo(() => {
    if (
      simpleHeader ||
      hideTravelNav ||
      hideMobileCategoryTabs ||
      shouldHideDesktopTravelNavLinks
    ) {
      return [];
    }

    return mobilePrimaryNavItems;
  }, [
    hideMobileCategoryTabs,
    hideTravelNav,
    mobilePrimaryNavItems,
    shouldHideDesktopTravelNavLinks,
    simpleHeader,
  ]);

  const mobileTravelDrawerHrefs = useMemo(
    () => new Set(["/flights", "/hotels", "/cars", "/packages"]),
    [],
  );

  const mobileExploreDrawerHrefs = useMemo(
    () =>
      new Set([
        "/destinations",
        "/explore",
        "/saved",
        ...(isSignedIn ? ["/dashboard"] : []),
      ]),
    [isSignedIn],
  );

  const mobileTravelMenuNavItems = useMemo(() => {
    return navItems.filter((item) => mobileTravelDrawerHrefs.has(item.href));
  }, [mobileTravelDrawerHrefs, navItems]);

  const mobileExploreMenuNavItems = useMemo(() => {
    return navItems.filter((item) => mobileExploreDrawerHrefs.has(item.href));
  }, [mobileExploreDrawerHrefs, navItems]);

  const renderFlag = (
    countryCode: string | undefined,
    fallbackText: string | undefined,
  ) => (
    <span className="inline-flex h-5 w-5 items-center justify-center overflow-hidden rounded-full border border-slate-200 bg-slate-100">
      {countryCode ? (
        <RawImage
          src={`https://flagcdn.com/${countryCode.toLowerCase()}.svg`}
          alt={fallbackText ?? "Flag"}
          className="h-full w-full object-cover"
          onError={(event) => {
            event.currentTarget.style.display = "none";

            const fallback = event.currentTarget
              .nextElementSibling as HTMLElement | null;

            if (fallback) {
              fallback.style.display = "inline-flex";
            }
          }}
        />
      ) : null}

      <span className="hidden items-center justify-center text-[9px] font-bold text-slate-700">
        {fallbackText ?? "US"}
      </span>
    </span>
  );

  const renderDesktopHeaderFlag = (
    countryCode: string | undefined,
    fallbackText: string | undefined,
  ) => (
    <span className="inline-flex h-[18px] w-6 items-center justify-center overflow-hidden rounded-[3px] border border-slate-200 bg-white shadow-[0_1px_1px_rgba(2,28,43,0.12)]">
      {countryCode ? (
        <RawImage
          src={`https://flagcdn.com/${countryCode.toLowerCase()}.svg`}
          alt={fallbackText ?? "Flag"}
          className="h-full w-full object-cover"
          onError={(event) => {
            event.currentTarget.style.display = "none";

            const fallback = event.currentTarget
              .nextElementSibling as HTMLElement | null;

            if (fallback) {
              fallback.style.display = "inline-flex";
            }
          }}
        />
      ) : null}

      <span className="hidden h-full w-full items-center justify-center bg-white text-[8px] font-bold leading-none text-[#004BB8]">
        {fallbackText ?? "US"}
      </span>
    </span>
  );

  const handleRouteLinkClick = (
    event: ReactMouseEvent<HTMLAnchorElement>,
    href: string,
    afterStart?: () => void,
  ) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.altKey ||
      event.ctrlKey ||
      event.shiftKey
    ) {
      return;
    }

    const currentUrl = new URL(window.location.href);
    const nextUrl = new URL(href, currentUrl.origin);

    if (nextUrl.origin !== currentUrl.origin) {
      return;
    }

    if (
      nextUrl.pathname === currentUrl.pathname &&
      nextUrl.search === currentUrl.search &&
      nextUrl.hash === currentUrl.hash
    ) {
      afterStart?.();
      return;
    }

    afterStart?.();
  };

  const handleLanguageSelect = (option: (typeof locales)[number]) => {
    if (option.status !== "available") {
      setLanguageStatusMessage(
        t.languageUnavailableMessage.replace(
          "{{language}}",
          option.nativeLabel,
        ),
      );
      return;
    }

    const isAlreadyActive = option.code === locale;

    if (isAlreadyActive) {
      closeLanguageDialog();
      return;
    }

    const didChangeLanguage = setLocale(option.code);

    if (didChangeLanguage) {
      closeLanguageDialog();

      languageReloadTimerRef.current = window.setTimeout(() => {
        router.refresh();
        window.location.reload();
      }, 220);
    }
  };

  const handleMobileCountryCurrencyBeforeOpen = () => {
    setLanguageOpen(false);
    setAccountOpen(false);
    setMobileAccountOpen(false);
  };

  const handleSignOut = async () => {
    if (isSigningOut) {
      return;
    }

    setIsSigningOut(true);
    setAccountOpen(false);
    setMobileAccountOpen(false);
    setMobileMenuOpen(false);

    try {
      await revokeCurrentAccountSession();
      await signOut({ redirect: false, callbackUrl: "/" });
      // A full document load clears cached authenticated UI after logout.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign("/");
    } catch {
      setIsSigningOut(false);
    }
  };

  return (
    <>
      {mobileSigninOpen ? <MobileSigninDialog callbackUrl={`${pathname}${searchParams.toString() ? `?${searchParams.toString()}` : ""}`} onClose={closeMobileSignin} /> : null}
      <header
        data-app-header
        data-hotel-results-desktop-header={hotelResultsDesktopSticky ? "" : undefined}
        data-flight-results-desktop-header={flightResultsDesktopSticky ? "" : undefined}
        data-cars-results-desktop-header={carsResultsDesktopSticky ? "" : undefined}
        className={cn(
          "relative z-50 border-b border-[#D8E1EC] bg-white text-[#021C2B] shadow-[0_8px_24px_rgba(2,28,43,0.05)]",
          stableMobileSafeAreaTop
            ? "pt-[var(--cars-results-safe-area-top)] sm:pt-[env(safe-area-inset-top)]"
            : "pt-[env(safe-area-inset-top)]",
          mobileSurface === "muted" && "max-sm:bg-[#F2F4F8]",
          ((mobileResultsSearch && mobileResultsSticky) || carsResultsMobileInlineSearch) &&
            "max-sm:sticky max-sm:top-0 max-sm:z-[950]",
          flushMobileBottom &&
            "border-b-0 shadow-none sm:border-b sm:shadow-[0_8px_24px_rgba(2,28,43,0.05)]",
          flushDesktopBottom && "sm:border-b-0 sm:shadow-none",
          hotelDesktopBoundary && "lg:shadow-[0_2px_12px_rgba(12,14,28,0.08)]",
        )}
      >
        {mobileResultsSearch ? <>
        <div data-mobile-results-navbar className={cn(
          "flex h-[72px] items-center bg-white sm:hidden",
          !mobileResultsFilters && !hotelResultsDesktopSticky && "border-b border-slate-200",
          hideMobileResultsNavbarDivider && "border-b-0 shadow-none",
          mobileResultsTrailingActions ? "gap-1 px-1" : "gap-2 px-2",
        )}>
          {mobileResultsLeadingAction ?? (
            mobileResultsTrailingActions ? (
              hotelResultsDesktopSticky ? (
                <Link
                  href="/"
                  aria-label="Kurioticket home"
                  onClick={(event) => handleRouteLinkClick(event, "/")}
                  className="focus-ring flex h-11 w-10 shrink-0 items-center justify-center rounded-lg text-[#142033] hover:bg-[#EEF6FC]"
                  data-hotel-results-mobile-back
                >
                  <ArrowLeft size={24} strokeWidth={2.2} aria-hidden="true" />
                </Link>
              ) : flightResultsDesktopSticky ? (
                <Link
                  href="/"
                  aria-label="Kurioticket home"
                  onClick={(event) => handleRouteLinkClick(event, "/")}
                  className="focus-ring flex h-11 w-10 shrink-0 items-center justify-center rounded-lg text-[#142033] hover:bg-[#EEF6FC]"
                  data-flight-results-mobile-home
                >
                  <ArrowLeft size={24} strokeWidth={2.2} aria-hidden="true" />
                </Link>
              ) : (
                <Link href="/" aria-label="Kurioticket home" onClick={(event) => handleRouteLinkClick(event, "/")} className="focus-ring flex h-11 w-10 shrink-0 items-center justify-center rounded-lg">
                  <RawImage src="/brand/kurioticket-icon-blue.svg" alt="" className="h-7 w-7" />
                </Link>
              )
            ) : (
              <button type="button" aria-label={mobileMenuOpen ? t.closeMobileMenu : t.openMobileMenu} aria-expanded={mobileMenuOpen} aria-controls="mobile-menu-drawer" aria-haspopup="dialog" onClick={() => { setMobileAccountOpen(false); setMobileMenuOpen((value) => !value); }} className="focus-ring flex h-11 w-12 shrink-0 items-center justify-center gap-1 rounded-lg">
                <RawImage src="/brand/kurioticket-icon-blue.svg" alt="Kurioticket" className="h-7 w-7" /><ChevronDown className={cn("h-3 w-3 text-slate-700", mobileMenuOpen && "rotate-180")} aria-hidden="true" />
              </button>
            )
          )}
          <div className="min-w-0 flex-1" onClickCapture={() => setMobileMenuOpen(false)}>{mobileResultsSearch}</div>
          {mobileResultsTrailingActions ? (
            <div className="flex shrink-0 items-center gap-0">
              {isSignedIn ? (
                <button type="button" aria-label={t.openAccountMenu} aria-expanded={mobileAccountOpen} aria-controls="mobile-account-drawer" aria-haspopup="dialog" onClick={() => { setMobileMenuOpen(false); setMobileAccountOpen((value) => !value); }} className="focus-ring flex h-11 w-11 items-center justify-center rounded-xl text-[#021C2B] hover:bg-[#EEF6FC]">
                  <span className="inline-flex h-7 w-7 items-center justify-center overflow-hidden rounded-full text-[11px] font-black text-[#004BB8]">
                    {session?.user?.image ? <RawImage src={session.user.image} alt="" className="h-full w-full object-cover" /> : accountInitials}
                  </span>
                </button>
              ) : (
                <Link href="/auth/signin" aria-label={t.signIn} onClick={(event) => handleRouteLinkClick(event, "/auth/signin")} className="focus-ring flex h-11 w-11 items-center justify-center rounded-xl text-[#021C2B] hover:bg-[#EEF6FC]">
                  <UserCircle size={22} aria-hidden="true" />
                </Link>
              )}
              <button type="button" aria-label={mobileMenuOpen ? t.closeMobileMenu : t.openMobileMenu} aria-expanded={mobileMenuOpen} aria-controls="mobile-menu-drawer" aria-haspopup="dialog" onClick={() => { setMobileAccountOpen(false); setMobileMenuOpen((value) => !value); }} className="focus-ring flex h-11 w-11 items-center justify-center rounded-xl text-[#021C2B] hover:bg-[#EEF6FC]">
                {mobileMenuOpen ? <X size={23} aria-hidden="true" /> : <Menu size={23} aria-hidden="true" />}
              </button>
            </div>
          ) : null}
        </div>
        {mobileResultsFilters && !mobileMenuOpen && !mobileAccountOpen ? (
          <div data-mobile-results-filter-navbar className={cn("bg-white sm:hidden", hideMobileResultsNavbarDivider && "border-b-0 shadow-none")}>
            {mobileResultsFilters}
          </div>
        ) : null}
        </> : null}
        <div className={cn("page-shell flex flex-col gap-0.5 pb-1 pt-[5px] md:gap-0 md:pb-2.5 md:pt-3", mobileResultsSearch && "max-sm:hidden", resultsDesktopSticky && "lg:py-[14px]")}>
          <div className={cn("flex min-h-[52px] items-center justify-between gap-3 md:min-h-[48px] md:gap-8", resultsDesktopSticky && "lg:gap-4", carsResultsMobileInlineSearch && "max-sm:gap-2")}>
            {carsResultsMobileInlineSearch ? (
              <>
                <button
                  type="button"
                  aria-label="Back"
                  data-cars-results-mobile-back
                  onClick={() => {
                    if (window.history.length > 1) {
                      router.back();
                    } else {
                      router.push("/cars");
                    }
                  }}
                  className="focus-ring flex h-11 w-10 shrink-0 items-center justify-center rounded-lg text-[#142033] hover:bg-[#EEF6FC] sm:hidden"
                >
                  <ArrowLeft size={24} strokeWidth={2.2} aria-hidden="true" />
                </button>
                <Link
                  href="/"
                  aria-label="Kurioticket home"
                  onClick={(event) => handleRouteLinkClick(event, "/")}
                  className="hidden shrink-0 sm:block"
                >
                  <RawImage
                    src="/brand/kurioticket-logo-primary-light-bg.svg"
                    alt="Kurioticket"
                    className="h-8 w-auto md:h-9 lg:h-9"
                  />
                </Link>
              </>
            ) : (
              <Link
                href="/"
                aria-label="Kurioticket home"
                onClick={(event) => handleRouteLinkClick(event, "/")}
                className="shrink-0"
              >
                <RawImage
                  src="/brand/kurioticket-logo-primary-light-bg.svg"
                  alt="Kurioticket"
                  className="h-8 w-auto md:h-9 lg:h-9"
                />
              </Link>
            )}

            {carsResultsMobileInlineSearch ? (
              <div
                data-cars-results-mobile-nav-search
                className="flex h-12 w-full min-w-0 flex-1 rounded-xl border border-[#D8E1EC] bg-[#F5F7FB] empty:hidden sm:hidden"
              />
            ) : null}
            {hotelResultsDesktopSticky ? <div data-hotel-results-nav-search className="hidden min-w-0 flex-1 lg:mx-auto lg:block lg:max-w-[560px]" /> : null}
            {flightResultsDesktopSticky ? <div data-flight-results-nav-search className="hidden min-w-0 flex-1 lg:mx-auto lg:block lg:max-w-[820px]" /> : null}
            {carsResultsDesktopSticky ? <div data-cars-results-nav-search className="hidden min-w-0 flex-1 lg:mx-auto lg:block lg:max-w-[720px] xl:max-w-[820px]" /> : null}

            <div className={cn("hidden min-w-0 flex-1 items-center justify-end gap-3.5 md:flex lg:gap-4", resultsDesktopSticky && "lg:flex-none", hotelResultsDesktopSticky && "lg:gap-[10px]")}>
              <div className="[&>button]:!h-10 [&>button]:!gap-1 [&>button]:!rounded-md [&>button]:!border-transparent [&>button]:!bg-transparent [&>button]:!px-2.5 [&>button]:!text-[15px] [&>button]:!font-semibold [&>button]:!text-[#021C2B]/85 [&>button]:!shadow-none [&>button]:!backdrop-blur-0 [&>button]:hover:!bg-[#F2F7FA] [&>button]:hover:!text-[#004BB8] [&>button>svg]:!text-[#334155] [&>button>svg]:!opacity-80">
                <CountryCurrencySelector variant="header" grouped />
              </div>

              <div className="relative" ref={languageRef}>
                <button
                  ref={languageTriggerRef}
                  type="button"
                  onClick={() => setLanguageOpen((value) => !value)}
                  aria-haspopup="dialog"
                  aria-expanded={languageOpen}
                  aria-controls={languageOpen ? languageDialogId : undefined}
                  aria-label={t.openLanguagePreferences.replace(
                    "{{language}}",
                    selectedLanguageDisplayName,
                  )}
                  title={t.openLanguagePreferences.replace(
                    "{{language}}",
                    selectedLanguageDisplayName,
                  )}
                  className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-md border border-transparent bg-transparent text-[#021C2B]/85 transition-colors hover:border-[#004BB8]/20 hover:bg-[#004BB8]/5 hover:text-[#021C2B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#004BB8]/25 focus-visible:ring-offset-2"
                >
                  {renderDesktopHeaderFlag(
                    selectedLanguage?.countryCode,
                    selectedLanguage?.fallbackText,
                  )}
                </button>
              </div>

              <div className={cn("flex shrink-0 items-center justify-end gap-2", hotelResultsDesktopSticky && "lg:gap-[10px]")}>
                {isSignedIn ? (
                  <div className="relative" ref={accountRef}>
                    <button
                      type="button"
                      aria-haspopup="menu"
                      aria-expanded={accountOpen}
                      aria-label={t.openAccountMenu}
                      title={t.openAccountMenu}
                      onClick={() => setAccountOpen((value) => !value)}
                      className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-md border border-transparent bg-transparent text-[#021C2B] transition-colors hover:border-[#004BB8]/20 hover:bg-[#004BB8]/5 hover:text-[#021C2B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#004BB8]/25 focus-visible:ring-offset-2"
                    >
                      <span className="inline-flex h-7 w-7 items-center justify-center overflow-hidden rounded-full bg-[#F2F7FA] text-[11px] font-black text-[#004BB8] shadow-sm">
                        {session?.user?.image ? (
                          <RawImage
                            src={session.user.image}
                            alt=""
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          accountInitials
                        )}
                      </span>
                    </button>

                    {accountOpen ? (
                      <div
                        role="menu"
                        aria-label={t.openAccountMenu}
                        className="absolute end-0 top-[calc(100%+0.5rem)] z-50 w-80 overflow-hidden rounded-2xl border border-slate-200 bg-white text-slate-900 shadow-2xl ring-1 ring-slate-950/5"
                      >
                        <div className="border-b border-slate-100 bg-slate-50/80 px-4 py-3">
                          <p className="truncate text-sm font-semibold text-slate-900">
                            {session?.user?.name || accountDisplayName}
                          </p>
                          {session?.user?.email ? (
                            <p className="truncate text-xs font-normal text-slate-500">
                              {session.user.email}
                            </p>
                          ) : null}
                        </div>

                        <div className="grid gap-1 p-2">
                          {translatedSignedInAccountMenuItems.map((item) => {
                            const Icon = item.icon;

                            return (
                              <Link
                                key={item.href}
                                href={item.href}
                                role="menuitem"
                                onClick={(event) =>
                                  handleRouteLinkClick(event, item.href, () =>
                                    setAccountOpen(false),
                                  )
                                }
                                className="group flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-start transition-colors hover:bg-[#F2F7FA] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#004BB8]/25"
                              >
                                <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-[#F2F7FA] text-[#004BB8] group-hover:bg-white">
                                  <Icon size={17} aria-hidden="true" />
                                </span>

                                <span className="min-w-0 flex-1">
                                  <span className="block break-words text-sm font-semibold text-slate-800">
                                    {item.label}
                                  </span>
                                </span>
                              </Link>
                            );
                          })}
                        </div>

                        <div className="border-t border-slate-100 p-2">
                          <button
                            type="button"
                            role="menuitem"
                            onClick={handleSignOut}
                            disabled={isSigningOut}
                            aria-busy={isSigningOut}
                            className="flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-start text-sm font-medium text-slate-600 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#004BB8]/25 disabled:cursor-not-allowed disabled:opacity-70 disabled:hover:bg-transparent"
                          >
                            <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-slate-100 text-slate-600">
                              <LogOut size={17} aria-hidden="true" />
                            </span>
                            {isSigningOut ? t.signingOut : t.logout}
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <>
                    <Link
                      href="/auth/signin"
                      onClick={(event) =>
                        handleRouteLinkClick(event, "/auth/signin")
                      }
                      className="inline-flex h-10 cursor-pointer items-center rounded-md px-3 text-[15px] font-semibold leading-none text-[#021C2B]/85 transition-colors hover:border-[#004BB8]/20 hover:bg-[#004BB8]/5 hover:text-[#021C2B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#004BB8]/25 focus-visible:ring-offset-2"
                    >
                      {t.login}
                    </Link>

                    <Link
                      href="/auth/signup"
                      onClick={(event) =>
                        handleRouteLinkClick(event, "/auth/signup")
                      }
                      className="inline-flex h-10 cursor-pointer items-center rounded-md bg-[#004BB8] px-3 text-[15px] font-semibold leading-none text-white shadow-[0_1px_2px_rgba(0,75,184,0.16)] transition-colors hover:bg-[#021C2B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#004BB8]/25 focus-visible:ring-offset-2"
                    >
                      {t.signUp}
                    </Link>
                  </>
                )}
              </div>
            </div>

            <div className={cn("flex items-center gap-0 md:hidden", carsResultsMobileInlineSearch && "shrink-0")}>
              {isSignedIn ? (
                <button
                  type="button"
                  aria-label={t.openAccountMenu}
                  aria-expanded={mobileAccountOpen}
                  aria-controls="mobile-account-drawer"
                  aria-haspopup="dialog"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setMobileAccountOpen((value) => !value);
                  }}
                  className="inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl border border-transparent bg-transparent text-xs font-black text-[#021C2B] transition-colors hover:bg-[#EEF6FC] hover:text-[#004BB8] active:bg-[#E5F0FA] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#004BB8]/25 focus-visible:ring-offset-2"
                >
                  <span className="inline-flex h-7 w-7 items-center justify-center overflow-hidden rounded-full bg-transparent text-[11px] font-black text-[#004BB8]">
                    {session?.user?.image ? (
                      <RawImage
                        src={session.user.image}
                        alt=""
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      accountInitials
                    )}
                  </span>
                </button>
              ) : (
                <Link
                  href="/auth/signin"
                  aria-label={t.signIn}
                  onClick={(event) =>
                    handleRouteLinkClick(event, "/auth/signin")
                  }
                  className="inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl border border-transparent bg-transparent text-[#021C2B] transition-colors hover:bg-[#EEF6FC] hover:text-[#004BB8] active:bg-[#E5F0FA] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#004BB8]/25 focus-visible:ring-offset-2"
                >
                  <UserCircle size={22} />
                </Link>
              )}

              <button
                type="button"
                aria-label={
                  mobileMenuOpen ? t.closeMobileMenu : t.openMobileMenu
                }
                aria-expanded={mobileMenuOpen}
                aria-controls="mobile-menu-drawer"
                className="inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl border border-transparent bg-transparent text-[#021C2B] transition-colors hover:bg-[#EEF6FC] hover:text-[#004BB8] active:bg-[#E5F0FA] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#004BB8]/25 focus-visible:ring-offset-2"
                onClick={() => {
                  setMobileAccountOpen(false);
                  setMobileMenuOpen((value) => !value);
                }}
              >
                {mobileMenuOpen ? <X size={23} /> : <Menu size={23} />}
              </button>
            </div>

            {languageOpen && typeof document !== "undefined"
              ? createPortal(
                  <div className="fixed inset-0 z-[1000] flex items-end justify-center md:items-start md:px-4 md:pt-[max(64px,6vh)]">
                    <div
                      className="absolute inset-0 bg-slate-950/55 backdrop-blur-[2px]"
                      onClick={closeLanguageDialog}
                    />

                    <section
                      ref={languageMenuRef}
                      id={languageDialogId}
                      role="dialog"
                      aria-modal="true"
                      aria-labelledby={languageTitleId}
                      data-mobile-language-dialog
                      className="relative z-[1001] h-[100dvh] max-h-[100dvh] w-full max-w-full overflow-y-auto overscroll-contain rounded-none bg-white text-slate-900 shadow-2xl [-webkit-overflow-scrolling:touch] md:h-auto md:max-h-[88vh] md:w-[min(980px,96vw)] md:rounded-3xl md:border md:border-slate-200 md:p-7"
                    >
                      <div className="shrink-0 border-b border-slate-200 px-5 pb-4 pt-5 md:mb-5 md:border-b-0 md:p-0">
                        <div className="flex items-start justify-between gap-4">
                          <div className="min-w-0">
                            <p className="hidden break-words text-xs font-black uppercase tracking-[0.2em] text-[#004BB8] md:block">
                              {t.globalLanguage}
                            </p>
                            <h2
                              id={languageTitleId}
                              className="break-words text-xl font-semibold tracking-tight text-slate-950 md:mt-1 md:font-black"
                            >
                              {t.websiteLanguageTitle}
                            </h2>
                          </div>

                          <button
                            type="button"
                            onClick={closeLanguageDialog}
                            className="shrink-0 cursor-pointer rounded-none p-2 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#004BB8]/25"
                            aria-label={t.closeLanguageSelector}
                          >
                            <X size={18} aria-hidden="true" />
                          </button>
                        </div>

                        <label
                          htmlFor={languageSearchId}
                          className="mt-5 block text-sm font-medium text-slate-800 md:font-bold md:text-slate-900"
                        >
                          {t.languageSearchLabel}
                        </label>

                        <div className="mt-2 flex items-center gap-2 rounded-none border border-slate-300 bg-white px-3.5 py-3 transition-colors focus-within:border-violet-500 focus-within:ring-2 focus-within:ring-violet-100 md:mb-4 md:border-slate-200 md:px-3 md:py-2 md:focus-within:border-[#004BB8]/25 md:focus-within:ring-[#004BB8]/20">
                          <Search
                            size={17}
                            className="shrink-0 text-slate-500"
                            aria-hidden="true"
                          />

                          <input
                            ref={languageSearchInputRef}
                            id={languageSearchId}
                            value={languageQuery}
                            onChange={(event) => {
                              setLanguageQuery(event.target.value);
                              setLanguageStatusMessage("");
                            }}
                            placeholder={t.languageSearchPlaceholder}
                            className="h-6 w-full min-w-0 border-0 bg-transparent text-base font-medium text-slate-900 outline-none placeholder:font-normal placeholder:text-slate-400 md:text-sm"
                          />
                        </div>

                        {languageStatusMessage ? (
                          <p
                            className="mt-4 rounded-none border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900 md:mb-4 md:mt-0"
                            role="status"
                          >
                            {languageStatusMessage}
                          </p>
                        ) : null}
                      </div>

                      <div className="px-5 py-4 pb-[calc(1rem+env(safe-area-inset-bottom))] md:p-0">
                        <div
                          role="radiogroup"
                          aria-label={t.languageOptionsLabel}
                          className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3"
                        >
                          {filteredLanguages.map((option) => {
                            const active = option.code === locale;
                            const available = option.status === "available";

                            return (
                              <button
                                key={option.code}
                                type="button"
                                role="radio"
                                aria-checked={active}
                                aria-disabled={!available}
                                aria-label={
                                  available
                                    ? t.selectLanguageOption.replace(
                                        "{{language}}",
                                        option.nativeLabel,
                                      )
                                    : t.languagePreparingAria.replace(
                                        "{{language}}",
                                        option.nativeLabel,
                                      )
                                }
                                onClick={() => handleLanguageSelect(option)}
                                className={`flex min-h-[4.25rem] cursor-pointer items-start justify-between gap-3 rounded-none border px-3 py-2.5 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#004BB8]/25 ${
                                  active
                                    ? "border-[#004BB8]/18 bg-[#004BB8]/6 ring-2 ring-[#004BB8]/8"
                                    : available
                                      ? "border-slate-200 hover:border-[#004BB8]/20 hover:bg-[#004BB8]/5"
                                      : "border-slate-200 bg-slate-50 text-slate-500 hover:border-slate-300"
                                }`}
                              >
                                <span className="flex min-w-0 items-start gap-2.5">
                                  {renderFlag(
                                    option.countryCode,
                                    option.fallbackText,
                                  )}

                                  <span className="min-w-0">
                                    <span
                                      className="block truncate text-sm font-black text-slate-950"
                                      dir={option.direction}
                                    >
                                      {option.nativeLabel}
                                    </span>
                                    <span className="mt-0.5 block truncate text-xs font-semibold text-slate-500">
                                      {getLanguageDescriptionLabel(option)}
                                    </span>
                                    {!available ? (
                                      <span className="mt-1 inline-flex rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-bold text-slate-500">
                                        {t.preparing}
                                      </span>
                                    ) : null}
                                  </span>
                                </span>

                                {active ? (
                                  <Check
                                    size={16}
                                    className="mt-0.5 shrink-0 text-[#004BB8]"
                                    aria-hidden="true"
                                  />
                                ) : null}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </section>
                  </div>,
                  document.body,
                )
              : null}
          </div>

          {desktopPrimaryNavItems.length > 0 ? (
            <nav className="hidden md:block" aria-label="Primary">
              <div className="relative flex min-h-[44px] items-center justify-start pt-1.5 md:ps-[8.5rem] lg:ps-[9.75rem] xl:ps-[10.5rem]">
                <div className="flex min-w-0 items-center justify-start gap-3 whitespace-nowrap lg:gap-4">
                  {desktopPrimaryNavItems.map((item) => {
                    const Icon = item.icon;
                    const active = isNavItemActive(item.href);

                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        onClick={(event) =>
                          handleRouteLinkClick(event, item.href)
                        }
                        className={`inline-flex min-h-[38px] cursor-pointer items-center gap-2 rounded-full border px-3.5 py-2 text-[15px] font-semibold leading-none tracking-[-0.005em] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#004BB8]/25 focus-visible:ring-offset-2 lg:px-4 ${
                          active
                            ? "border-[#004BB8]/18 bg-[#004BB8]/6 text-[#021C2B]"
                            : "border-[#DDE7F0] bg-[#F3F7FA]/70 text-[#021C2B]/85 hover:border-[#004BB8]/20 hover:bg-[#004BB8]/5 hover:text-[#021C2B]"
                        }`}
                      >
                        {Icon ? (
                          <Icon
                            size={17}
                            className="shrink-0"
                            aria-hidden="true"
                          />
                        ) : null}
                        <span>{item.label}</span>
                      </Link>
                    );
                  })}
                </div>
              </div>
            </nav>
          ) : null}

          {visibleMobilePrimaryNavItems.length > 0 ? (
            <nav
              className={cn(
                "md:hidden",
                hideMobileSecondaryNavLinks && "hidden sm:block",
              )}
              aria-label="Primary"
            >
              <div className="pb-1 pt-2.5">
                <div className="-mx-1 flex items-center gap-2 overflow-x-auto px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  {visibleMobilePrimaryNavItems.map((item) => {
                    const Icon = item.icon;
                    const active = isNavItemActive(item.href);

                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        onClick={(event) =>
                          handleRouteLinkClick(event, item.href)
                        }
                        className={`inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full border leading-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#004BB8]/25 focus-visible:ring-offset-2 ${
                          active
                            ? "min-h-[38px] gap-1.5 border-[#004BB8]/18 bg-[#004BB8]/6 px-3 py-2 text-[14px] font-semibold tracking-[-0.005em] text-[#021C2B]"
                            : "min-h-[38px] gap-1.5 border-[#DDE7F0] bg-[#F3F7FA]/70 px-3 py-2 text-[14px] font-semibold tracking-[-0.005em] text-[#021C2B]/85 hover:border-[#004BB8]/20 hover:bg-[#004BB8]/5 hover:text-[#021C2B]"
                        }`}
                      >
                        {Icon ? (
                          <Icon
                            size={18}
                            className="shrink-0"
                            aria-hidden="true"
                          />
                        ) : null}
                        <span>{item.label}</span>
                      </Link>
                    );
                  })}
                </div>
              </div>
            </nav>
          ) : null}
        </div>

        {mobileMenuOpen && typeof document !== "undefined"
          ? createPortal(
              <div
                className={cn("fixed inset-0 z-[70] md:hidden", mobileResultsSearch && !fullscreenHotelMobileMenu && "max-sm:top-[calc(72px+env(safe-area-inset-top))] max-sm:z-[940]", fullscreenHotelMobileMenu && "max-sm:z-[1100]", carsResultsMobileInlineSearch && "max-sm:top-[calc(61px+var(--cars-results-safe-area-top))] max-sm:z-[940]")}
                role="presentation"
              >
                <button
                  type="button"
                  className="absolute inset-0 h-full w-full cursor-default bg-slate-950/45"
                  aria-label={t.closeMobileMenu}
                  onClick={() => setMobileMenuOpen(false)}
                />

                <aside
                  id="mobile-menu-drawer"
                  role="dialog"
                  aria-modal="true"
                  aria-label={t.menu}
                  className={cn("fixed inset-y-0 end-0 z-[80] flex h-[100dvh] max-h-[100dvh] w-full max-w-md flex-col overflow-hidden bg-white text-slate-900 shadow-2xl", mobileResultsSearch && !fullscreenHotelMobileMenu && "max-sm:top-[calc(72px+env(safe-area-inset-top))] max-sm:h-[calc(100dvh-72px-env(safe-area-inset-top))]", fullscreenHotelMobileMenu && "max-sm:inset-x-0 max-sm:top-0 max-sm:w-full max-sm:max-w-none", carsResultsMobileInlineSearch && "max-sm:top-[calc(61px+var(--cars-results-safe-area-top))] max-sm:h-[calc(100dvh-61px-var(--cars-results-safe-area-top))]")}
                >
                  <div className={cn("flex shrink-0 items-center justify-between gap-3 border-b border-slate-100 px-5 py-4", mobileResultsSearch && !fullscreenHotelMobileMenu && "max-sm:hidden", fullscreenHotelMobileMenu && "max-sm:pt-[calc(1rem+env(safe-area-inset-top))]")}>
                    <div className="min-w-0">
                      <h2 className="truncate text-xl font-semibold tracking-[-0.02em] text-slate-950">
                        {t.menu}
                      </h2>
                    </div>

                    <button
                      type="button"
                      onClick={() => setMobileMenuOpen(false)}
                      className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-full text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#004BB8]/25"
                      aria-label={t.closeMobileMenu}
                    >
                      <X size={18} aria-hidden="true" />
                    </button>
                  </div>

                  <nav className="page-shell min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain py-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] [-webkit-overflow-scrolling:touch]">
                    {mobileResultsSearch && !mobileResultsTrailingActions ? <button type="button" aria-haspopup="dialog" onClick={() => { setMobileMenuOpen(false); if (isSignedIn) { setMobileAccountOpen(true); } else setMobileSigninOpen(true); }} className="focus-ring mb-5 flex min-h-12 w-full items-center gap-3 rounded-lg bg-transparent px-3 text-left text-[15px] font-medium text-slate-900 active:bg-slate-100"><UserCircle size={22} /><span>{isSignedIn ? t["accountMenu.myAccount.label"] : t.signIn}</span></button> : null}

                    <section aria-labelledby="mobile-menu-preferences-heading">
                      <p
                        id="mobile-menu-preferences-heading"
                        className="px-1 text-[11px] font-black uppercase tracking-[0.18em] text-slate-500"
                      >
                        {t.mobilePreferencesHeading || "Preferences"}
                      </p>

                      <div className="mt-2 flex flex-col items-start gap-2">
                        <button
                          ref={languageTriggerRef}
                          type="button"
                          onClick={() => {
                            setMobileMenuOpen(false);
                            setMobileAccountOpen(false);
                            setLanguageOpen(true);
                          }}
                          aria-haspopup="dialog"
                          aria-expanded={languageOpen}
                          aria-controls={
                            languageOpen ? languageDialogId : undefined
                          }
                          aria-label={t.openLanguagePreferences.replace(
                            "{{language}}",
                            selectedLanguageDisplayName,
                          )}
                          className="inline-flex h-10 w-auto max-w-full cursor-pointer items-center justify-between gap-2 rounded-full border border-slate-200 bg-white px-3 text-sm font-bold text-slate-900 transition-colors hover:border-[#004BB8]/30 hover:bg-[#F2F7FA] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#004BB8]/25"
                        >
                          <span className="inline-flex min-w-0 items-center gap-2">
                            <span
                              aria-hidden="true"
                              className="text-base leading-none"
                            >
                              {selectedLanguageDrawerFlag}
                            </span>
                            <span className="truncate">
                              {selectedLanguageDrawerName}
                            </span>
                          </span>

                          <ChevronDown
                            size={14}
                            className="shrink-0 text-slate-500"
                            aria-hidden="true"
                          />
                        </button>

                        <div className="[&>button]:!inline-flex [&>button]:!h-10 [&>button]:!w-auto [&>button]:!rounded-full [&>button]:!border-slate-200 [&>button]:!bg-white [&>button]:!px-3 [&>button]:!text-sm [&>button]:!shadow-none [&>button:hover]:!border-[#004BB8]/30 [&>button:hover]:!bg-[#F2F7FA] [&>button>span>span:first-child]:sr-only [&>button>span>span:last-child]:!mt-0 [&>button>span>span:last-child]:!text-sm">
                          <CountryCurrencySelector
                            variant="mobile"
                            onBeforeOpen={handleMobileCountryCurrencyBeforeOpen}
                          />
                        </div>
                      </div>
                    </section>

                    {!simpleHeader ? (
                      <section
                        aria-labelledby="mobile-menu-travel-heading"
                        className="mt-4 border-t border-slate-100 pt-3"
                      >
                        <p
                          id="mobile-menu-travel-heading"
                          className="px-2 text-[11px] font-black uppercase tracking-[0.16em] text-slate-500"
                        >
                          {t.mobileTravelHeading || "Travel"}
                        </p>

                        <div className="mt-1.5 grid">
                          {mobileTravelMenuNavItems.map((item) => {
                            const Icon = item.icon;
                            const active = (mobileResultsSearch || carsResultsMobileInlineSearch) && isNavItemActive(item.href);

                            return (
                              <Link
                                key={item.href}
                                href={item.href}
                                aria-current={active ? "page" : undefined}
                                onClick={(event) =>
                                  handleRouteLinkClick(event, item.href, () =>
                                    setMobileMenuOpen(false),
                                  )
                                }
                                className={cn("group inline-flex min-h-12 cursor-pointer items-center gap-3.5 px-2 py-2.5 text-[15px] font-semibold leading-5 text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#004BB8]/25", active && "rounded-lg bg-slate-100 text-[#004BB8]")}
                              >
                                {Icon ? (
                                  <span className="inline-flex w-6 shrink-0 items-center justify-center text-slate-500 transition-colors group-hover:text-[#004BB8]">
                                    <Icon size={19} aria-hidden="true" />
                                  </span>
                                ) : null}
                                <span className="truncate">{item.label}</span>
                              </Link>
                            );
                          })}
                        </div>
                      </section>
                    ) : null}

                    <section
                      aria-labelledby="mobile-menu-explore-heading"
                      className="mt-4 border-t border-slate-100 pt-3"
                    >
                      <p
                        id="mobile-menu-explore-heading"
                        className="px-2 text-[11px] font-black uppercase tracking-[0.16em] text-slate-500"
                      >
                        {t.mobileExploreHeading || "Explore"}
                      </p>

                      <div className="mt-1.5 grid">
                        {mobileExploreMenuNavItems.map((item) => {
                          const Icon = item.icon;

                          return (
                            <Link
                              key={item.href}
                              href={item.href}
                              onClick={(event) =>
                                handleRouteLinkClick(event, item.href, () =>
                                  setMobileMenuOpen(false),
                                )
                              }
                              className="group inline-flex min-h-12 cursor-pointer items-center gap-3.5 px-2 py-2.5 text-[15px] font-semibold leading-5 text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#004BB8]/25"
                            >
                              {Icon ? (
                                <span className="inline-flex w-6 shrink-0 items-center justify-center text-slate-500 transition-colors group-hover:text-[#004BB8]">
                                  <Icon size={19} aria-hidden="true" />
                                </span>
                              ) : null}
                              <span className="truncate">{item.label}</span>
                            </Link>
                          );
                        })}
                      </div>
                    </section>
                    <section
                      aria-labelledby="mobile-menu-info-legal-heading"
                      className="mt-4 border-t border-slate-100 pt-3"
                    >
                      <p
                        id="mobile-menu-info-legal-heading"
                        className="px-2 text-[11px] font-black uppercase tracking-[0.16em] text-slate-500"
                      >
                        {t.mobileInfoLegalHeading || "Info & legal"}
                      </p>

                      <div className="mt-1.5 grid">
                        {mobileInfoLegalMenuItems.map((item) => {
                          const Icon = item.icon;

                          return (
                            <Link
                              key={item.href}
                              href={item.href}
                              onClick={(event) =>
                                handleRouteLinkClick(event, item.href, () =>
                                  setMobileMenuOpen(false),
                                )
                              }
                              className="group inline-flex min-h-12 cursor-pointer items-center gap-3.5 px-2 py-2.5 text-[15px] font-semibold leading-5 text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#004BB8]/25"
                            >
                              <span className="inline-flex w-6 shrink-0 items-center justify-center text-slate-500 transition-colors group-hover:text-[#004BB8]">
                                <Icon size={19} aria-hidden="true" />
                              </span>
                              <span className="truncate">
                                {t[item.labelKey] || item.labelKey}
                              </span>
                            </Link>
                          );
                        })}
                      </div>
                    </section>
                  </nav>
                </aside>
              </div>,
              document.body,
            )
          : null}

        {isSignedIn && mobileAccountOpen && typeof document !== "undefined"
          ? createPortal(
              <div
                className={cn(
                  "fixed inset-0 z-[70] md:hidden",
                  carsResultsMobileInlineSearch && "max-sm:top-[calc(61px+var(--cars-results-safe-area-top))] max-sm:z-[940]",
                  mobileResultsSearch && mobileResultsTrailingActions && !fullscreenHotelMobileMenu && "max-sm:top-[calc(72px+env(safe-area-inset-top))] max-sm:z-[940]",
                  fullscreenHotelMobileMenu && "max-sm:z-[1100]",
                )}
                role="presentation"
              >
                <button
                  type="button"
                  className="absolute inset-0 h-full w-full cursor-default bg-slate-950/45"
                  aria-label="Close mobile account backdrop"
                  onClick={() => setMobileAccountOpen(false)}
                />

                <aside
                  id="mobile-account-drawer"
                  role="dialog"
                  aria-modal="true"
                  aria-label={t.openAccountMenu}
                  className={cn(
                    "fixed inset-y-0 end-0 z-[80] flex h-[100dvh] max-h-[100dvh] w-full max-w-md flex-col overflow-hidden bg-white text-slate-900 shadow-2xl",
                    carsResultsMobileInlineSearch && "max-sm:top-[calc(61px+var(--cars-results-safe-area-top))] max-sm:h-[calc(100dvh-61px-var(--cars-results-safe-area-top))]",
                    mobileResultsSearch && mobileResultsTrailingActions && !fullscreenHotelMobileMenu && "max-sm:top-[calc(72px+env(safe-area-inset-top))] max-sm:h-[calc(100dvh-72px-env(safe-area-inset-top))]",
                    fullscreenHotelMobileMenu && "max-sm:inset-x-0 max-sm:top-0 max-sm:w-full max-sm:max-w-none",
                  )}
                >
                  <nav
                    className={cn(
                      "page-shell min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain py-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] [-webkit-overflow-scrolling:touch]",
                      fullscreenHotelMobileMenu && "max-sm:pt-[calc(1.25rem+env(safe-area-inset-top))]",
                    )}
                  >
                    <section aria-label="Account">
                      <div className="flex items-center gap-3 px-2.5 pb-5">
                        <span className="relative inline-flex h-10 w-10 shrink-0 items-center overflow-visible">
                          <span className="inline-flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#004BB8] text-base font-semibold text-white shadow-sm ring-4 ring-[#004BB8]/10">
                            {session?.user?.image ? (
                              <RawImage
                                src={session.user.image}
                                alt=""
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              accountInitials
                            )}
                          </span>
                        </span>

                        <div
                          className="min-w-0 flex-1 no-underline [text-decoration:none] [&_*]:no-underline [&_*]:[text-decoration:none]"
                          style={{ textDecoration: "none" }}
                        >
                          <div className="block truncate text-lg font-semibold text-slate-950">
                            {session?.user?.name || accountDisplayName}
                          </div>
                          <div className="mt-0.5 block truncate text-sm font-medium text-slate-500">
                            {session?.user?.email ||
                              t["accountMenu.fallbackAccount"]}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => setMobileAccountOpen(false)}
                          className="inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#004BB8]/25"
                          aria-label={t["accountMenu.closeAccountMenu"]}
                        >
                          <X size={18} aria-hidden="true" />
                        </button>
                      </div>

                      <div className="border-t border-slate-100" />

                      <div className="grid gap-1 py-4">
                        {translatedMobileSignedInAccountMenuItems.map(
                          (item) => {
                            const Icon = item.icon;

                            return (
                              <Link
                                key={item.href}
                                href={item.href}
                                onClick={(event) =>
                                  handleRouteLinkClick(event, item.href, () =>
                                    setMobileAccountOpen(false),
                                  )
                                }
                                className="group inline-flex min-h-14 cursor-pointer items-center gap-3 rounded-2xl px-2.5 py-2 text-base font-semibold text-slate-900 transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#004BB8]/25"
                              >
                                <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-slate-50 text-slate-700 transition-colors group-hover:border-[#004BB8]/15 group-hover:bg-[#F2F7FA] group-hover:text-[#004BB8]">
                                  <Icon size={18} aria-hidden="true" />
                                </span>
                                <span className="min-w-0 flex-1">
                                  <span className="block whitespace-normal break-words">
                                    {item.label}
                                  </span>
                                </span>
                                <ChevronRight
                                  size={18}
                                  className="ml-auto shrink-0 text-slate-400 transition-colors group-hover:text-[#004BB8]"
                                  aria-hidden="true"
                                />
                              </Link>
                            );
                          },
                        )}
                      </div>

                      <div className="border-t border-slate-100 pt-3">
                        <button
                          type="button"
                          onClick={handleSignOut}
                          disabled={isSigningOut}
                          aria-busy={isSigningOut}
                          className="group inline-flex min-h-14 w-full cursor-pointer items-center gap-3 rounded-2xl px-2.5 py-2 text-start text-base font-semibold text-rose-700 transition-colors hover:bg-rose-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#004BB8]/25 disabled:cursor-not-allowed disabled:opacity-70 disabled:hover:bg-transparent"
                        >
                          <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-rose-100 bg-rose-50 text-rose-700 transition-colors group-hover:bg-white">
                            <LogOut size={18} aria-hidden="true" />
                          </span>
                          {isSigningOut ? t.signingOut : t.logout}
                        </button>
                      </div>
                    </section>
                  </nav>
                </aside>
              </div>,
              document.body,
            )
          : null}
      </header>
    </>
  );
}
