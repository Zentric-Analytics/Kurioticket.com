"use client";

import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { CarFront, ChevronRight, IdCard, Info, MapPin, ShieldCheck, Wallet, X } from "lucide-react";

import { useCurrencyRates } from "@/components/currency/CurrencyRatesProvider";
import { useRegion } from "@/components/region/RegionProvider";
import { useJourneyEvents } from "@/components/privacy/JourneyEventsProvider";
import { useOperationalHandoff } from "@/components/auth/OperationalHandoffProvider";
import {
  getCarDealPickerGroups,
  type CarProviderOfferGroup,
} from "@/lib/cars/carResults";
import type { CarOffer, CarSearchParams, NormalizedCarResult } from "@/lib/cars/types";
import { CarPriceAlertControl } from "@/components/results/CarPriceAlertControl";
import { beginCustomerInteraction } from "@/lib/customerInteractionClient";
import { formatDisplayPrice } from "@/lib/currency/formatCurrency";
import { isJourneyResultReference, journeyRequestId } from "@/lib/journeyEventClient";
import { sandboxBookingUrl } from "@/services/travel/kayakSandboxPublic";
import { recordCarHandoffClick } from "@/lib/cars/carHandoffTracking";
import { getCarRateDisclosureSections, getCarRatePaymentLabel, type CarRateDisclosureSection } from "@/lib/cars/carRateDisclosure";

type Props = {
  car: NormalizedCarResult;
  search: CarSearchParams;
  requestId?: string | null;
  selectedOfferId: string;
  onSelectOffer: (offer: CarOffer) => void;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  compact?: boolean;
  desktopPanelTarget?: HTMLElement | null;
};

type RateOpening = {
  groupKey: string;
  observation: {
    anchor: HTMLButtonElement;
    consent: AbortSignal;
    location: string;
    rate: string;
    requestId: string;
  } | null;
};

function rateLocation() {
  return window.location.pathname + window.location.search;
}

function rateIdentity(car: NormalizedCarResult, offer: CarOffer) {
  return JSON.stringify([car.id, car.modelName, car.inventorySource, offer.id, offer.bookingProviderName,
    offer.currency, offer.pricePerDay, offer.totalPrice, offer.payAtPickup,
    offer.suppliedFacts?.map(({ label, value }) => [label, value])]);
}

// Keep every Cars surface at three visible offer rows by default.
// Never discard the remaining provider offers: the disclosure expands the full list.
const INITIAL_VISIBLE_OFFER_COUNT = 3;

const providerInitial = (name: string) =>
  name.trim().charAt(0).toLocaleUpperCase() || "P";

