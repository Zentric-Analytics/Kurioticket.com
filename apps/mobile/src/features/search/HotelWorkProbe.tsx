import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Platform, Pressable, Text, View } from "react-native";
import * as Updates from "expo-updates";
import { getRuntimeEnvironment } from "../../config/environment";
import { travelApi } from "../../api/travelApi";
import { readSession, subscribeSession } from "../../storage/sessionStorage";
import { getSessionRevision } from "../../storage/sessionEvents";
import { hotelWorkFixture } from "./hotelFilterWork.fixture";
import { useHotelFilterOptions, type HotelOptionsWorkObservation } from "./useHotelFilterOptions";
import { useHotelPresentation } from "./useHotelPresentation";
import { emptyHotelFilters } from "./hotelFilters";
import { createHotelFilterTextLookup } from "./hotelFilterTextLookup";
import { createHotelWorkProbeController, type HotelProbeState } from "./hotelWorkProbeController";

export function isHotelWorkProbeEnvironment() {
  try {
    const environment = getRuntimeEnvironment();
    return Platform.OS === "android" && Updates.channel === "preview" && environment.variant === "preview"
      && environment.channel === "preview" && environment.apiBaseUrl === "https://staging.kurioticket.com";
  } catch { return false; }
}

function freezeFixture<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeFixture(child);
    Object.freeze(value);
  }
  return value;
}

type ProbeObservation = HotelOptionsWorkObservation & { workKind: "options" | "presentation" };
const EMPTY_PROBE_ROWS: ReturnType<typeof hotelWorkFixture> = [];

/** Fixed target-runtime differential, part of synthetic setup, not slice timing. */
function nativeTextParity() {
  try {
    const samples = ["District 3710, Paris", "Independent Room 10204", "INN WI-FI", "Free Wi-Fi", "I i İ ı",
      "I\u0301 J\u0301 I\u0307", "ΟΣ Σẞ", "District Montréal", "A\u00a0B—C", "  Room\tOnly  "];
    for (const locale of [undefined, "en-US", "tr", "az", "lt"]) {
      const lookup = createHotelFilterTextLookup(locale, true);
      lookup.lower("Warmup");
      for (const value of samples) {
        const expected = locale === undefined ? value.toLocaleLowerCase() : value.toLocaleLowerCase(locale);
        if (lookup.lower(value) !== expected) return false;
      }
      lookup.clear();
      for (const value of samples) {
        const expected = locale === undefined ? value.toLocaleLowerCase() : value.toLocaleLowerCase(locale);
        if (lookup.lower(value) !== expected) return false;
      }
    }
    return true;
  } catch { return false; }
}

function ProbeWork({ run, supersede, observe, complete }: {
  run: HotelProbeState;
  supersede: boolean;
  observe: (runId: number, event: ProbeObservation) => void;
  complete: (id: number, success: boolean) => void;
}) {
  // Synthetic offers never enter a result screen, search cache or API.
  const [count, setCount] = useState<3710 | 10204>(supersede ? 3710 : run.count);
  // Fixture construction/freezing is setup, outside the measured work slices.
  const hotels = useMemo(() => freezeFixture(hotelWorkFixture(count, run.count === 10204)), [count, run.count]);
  const textParity = useMemo(() => run.count !== 10204 || nativeTextParity(), [run.count]);
  const rates = useMemo(() => Object.freeze({ USD: 1, EUR: 0.8 }), []);
  const filters = useMemo(() => ({ ...emptyHotelFilters(), facilities: ["pool"] }), []);
  const observeJob = useCallback((event: HotelOptionsWorkObservation) => {
    observe(run.runId, { ...event, workKind: "options" });
    // One fixed continuation transition exercises the same committed-owner
    // cancellation as initial inventory being replaced by final inventory.
    if (supersede && event.phase === "progress" && event.inputCount === 3710 && event.slices === 8) setCount(10204);
  }, [run.runId, supersede, observe]);
  const result = useHotelFilterOptions({ hotels: textParity ? hotels : EMPTY_PROBE_ROWS, destination: "Paris", rates, attempt: `offline-probe:${run.runId}`,
    cooperative: true, foreground: true }, { observe: observeJob });
  const observePresentation = useCallback((event: HotelOptionsWorkObservation) => {
    observe(run.runId, { ...event, workKind: "presentation" });
  }, [run.runId, observe]);
  const presentation = useHotelPresentation({ hotels, filters, rates, sort: "cheapest", currency: "USD", visibleLimit: 24,
    attempt: `offline-probe:${run.runId}`, enabled: textParity && run.count === 10204 && count === 10204, foreground: true }, { observe: observePresentation });
  useEffect(() => {
    if (!textParity || result.status === "error" || presentation.status === "error") complete(run.runId, false);
    else if (result.status === "ready" && count === run.count) {
      if (run.count === 3710) complete(run.runId, true);
      else if (presentation.status === "ready") {
        const value = presentation.snapshot?.value;
        complete(run.runId, value?.filtered.length === 5102 && value.sorted.length === 5102 && value.prices.size === 24);
      }
    }
  }, [textParity, result.status, presentation.status, presentation.snapshot, run.runId, run.count, count, complete]);
  return null;
}

