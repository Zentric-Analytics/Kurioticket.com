import { useEffect, useMemo, useState } from "react";
import { AppState, Platform } from "react-native";
import * as Updates from "expo-updates";
import { getMobileConfig } from "../../api/mobileApi";
import { getApiBaseUrl } from "../../config/apiUrl";
import { getRuntimeEnvironment } from "../../config/environment";
import { cooperativeHotelOptionsEnabled, cooperativeHotelPresentationEnabled, eligibleHotelOptionsRollout } from "./hotelOptionsRollout";

// Coalesce an unfinished config read across lifecycle remounts (including
// StrictMode). No policy value is cached and only the exact staging context calls it.
type ConfigResult = Awaited<ReturnType<typeof getMobileConfig>> | null;
let configurationRead: { result: Promise<ConfigResult> } | null = null;
function readConfiguration() {
  if (!configurationRead) {
    let settled = false;
    let complete!: (value: ConfigResult) => void;
    const result = new Promise<ConfigResult>(resolve => { complete = resolve; });
    const finish = (value: ConfigResult) => { if (!settled) { settled = true; complete(value); } };
    // Logical policy expiry is independent of fetch/body honoring AbortSignal.
    // Keep sharing a timed-out unfinished transport rather than accumulating
    // more hung requests. Its late response cannot re-enable the experiment.
    const timeout = setTimeout(() => finish(null), 8_000);
    const pending = Promise.resolve().then(() => getMobileConfig()).catch(() => null);
    const owned = { result };
    configurationRead = owned;
    void pending.then(value => {
      clearTimeout(timeout);
      // Release before resolving observers: a superseded foreground observer
      // must begin a fresh read instead of sharing this already-resolved reply.
      if (configurationRead === owned) configurationRead = null;
      finish(value);
    });
  }
  return configurationRead.result;
}

export function useHotelOptionsRollout(hotelResults: boolean) {
  const context = useMemo(() => {
    try {
      const environment = getRuntimeEnvironment(), api = getApiBaseUrl();
      return { platform: Platform.OS, variant: environment.variant, channel: Updates.channel ?? "", apiBaseUrl: api.ok ? api.baseUrl : "" };
    } catch { return { platform: Platform.OS, variant: "", channel: "", apiBaseUrl: "" }; }
  }, []);
  const eligible = hotelResults && eligibleHotelOptionsRollout(context);
  const [enabled, setEnabled] = useState(false);
  const [presentationEnabled, setPresentationEnabled] = useState(false);
  const [foreground, setForeground] = useState(AppState.currentState === "active");
  useEffect(() => {
    if (!eligible) { setEnabled(false); setPresentationEnabled(false); return; }
    let mounted = true, active = AppState.currentState === "active", sequence = 0, inFlight = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setForeground(active);
    async function refresh() {
      if (!mounted || !active || inFlight) return;
      clearTimeout(timer);
      const ownSequence = ++sequence;
      inFlight = true;
      const response = await readConfiguration();
      inFlight = false;
      if (!mounted || !active) return;
      if (ownSequence !== sequence) { void refresh(); return; }
      setEnabled(Boolean(response?.ok && cooperativeHotelOptionsEnabled(context, response.data.data)));
      setPresentationEnabled(Boolean(response?.ok && cooperativeHotelPresentationEnabled(context, response.data.data)));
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
  return { enabled: eligible && enabled, presentationEnabled: eligible && presentationEnabled, foreground };
}
