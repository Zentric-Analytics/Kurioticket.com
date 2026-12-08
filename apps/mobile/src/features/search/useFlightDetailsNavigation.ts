import { useCallback } from "react";
import type { JourneyObservedResult } from "../../../../../src/lib/search-journey";
import { journeyEvents } from "../privacy/journeyEvents";
import { useResultDetailsNavigation } from "./useResultDetailsNavigation";

type FlightDetailsActivity = {
  requestId?: string;
  offerId: string;
  provider?: string;
  observedResult?: JourneyObservedResult;
};

export function useFlightDetailsNavigation() {
  const navigation = useResultDetailsNavigation("flight-details", "flightDetailsOpeningId", "id");

  return useCallback((buildParams: () => Record<string, string>, activity: FlightDetailsActivity) => {
    const context = journeyEvents.captureContext();
    const requestId = journeyEvents.hasSearch(activity.requestId) ? activity.requestId : undefined;
    navigation.open(buildParams, result => {
      if (result !== activity.offerId) return;
      journeyEvents.flightDetailsOpened(requestId, activity.offerId, activity.provider, context, activity.observedResult);
    });
  }, [navigation]);
}