/** Parent requires a server-returned ADMIN profile; every Run checks again. */
export function HotelWorkProbe({ expectedUserId }: { expectedUserId: string }) {
  return isHotelWorkProbeEnvironment() ? <PrivateHotelWorkProbe expectedUserId={expectedUserId} /> : null;
}

function PrivateHotelWorkProbe({ expectedUserId }: { expectedUserId: string }) {
  const [state, setState] = useState<HotelProbeState>({ phase: "idle", runId: 0, count: 3710 });
  const [events, setEvents] = useState<readonly ProbeObservation[]>([]);
  const [capped, setCapped] = useState(false);
  const [supersede, setSupersede] = useState(false);
  const mounted = useRef(false);
  const busy = useRef(false);
  const controller = useRef<ReturnType<typeof createHotelWorkProbeController> | null>(null);
  const budget = useRef({ runId: 0, ordinary: 0, terminals: new Set<string>(), jobs: new Set<string>() });
  useEffect(() => {
    mounted.current = true;
    const owned = createHotelWorkProbeController({ eligible: isHotelWorkProbeEnvironment,
      foreground: () => AppState.currentState === "active", revision: getSessionRevision,
      readOwner: async () => { const session = await readSession(); return session?.user.id === expectedUserId ? { id: session.user.id, token: session.token } : null; },
      authorize: async (owner, signal) => {
        const session = await readSession();
        if (!session || session.user.id !== owner.id || session.token !== owner.token) throw new Error("Account changed");
        return travelApi.hotelWorkProbeAccess(session, signal);
      },
      now: () => performance.now(),
      schedule: (callback, delay) => { const timer = setTimeout(callback, delay); return () => clearTimeout(timer); },
      publish: next => {
        busy.current = next.phase === "authorizing" || next.phase === "running";
        if (next.phase === "authorizing") {
          budget.current = { runId: next.runId, ordinary: 0, terminals: new Set(), jobs: new Set() };
          if (mounted.current) { setEvents([]); setCapped(false); }
        }
        if (mounted.current) setState(next);
      },
    });
    controller.current = owned;
    const stopSession = subscribeSession(() => owned.cancel("account-changed"));
    const subscription = AppState.addEventListener("change", next => { if (next !== "active") owned.cancel("background"); });
    return () => {
      mounted.current = false; controller.current = null;
      owned.dispose(); stopSession(); subscription.remove();
    };
  }, [expectedUserId]);
  const observe = useCallback((runId: number, event: ProbeObservation) => {
    const owned = budget.current;
    if (owned.runId !== runId) return;
    const key = `${event.workKind}:${event.jobOrdinal}`;
    if (!owned.jobs.has(key)) {
      if (owned.jobs.size >= 4) { if (mounted.current) setCapped(true); return; }
      owned.jobs.add(key);
    }
    if (event.phase === "terminal") {
      if (owned.terminals.has(key)) return;
      owned.terminals.add(key);
    } else {
      if (owned.ordinary >= 28) { if (mounted.current) setCapped(true); return; }
      owned.ordinary++;
    }
    // Fixed scalar schema; no account IDs, queries, hotel IDs or URLs.
    console.info("[search:hotel-work-probe]", JSON.stringify({ version: 1, synthetic: true, runOrdinal: runId, ...event }));
    if (mounted.current) setEvents(previous => [...previous, event]);
  }, []);
  const complete = useCallback((id: number, success: boolean) => controller.current?.complete(id, success), []);
  const start = (count: 3710 | 10204, continuation = false) => {
    if (busy.current || !controller.current) return;
    setSupersede(continuation);
    void controller.current.start(count);
  };
  if (!isHotelWorkProbeEnvironment()) return null;
  const running = state.phase === "authorizing" || state.phase === "running";
  const last = events.at(-1);
  return <View style={{ padding: 16, gap: 10 }}>
    <Text style={{ fontWeight: "700" }}>Admin: offline hotel work probe</Text>
    <Text>Synthetic data only. No supplier search or booking. Maximum 60 seconds; a stalled JS thread can delay the watchdog.</Text>
    <Text>{state.phase}{state.outcome ? `: ${state.outcome}` : ""}</Text>
    <Pressable accessibilityRole="button" disabled={running} onPress={() => start(3710)}><Text>Run 3,710 synthetic offers</Text></Pressable>
    <Pressable accessibilityRole="button" disabled={running} onPress={() => start(10204)}><Text>Run 10,204 synthetic offers</Text></Pressable>
    <Pressable accessibilityRole="button" disabled={running} onPress={() => start(10204, true)}><Text>Run staged 3,710 to 10,204 offers</Text></Pressable>
    {running ? <Pressable accessibilityRole="button" onPress={() => controller.current?.cancel()}><Text>Cancel probe</Text></Pressable> : null}
    {last ? <Text selectable>{JSON.stringify(last)}</Text> : null}
    {capped ? <Text>Diagnostic event limit reached; work execution is unchanged.</Text> : null}
    {state.phase === "running" ? <ProbeWork key={state.runId} run={state} supersede={supersede} observe={observe} complete={complete} /> : null}
  </View>;
}
