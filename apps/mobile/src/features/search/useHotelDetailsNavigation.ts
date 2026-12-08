import { findFocusedRoute } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useNavigation, useNavigationContainerRef } from "expo-router";
import { useCallback, useEffect, useMemo } from "react";
import type { JourneyObservedResult } from "../../../../../src/lib/search-journey";
import { journeyEvents } from "../privacy/journeyEvents";
import { createHotelDetailsNavigation, type HotelDetailsRoute } from "./hotelDetailsNavigation";

type HotelDetailsActivity = {
  requestId?: string;
  sourcePage: "/hotel-results" | "/hotel-details";
  offerId: string;
  observedResult?: JourneyObservedResult;
};

type HotelStack = NativeStackNavigationProp<{
  "hotel-results": Record<string, string> | undefined;
  "hotel-details": Record<string, string>;
}>;

type FocusedRoute = {
  key?: string;
  name: string;
  params?: { hotelDetailsOpeningId?: unknown; result?: unknown };
};

function hotelDetailsRoute(route: FocusedRoute | undefined): HotelDetailsRoute | undefined {
  if (!route?.key) return;
  return { key: route.key, name: route.name, openingId: route.params?.hotelDetailsOpeningId, result: route.params?.result };
}

export function useHotelDetailsNavigation() {
  const sourceNavigation = useNavigation<HotelStack>();
  const root = useNavigationContainerRef();
  const navigation = useMemo(() => createHotelDetailsNavigation({
    isFocused: () => sourceNavigation.isFocused(),
    currentRoute: () => root.isReady() ? hotelDetailsRoute(root.getCurrentRoute()) : undefined,
    listen: observe => root.addListener("state", ({ data }) => {
      observe(hotelDetailsRoute(data.state && findFocusedRoute(data.state)));
    }),
    push: (params, sourceKey) => {
      const stack = sourceNavigation.getState();
      if (stack?.type !== "stack" || stack.routes[stack.index]?.key !== sourceKey
        || !stack.routeNames.includes("hotel-details") || !sourceNavigation.isFocused()) return;

      // Hotel Details is a static sibling in the app stack. Its direct push
      // reduces synchronously, unlike the queued Expo Router URL push.
      const routeParams = { ...params };
      delete routeParams.screen; // Expo's URL-to-action conversion omits this reserved routing param.
      sourceNavigation.push("hotel-details", routeParams);
      const accepted = sourceNavigation.getState();
      return hotelDetailsRoute(accepted?.routes[accepted.index]);
    },
  }), [root, sourceNavigation]);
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
