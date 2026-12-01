import { AppState, Platform } from "react-native";
import { getApiBaseUrl } from "../config/apiUrl";
import { createNativeHotelPerformance } from "../../../../src/shared/search/nativeHotelPerformance";

/** Local observations only: this handle never contributes HTTP headers or payloads. */
export function nativeHotelPerformance(requestId: string | undefined, operation: "results" | "details" | "request", signal?: AbortSignal) {
  const base = getApiBaseUrl(Platform.OS, __DEV__);
  return createNativeHotelPerformance(requestId, {
    platform: Platform.OS, apiBaseUrl: base.ok ? base.baseUrl : "", operation,
    active: AppState.currentState === "active", signal,
    isActive: () => AppState.currentState === "active",
    subscribeInactive: callback => {
      const subscription = AppState.addEventListener("change", state => { if (state !== "active") callback(); });
      return () => subscription.remove();
    },
  });
}
