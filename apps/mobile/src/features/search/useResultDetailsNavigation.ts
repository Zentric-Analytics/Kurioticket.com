import { findFocusedRoute } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useNavigation, useNavigationContainerRef } from "expo-router";
import { useEffect, useMemo } from "react";
import { createResultDetailsNavigation } from "./resultDetailsNavigation";

type DetailsStack = NativeStackNavigationProp<{
  "hotel-details": Record<string, string>;
  "flight-details": Record<string, string>;
}>;
type FocusedRoute = {
  key?: string;
  name: string;
  params?: object;
};

export function useResultDetailsNavigation(
  routeName: "hotel-details" | "flight-details",
  openingParam: "hotelDetailsOpeningId" | "flightDetailsOpeningId",
  resultParam: "result" | "id",
) {
  const sourceNavigation = useNavigation<DetailsStack>();
  const root = useNavigationContainerRef();
  const navigation = useMemo(() => {
    const detailsRoute = (route: FocusedRoute | undefined) => {
      if (!route?.key) return;
      const params = route.params as Record<string, unknown> | undefined;
      return { key: route.key, name: route.name, openingId: params?.[openingParam], result: params?.[resultParam] };
    };
    return createResultDetailsNavigation({
      isFocused: () => sourceNavigation.isFocused(),
      currentRoute: () => root.isReady() ? detailsRoute(root.getCurrentRoute()) : undefined,
      listen: observe => root.addListener("state", ({ data }) => {
        observe(detailsRoute(data.state && findFocusedRoute(data.state)));
      }),
      push: (params, sourceKey) => {
        const stack = sourceNavigation.getState();
        if (stack?.type !== "stack" || stack.routes[stack.index]?.key !== sourceKey
          || !stack.routeNames.includes(routeName) || !sourceNavigation.isFocused()) return;

        // These destinations are static siblings. A direct stack push reduces
        // synchronously, while its publication can still happen later.
        const routeParams = { ...params };
        delete routeParams.screen; // Expo's URL-to-action conversion omits this reserved routing param.
        sourceNavigation.push(routeName, routeParams);
        const accepted = sourceNavigation.getState();
        return detailsRoute(accepted?.routes[accepted.index]);
      },
    }, routeName, openingParam, resultParam);
  }, [root, sourceNavigation, routeName, openingParam, resultParam]);
  useEffect(() => navigation.cancel, [navigation]);
  return navigation;
}
