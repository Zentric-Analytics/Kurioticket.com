import { useLayoutEffect, useRef, useState } from "react";
import { useJourneyEvents } from "@/components/privacy/JourneyEventsProvider";
import { beginCustomerInteraction } from "@/lib/customerInteractionClient";
import type { HotelDetailsProviderOffer } from "./hotelDetailsPresentation";

export type HotelRateDisclosureContext = { key: string; selectionId: string };

type Opening = {
  id: number;
  context: HotelRateDisclosureContext;
  location: string;
  offer: HotelDetailsProviderOffer;
  anchor: HTMLButtonElement;
  observation: { consent: AbortSignal; requestId: string; readSearchRequest: () => string | null; offerId: string } | null;
};

function detailLocation() {
  return window.location.pathname + window.location.search;
}

function sameContext(previous: HotelRateDisclosureContext, next: HotelRateDisclosureContext | null) {
  return next !== null && previous.key === next.key && previous.selectionId === next.selectionId;
}

function rateTerms(offer: HotelDetailsProviderOffer) {
  return JSON.stringify([offer.providerName, offer.roomName, offer.bedConfiguration, offer.mealPlanLabel,
    offer.cancellationLabel, offer.paymentLabel, offer.suppliedRateFacts, offer.taxesAndFeesLabel,
    offer.nightlyPrice, offer.totalPrice]);
}

function sameRate(first: HotelDetailsProviderOffer, second: HotelDetailsProviderOffer) {
  return first.id === second.id && (first.action.kind === "provider-handoff"
    ? second.action.kind === "provider-handoff" && first.action.providerOfferId === second.action.providerOfferId
    : second.action.kind === "internal-room-flow") && rateTerms(first) === rateTerms(second);
}

export function useHotelRateDisclosure({ context, offers }: {
  context: HotelRateDisclosureContext | null;
  offers: readonly HotelDetailsProviderOffer[];
}) {
  const journeyEvents = useJourneyEvents();
  const nextId = useRef(0);
  const current = useRef<{ opening: Opening; presented: boolean } | null>(null);
  const [opening, setOpening] = useState<Opening | null>(null);

  function isCurrent(opening: Opening) {
    return sameContext(opening.context, context) && opening.location === detailLocation() && opening.anchor.isConnected
      && offers.some(offer => sameRate(offer, opening.offer));
  }

  function closeRateInfo(expected?: Opening) {
    if (expected && current.current?.opening !== expected) return;
    current.current = null;
    setOpening(null);
  }

  useLayoutEffect(() => {
    if (opening && !isCurrent(opening)) closeRateInfo(opening);
  });

  function showRateInfo(offer: HotelDetailsProviderOffer, anchor: HTMLButtonElement) {
    if (!context || !anchor.isConnected || !offers.some(candidate => sameRate(candidate, offer))) return;
    const location = detailLocation();
    // Multiple handlers can see the same render before React displays its panel.
    const previous = current.current;
    if (previous && previous.opening.location === location && sameContext(previous.opening.context, context)
      && previous.opening.anchor === anchor && sameRate(previous.opening.offer, offer)) {
      if (previous.presented) closeRateInfo(previous.opening);
      return;
    }

    let observation: Opening["observation"] = null;
    if (offer.action.kind === "provider-handoff" && document.visibilityState === "visible") {
      const consent = beginCustomerInteraction();
      const readSearchRequest = journeyEvents.captureDetailsRequest("hotel", context.selectionId);
      const requestId = readSearchRequest();
      if (consent && requestId) observation = { consent, requestId, readSearchRequest, offerId: offer.action.providerOfferId };
    }
    const next = { id: ++nextId.current, context, location, offer, anchor, observation };
    current.current = { opening: next, presented: false };
    setOpening(next);
  }

  function presentRateInfo(presented: Opening, visible: boolean) {
    const attempt = current.current;
    if (attempt?.opening !== presented || attempt.presented) return;
    if (!isCurrent(presented)) { closeRateInfo(presented); return; }
    attempt.presented = true;
    const observation = presented.observation;
    if (!visible || !observation || observation.consent.aborted || beginCustomerInteraction() !== observation.consent
      || observation.readSearchRequest() !== observation.requestId) return;
    journeyEvents.workflowDecision("RATE_DETAILS_OPENED", observation.requestId, { offerId: observation.offerId });
  }

  return { opening: opening && isCurrent(opening) ? opening : null, showRateInfo, closeRateInfo, presentRateInfo };
}
