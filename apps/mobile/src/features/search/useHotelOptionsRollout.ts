import { useEffect, useMemo, useState } from "react";
import { AppState, Platform } from "react-native";
import * as Updates from "expo-updates";
import { getMobileConfig } from "../../api/mobileApi";
import { getApiBaseUrl } from "../../config/apiUrl";
import { getRuntimeEnvironment } from "../../config/environment";
import { cooperativeHotelOptionsEnabled, eligibleHotelOptionsRollout } from "./hotelOptionsRollout";

export function useHotelOptionsRollout(hotelResults: boolean) {
  const context = useMemo(() => {
    try {
      const environment = getRuntimeEnvironment(), api = getApiBaseUrl();
      return { platform: Platform.OS, variant: environment.variant, channel: Updates.channel ?? "", apiBaseUrl: api.ok ? api.baseUrl : "" };
    } catch { return { platform: Platform.OS, variant: "", channel: "", apiBaseUrl: "" }; }
  }, []);
  const eligible = hotelResults && eligibleHotelOptionsRollout(context);
  const [enabled, setEnabled] = useState(false);
  const [foreground, setForeground] = useState(AppState.currentState === "active");
  useEffect(() => {
    if (!eligible) { setEnabled(false); return; }
    let mounted = true, active = AppState.currentState === "active", sequence = 0, inFlight = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setForeground(active);
    async function refresh() {
      if (!mounted || !active || inFlight) return;
      clearTimeout(timer);
      const ownSequence = ++sequence;
      inFlight = true;
      const response = await getMobileConfig().catch(() => null);
      inFlight = false;
      if (!mounted || !active) return;
      if (ownSequence !== sequence) { void refresh(); return; }
      setEnabled(Boolean(response?.ok && cooperativeHotelOptionsEnabled(context, response.data.data)));
      // Presentation kill switch is refreshed while this screen is active.
      // This is configuration traffic only, never another supplier search.
      timer = setTimeout(() => { void refresh(); }, 60_000);
    }
    void refresh();
    const subscription = AppState.addEventListener("change", next => {
      const wasActive = active; active = next === "active"; setForeground(active);
      if (!active) { sequence++; clearTimeout(timer); }
      else if (!wasActive) void refresh();
    });
    return () => { mounted = false; sequence++; clearTimeout(timer); subscription.remove(); };
  }, [eligible, context]);
  return { enabled: eligible && enabled, foreground };
}
