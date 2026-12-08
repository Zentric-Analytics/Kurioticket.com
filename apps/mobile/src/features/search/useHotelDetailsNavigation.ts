import { router, useNavigation, useNavigationContainerRef } from "expo-router";
import { useCallback, useEffect, useMemo } from "react";
import type { JourneyObservedResult } from "../../../../../src/lib/search-journey";
import { journeyEvents } from "../privacy/journeyEvents";
import { createHotelDetailsNavigation } from "./hotelDetailsNavigation";

type HotelDetailsActivity = {
  requestId?: string;
  sourcePage: "/hotel-results" | "/hotel-details";
  offerId: string;
  observedResult?: JourneyObservedResult;
};

type FocusedRoute = {
  key: string;
  name: string;
  params?: { hotelDetailsOpeningId?: unknown; result?: unknown };
};

export function useHotelDetailsNavigation() {
  const source = useNavigation();
  const root = useNavigationContainerRef();
  const navigation = useMemo(() => createHotelDetailsNavigation({
    isFocused: () => source.isFocused(),
    currentRoute: () => {
      if (!root.isReady()) return;
      const route = root.getCurrentRoute() as FocusedRoute | undefined;
      if (!route) return;
      return { key: route.key, name: route.name, openingId: route.params?.hotelDetailsOpeningId, result: route.params?.result };
    },
    listen: observe => root.addListener("state", observe),
    push: params => router.push({ pathname: "/hotel-details", params }),
  }), [root, source]);
  useEffect(() => navigation.cancel, [navigation]);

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
