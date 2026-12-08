"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { useJourneyEvents } from "./JourneyEventsProvider";
import type { JourneyObservedResult } from "@/lib/search-journey";

type AvailableDetail = {
  resultId: string;
  observedResult?: JourneyObservedResult;
};

/** Report a loaded result once per committed detail destination. Reloading the
 * supplier quote or switching a fare on a mounted detail is a separate action. */
export function useObservedResultDetails(
  product: "flight" | "hotel" | "car",
  destinationId: string,
  available: AvailableDetail | null,
  explicitRequestId?: string | null,
  detailsScope?: string | false,
) {
  const journeyEvents = useJourneyEvents();
  const observedDestination = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (product !== "car" && detailsScope !== false) journeyEvents.commitDetailsOpening(product, destinationId, detailsScope);
  });
  useEffect(() => {
    if (product !== "car") {
      if (available && detailsScope !== false) journeyEvents.observeDetailsOpening(product, destinationId, {
        offerId: available.resultId, observedResult: available.observedResult,
      }, detailsScope);
      return;
    }
    if (observedDestination.current && observedDestination.current !== destinationId) observedDestination.current = null;
    if (!available || observedDestination.current === destinationId) return;
    const requestId = journeyEvents.interactionRequestId(product, destinationId, explicitRequestId);
    if (journeyEvents.workflowDecision("RESULT_DETAILS_OPENED", requestId, {
      offerId: available.resultId,
      observedResult: available.observedResult,
    })) observedDestination.current = destinationId;
  }, [available, destinationId, detailsScope, explicitRequestId, journeyEvents, product]);
}
