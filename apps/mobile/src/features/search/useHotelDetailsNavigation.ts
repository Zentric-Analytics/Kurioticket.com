import { useCallback } from "react";
import type { JourneyObservedResult } from "../../../../../src/lib/search-journey";
import { journeyEvents } from "../privacy/journeyEvents";
import { useResultDetailsNavigation } from "./useResultDetailsNavigation";

type HotelDetailsActivity = {
  requestId?: string;
  sourcePage: "/hotel-results" | "/hotel-details";
  offerId: string;
  observedResult?: JourneyObservedResult;
};

export function useHotelDetailsNavigation() {
  const navigation = useResultDetailsNavigation("hotel-details", "hotelDetailsOpeningId", "result");

  return useCallback((buildParams: () => Record<string, string>, activity?: HotelDetailsActivity) => {
    if (!activity) {
      navigation.open(buildParams);
      return;
    }
    const context = journeyEvents.captureContext();
    const requestId = journeyEvents.hasSearch(activity.requestId) ? activity.requestId : undefined;
    navigation.open(buildParams, () => {
      journeyEvents.workflowDecision("RESULT_DETAILS_OPENED", requestId, activity.sourcePage, {
        offerId: activity.offerId,
        ...(activity.observedResult ? { observedResult: activity.observedResult } : {}),
      }, context);
    });
  }, [navigation]);
}