const approvedProviderBookingUrl = (
  car: NormalizedCarResult,
  offer: CarOffer,
): string | null => {
  if (!offer.bookingUrl) return null;
  if (car.inventorySource === "kayak-sandbox") {
    return sandboxBookingUrl(offer.bookingUrl);
  }
  try {
    const url = new URL(offer.bookingUrl);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
};

function ProviderMark({
  group,
  compact,
}: {
  group: CarProviderOfferGroup;
  compact: boolean;
}) {
  const kurioticket = /kurioticket/i.test(group.providerName);
  const logoUrl = kurioticket
    ? "/brand/kurioticket-icon-blue.svg"
    : group.logoUrl;

  if (logoUrl) {
    return (
      // Provider logos can be external seller assets and must not depend on Next image host allowlists.
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={logoUrl}
        alt=""
        aria-hidden="true"
        className={compact ? "h-[19px] w-[19px] max-w-full object-contain" : "h-4 w-4 max-w-full object-contain lg:h-[18px] lg:w-[18px]"}
      />
    );
  }

  return (
    <span
      aria-hidden="true"
      className={`${compact ? "text-[12px]" : "text-[10px] lg:text-[11px]"} font-bold text-[#07133B]`}
    >
      {providerInitial(group.providerName)}
    </span>
  );
}


const rateSectionIcons = {
  payment: Wallet,
  policies: ShieldCheck,
  pickup: MapPin,
  driver: IdCard,
  vehicle: CarFront,
  other: Info,
} as const;

function RateSectionIcon({ id }: { id: CarRateDisclosureSection["id"] }) {
  const SectionIcon = rateSectionIcons[id];
  return <SectionIcon data-car-rate-section-icon={id} aria-hidden="true" size={18} strokeWidth={2.1} className="shrink-0 text-[#475569]" />;
}

export function CarDealPicker({
  car,
  search,
  requestId,
  compact = false,
  expanded,
  onExpandedChange,
}: Props) {
  const { selectedOption } = useRegion();
  const journeyEvents = useJourneyEvents();
  const operationalHandoff = useOperationalHandoff();
  const currencyRates = useCurrencyRates();
  const groups = useMemo(() => getCarDealPickerGroups(car), [car]);
  // Only overflow cards reserve a three-row preview and a disclosure control.
  const hasMoreOffers = groups.length > INITIAL_VISIBLE_OFFER_COUNT;
  const [opening, setOpening] = useState<RateOpening | null>(null);
  const pendingOpening = useRef<RateOpening | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const dialogHeadingRef = useRef<HTMLHeadingElement>(null);
  const selectedGroup = groups.find(group => group.key === opening?.groupKey);
  const selectedOffer = selectedGroup?.primaryOffer;
  const selectedRateBookingHref = selectedOffer ? approvedProviderBookingUrl(car, selectedOffer) : null;
  const disclosureSections = selectedOffer ? getCarRateDisclosureSections(selectedOffer) : [];
  const paymentFacts = disclosureSections.find(section => section.id === "payment")?.facts ?? [];

  function openRateDetails(group: CarProviderOfferGroup, anchor: HTMLButtonElement) {
    if (dialogRef.current?.open || pendingOpening.current?.groupKey === group.key) return;
    const consent = beginCustomerInteraction();
    const searchRequestId = journeyRequestId(requestId);
    const offer = group.primaryOffer;
    const observation = consent && searchRequestId && anchor.isConnected && document.visibilityState === "visible"
      && isJourneyResultReference(offer.id)
      ? { anchor, consent, location: rateLocation(), rate: rateIdentity(car, offer), requestId: searchRequestId }
      : null;
    const next = { groupKey: group.key, observation };
    pendingOpening.current = next;
    setOpening(next);
  }

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const pending = pendingOpening.current;
    if (!selectedOffer) {
      if (pending === opening) pendingOpening.current = null;
      if (dialog.open) dialog.close();
      return;
    }
    if (!pending || pending !== opening) return;
    // This presentation consumes the tap even if the opening is no longer eligible.
    pendingOpening.current = null;
    if (dialog.open || !dialog.isConnected) return;
    dialog.showModal();
    // A heading focus avoids Safari's first-button focus ring and keeps the dialog announced.
    dialogHeadingRef.current?.focus({ preventScroll: true });

    const observation = pending.observation;
    if (observation && dialog.open && dialog.getClientRects().length > 0
      && window.getComputedStyle(dialog).visibility === "visible" && document.visibilityState === "visible"
      && observation.anchor.isConnected && observation.location === rateLocation()
      && observation.requestId === journeyRequestId(requestId) && observation.rate === rateIdentity(car, selectedOffer)
      && !observation.consent.aborted && beginCustomerInteraction() === observation.consent) {
      journeyEvents.workflowDecision("RATE_DETAILS_OPENED", observation.requestId, {
        offerId: selectedOffer.id,
        ...(Number.isFinite(selectedOffer.pricePerDay) && selectedOffer.pricePerDay > 0
          && /^[A-Z]{3}$/.test(selectedOffer.currency) ? {
            observedResult: { label: car.modelName, provider: selectedOffer.bookingProviderName,
              amount: selectedOffer.pricePerDay, currency: selectedOffer.currency, priceBasis: "per_day" },
          } : {}),
      });
    }
  }, [car, journeyEvents, opening, requestId, selectedOffer]);

  const formatOfferPrice = (offer: CarOffer) =>
    formatDisplayPrice({
      amount: offer.pricePerDay,
      sourceCurrency: offer.currency,
      displayCurrency: selectedOption.currency,
      convertSourceEstimate: true,
      maximumFractionDigits: 0,
      rates: currencyRates.rates,
      isFallbackRate: currencyRates.isFallback,
    }).formatted;
  const formatTotal = (offer: CarOffer) => formatDisplayPrice({
    amount: offer.totalPrice, sourceCurrency: offer.currency,
    displayCurrency: selectedOption.currency, convertSourceEstimate: true,
    rates: currencyRates.rates, isFallbackRate: currencyRates.isFallback,
  }).formatted;
  const isolateProviderAction = (event: MouseEvent<HTMLAnchorElement>, offerId: string) => {
    event.stopPropagation();
    recordCarHandoffClick(car.id, offerId, "car-results", requestId, operationalHandoff.prepare("car", car.id)());
  };
  if (!groups.length) return null;

  return (
    <div data-car-deal-picker data-car-deal-picker-compact={compact ? "true" : undefined} className={["min-w-0", compact ? "mt-0.5" : "mt-1.5"].join(" ")}>
      <div
        role="list"
        aria-label="Car deal providers"
        data-car-deal-provider-offers
        className={[
          "min-w-0",
          hasMoreOffers ? "min-h-[108px] md:min-h-[76px]" : "",
          compact ? "space-y-0" : "space-y-0.5 lg:space-y-1",
          hasMoreOffers ? (compact ? "max-[359px]:min-h-[240px]" : "lg:min-h-[98px]") : "",
        ].filter(Boolean).join(" ")}
      >
        {groups.map((group, index) => {
          const offer = group.primaryOffer;
          const bookingHref = approvedProviderBookingUrl(car, offer);
          const hasDetails = car.inventorySource === "kayak-sandbox" && Boolean(offer.suppliedFacts?.length);
          const responsiveVisibility = expanded || index < INITIAL_VISIBLE_OFFER_COUNT
            ? "grid"
            : "hidden";
          return (
            <div
              key={group.key}
              role="listitem"
              className={[
                responsiveVisibility, "min-w-0 items-center",
                compact ? "grid-cols-[minmax(0,calc(68%_+_20px))_minmax(0,1fr)] min-h-9 max-[359px]:grid-cols-1 max-[359px]:py-1"
                        : "grid-cols-[minmax(0,calc(50%_+_31px))_minmax(0,1fr)] min-h-6 lg:min-h-[30px]",
                !compact ? "lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]" : "",
              ].join(" ")}
              data-car-deal-provider-offer
            >
              <div data-car-deal-provider-meta className={["grid min-w-0 items-center gap-x-2", compact ? "grid-cols-[minmax(0,1fr)_32px_66px] pr-2" : "grid-cols-[minmax(0,1fr)_28px_66px] pr-2"].join(" ")}>
                <div data-car-deal-provider-brand className={["flex min-w-0 items-center", compact ? "gap-0.5" : "gap-1"].join(" ")}>
                  <span className={compact ? "inline-flex h-[19px] w-[19px] shrink-0 items-center justify-center overflow-hidden" : "inline-flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden lg:h-[18px] lg:w-[18px]"}>
                    <ProviderMark group={group} compact={compact} />
                  </span>
                  <span
                    className={[(compact ? "text-[12px] leading-4" : "text-[10px] leading-3 lg:text-[12px] lg:leading-4"), "min-w-0 flex-1 truncate whitespace-nowrap font-semibold text-[#334155]"].join(" ")}
                    title={group.providerName}
                    data-car-deal-provider-name
                  >
                    {group.providerName}
                  </span>
                </div>
                {hasDetails ? (
                  <button
                    type="button"
                    data-car-rate-info
                    className={["inline-flex shrink-0 items-center justify-center rounded-full text-[#64748B] hover:text-[#334155] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#004BB8]/40", compact ? "h-9 w-8 place-self-center" : "h-6 w-7"].join(" ")}
                    aria-label={"Rate information for " + group.providerName + ", " + formatOfferPrice(offer) + " per day"}
                    onClick={event => { event.stopPropagation(); openRateDetails(group, event.currentTarget); }}
                  >
                    <Info size={compact ? 18 : 16} strokeWidth={1.9} aria-hidden="true" />
                  </button>
                ) : (
                  <span data-car-rate-info-spacer aria-hidden="true" className={compact ? "h-9 w-8 place-self-center" : "h-6 w-7"} />
                )}
                <p
                  className={[(compact ? "flex h-9 items-center text-[13px] leading-[17px]" : "text-xs leading-[14px] lg:text-[13px] lg:leading-[17px]"), "min-w-0 max-w-full truncate whitespace-nowrap font-bold tabular-nums text-[#07133B]"].join(" ")}
                  dir="ltr"
                  data-car-deal-provider-price
                >
                  <span
                    data-car-deal-price-baseline
                    className={compact ? "inline-flex max-w-full items-baseline gap-0.5 whitespace-nowrap" : "contents"}
                  >
                    <span data-car-deal-price-amount>{formatOfferPrice(offer)}</span>
                    <span data-car-deal-provider-per-day className={["font-medium text-[#64748B]", compact ? "text-[11px] leading-[15px]" : "ml-0.5 lg:text-[11px]"].join(" ")}>/day</span>
                  </span>
                </p>
              </div>
              <div data-car-deal-provider-action-slot className={["flex min-w-0 items-center gap-0.5", compact || expanded ? "justify-end pr-2" : "justify-start lg:justify-end lg:pr-2", compact ? "max-[359px]:pl-4" : ""].join(" ")}>
                {bookingHref ? (
                  <a
                    href={bookingHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={"View deal from " + group.providerName}
                    onClick={(event) => isolateProviderAction(event, offer.id)}
                    className={[(compact ? "text-[13px] leading-4" : "text-[11px] leading-4 lg:text-[12px]"), `inline-flex ${compact ? "min-h-9" : "min-h-6"} shrink-0 items-center gap-0.5 whitespace-nowrap font-semibold text-[#004BB8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#004BB8]/35`].join(" ")}
                    data-car-deal-provider-view-deal
                  >
                    View deal <ChevronRight size={12} strokeWidth={2} aria-hidden="true" className={compact ? "max-[409px]:hidden" : undefined} />
                  </a>
                ) : (
                  <span
                    aria-disabled="true"
                    className={[(compact ? "text-[13px] leading-4" : "text-[10px] leading-3 lg:text-[12px] lg:leading-4"), `inline-flex ${compact ? "min-h-9" : "min-h-6"} shrink-0 items-center whitespace-nowrap font-semibold text-[#94A3B8]`].join(" ")}
                    data-car-deal-provider-view-deal-unavailable
                  >
                    View deal
                  </span>
                )}

              </div>
            </div>
          );
        })}
      </div>
      {hasMoreOffers ? (
        <div data-car-deal-more-slot className="mt-0.5 flex min-h-9 items-center md:mt-1 md:min-h-6 lg:mt-1">
          <button
            type="button"
            data-car-deal-more-offers
            className="inline-flex min-h-9 items-center gap-1 text-[10px] font-semibold text-[#004BB8] md:min-h-6 lg:text-[12px] lg:font-semibold"
            style={compact ? { fontSize: 11, lineHeight: "16px", fontWeight: 600 } : undefined}
            onClick={event => { event.stopPropagation(); onExpandedChange(!expanded); }}
            aria-expanded={expanded}
          >
            {expanded ? "Show fewer offers" : "+" + (groups.length - INITIAL_VISIBLE_OFFER_COUNT) + " more offers"}
            <ChevronRight size={12} className={expanded ? "-rotate-90" : "rotate-90"} aria-hidden="true" />
          </button>
        </div>
      ) : null}
      <dialog
        ref={dialogRef}
        data-car-rate-dialog
        aria-label="Rental rate details"
        onClose={event => { if (!event.currentTarget.open && !pendingOpening.current) setOpening(null); }}
        onClick={event => { event.stopPropagation(); if (event.target === event.currentTarget) event.currentTarget.close(); }}
        className="fixed inset-0 m-0 h-[100dvh] max-h-[100dvh] w-full max-w-none flex-col overflow-hidden rounded-none border-0 bg-white p-0 text-[#07133B] shadow-none focus:outline-none backdrop:bg-[#07133B]/55 open:flex md:inset-0 md:m-auto md:h-auto md:max-h-[80dvh] md:w-[540px] md:max-w-[calc(100%_-_2rem)] md:rounded-2xl md:border md:border-[#D8E1EC] md:shadow-2xl"
      >
        {selectedOffer && selectedGroup ? (
          <>
            <div data-car-rate-header className="shrink-0 border-b border-[#E2E8F0] bg-white px-4 pb-3 pt-[max(14px,env(safe-area-inset-top))] md:px-5 md:pt-4">
              <div data-car-rate-title-row className="grid min-h-11 grid-cols-[44px_minmax(0,1fr)_44px] items-center">
                <span aria-hidden="true" className="h-11 w-11" />
                <h2 ref={dialogHeadingRef} data-car-rate-heading="true" tabIndex={-1} className="min-w-0 text-center text-[18px] font-semibold leading-6 tracking-tight text-[#0F172A] focus:outline-none">Rate details</h2>
                <button
                  type="button"
                  onClick={() => dialogRef.current?.close()}
                  aria-label="Close rate details"
                  className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[#07133B] focus-visible:bg-slate-100 focus-visible:outline-none"
                >
                  <X size={20} aria-hidden="true" />
                </button>
              </div>
              <div data-car-rate-provider-alert-row className="mt-1 flex min-w-0 flex-col items-stretch gap-1">
                <p className="min-w-0 break-words text-[13px] font-medium leading-5 text-[#475569]">Booking provider · {selectedGroup.providerName}</p>
                <CarPriceAlertControl key={car.id + ":" + selectedOffer.id} search={search} car={car} offer={selectedOffer} requestId={requestId} />
              </div>
            </div>
            <div data-car-rate-scroll className="min-h-0 flex-1 touch-pan-y overflow-x-hidden overflow-y-auto overscroll-contain bg-white px-4 pb-[max(24px,env(safe-area-inset-bottom))] pt-4 [-webkit-overflow-scrolling:touch] md:px-5 md:pb-5">
              <div className="min-w-0" onClick={event => event.stopPropagation()}>
            <section data-car-rate-section="payment" className="border-b border-[#E2E8F0] pb-4">
              <h3 className="mb-[24px] flex min-w-0 items-center gap-2 text-[15px] font-semibold leading-[21px] tracking-[-0.012em] text-[#1E293B]"><RateSectionIcon id="payment" /><span className="min-w-0">Price and payment</span></h3>
              <p className="text-xl font-bold tabular-nums">{formatOfferPrice(selectedOffer)}<span className="ml-1 text-xs font-medium text-[#64748B]">per day</span></p>
              <p className="mt-1 flex flex-wrap items-baseline gap-x-1.5 text-[14px] leading-5"><span className="font-medium text-[#475569]">Estimated total:</span><strong data-car-rate-total-price className="font-semibold tabular-nums text-[#0F172A]">{formatTotal(selectedOffer)}</strong></p>
              <p className="mt-1 text-xs text-[#64748B]">Payment timing: {getCarRatePaymentLabel(selectedOffer) ?? "Not supplied"}</p>
              {paymentFacts.length ? (
                <dl className="mt-2 divide-y divide-[#E2E8F0]">
                  {paymentFacts.map((fact, index) => (
                    <div key={fact.label + ":" + index} data-car-rate-fact-row className="grid min-w-0 grid-cols-[minmax(0,42%)_minmax(0,1fr)] items-start gap-x-4 py-2.5 text-[13px] leading-[19px] first:pt-0">
                      <dt className="min-w-0 break-words font-normal text-[#475569]">{fact.label}</dt>
                      <dd data-car-rate-fact-value className="min-w-0 break-words whitespace-pre-wrap text-right font-medium text-[#1E293B]">{fact.value}</dd>
                    </div>
                  ))}
                </dl>
              ) : null}
            </section>
            {disclosureSections.filter(section => section.id !== "payment").map(section => (
              <section key={section.id} className="min-w-0 border-b border-[#E2E8F0] py-4" data-car-rate-section={section.id}>
                <h3 className="mb-[24px] flex min-w-0 items-center gap-2 text-[15px] font-semibold leading-[21px] tracking-[-0.012em] text-[#1E293B]"><RateSectionIcon id={section.id} /><span className="min-w-0">{section.title}</span></h3>
                <dl className="divide-y divide-[#E2E8F0]">
                  {section.facts.map((fact, index) => (
                    <div
                      key={fact.label + ":" + index}
                      data-car-rate-fact-row
                      className="grid min-w-0 grid-cols-[minmax(0,42%)_minmax(0,1fr)] items-start gap-x-4 py-2.5 text-[13px] leading-[19px] first:pt-0"
                    >
                      <dt className="min-w-0 break-words font-normal text-[#475569]">{fact.label}</dt>
                      <dd data-car-rate-fact-value className="min-w-0 break-words whitespace-pre-wrap text-right font-medium text-[#1E293B]">{fact.value}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
              </div>
            </div>
            <div
              data-car-rate-footer
              className="shrink-0 border-t border-[#E2E8F0] bg-white px-4 pb-[max(16px,env(safe-area-inset-bottom))] pt-3 md:px-5 md:pb-4"
            >
              <div className="flex justify-center">
                {selectedRateBookingHref ? (
                  <a
                    href={selectedRateBookingHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={"View deal from " + selectedGroup.providerName}
                    onClick={(event) => isolateProviderAction(event, selectedOffer!.id)}
                    data-car-rate-view-deal
                    className="inline-flex min-h-11 w-full max-w-[240px] items-center justify-center rounded-lg bg-[#004BB8] px-5 py-2.5 text-[14px] font-semibold leading-5 text-white transition-colors hover:bg-[#003B91] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#004BB8]/40 focus-visible:ring-offset-2"
                  >
                    View deal
                  </a>
                ) : (
                  <button
                    type="button"
                    disabled
                    data-car-rate-view-deal-unavailable
                    aria-label={"Booking link unavailable for " + selectedGroup.providerName}
                    className="inline-flex min-h-11 w-full max-w-[240px] cursor-not-allowed items-center justify-center rounded-lg bg-[#004BB8] px-5 py-2.5 text-[14px] font-semibold leading-5 text-white opacity-40"
                  >
                    View deal
                  </button>
                )}
              </div>
            </div>
          </>
        ) : null}
      </dialog>
    </div>
  );
}
