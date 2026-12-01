import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { HotelResult } from "../../api/travelApi";
import type { ExchangeRates } from "../currency/displayCurrency";
import { buildHotelFilterOptions, createHotelFilterOptionsWork, type HotelFilterOptions, type HotelFilterOptionsWork } from "./hotelFilters";
import { runHotelFilterOptionsWork, type HotelWorkMetrics, type HotelWorkObservation, type HotelWorkScheduler } from "./hotelFilterOptionsWorkRunner";

type Inputs = {
  hotels: readonly HotelResult[];
  destination: string;
  rates: ExchangeRates;
  /** Includes the actual attempt/retry, not just equal search criteria. */
  attempt: string;
  cooperative: boolean;
  foreground: boolean;
};
type Owner = { hotels: readonly HotelResult[]; destination: string; rates: ExchangeRates; attempt: string; locale: string; retry: number };
type OwnedState = { owner: Owner; status: "ready"; options: HotelFilterOptions; metrics: HotelWorkMetrics }
  | { owner: Owner; status: "error" } | null;
export type HotelOptionsReadiness = { status: "ready"; options: HotelFilterOptions; metrics: HotelWorkMetrics | null }
  | { status: "pending" | "error"; options: null; metrics: null };
export type HotelOptionsWorkObservation = HotelWorkObservation & Readonly<{
  jobOrdinal: number; inputCount: number;
  failureReason: "locale-unavailable" | "work-construction" | "runner" | null;
  cancellationReason: "inputs-superseded" | "background" | "disabled" | "unmount" | "owner-cleanup" | null;
}>;
type Services = {
  observe?: (event: HotelOptionsWorkObservation) => void;
  schedule?: HotelWorkScheduler;
  now?: () => number;
  createWork?: typeof createHotelFilterOptionsWork;
  buildSync?: typeof buildHotelFilterOptions;
};
const defaultServices: Services = {};
function currentLocale() {
  try { return Intl.Collator().resolvedOptions().locale; }
  catch { return ""; }
}

/** Local presentation work only. This hook never reads/writes sessions or calls a supplier. */
export function useHotelFilterOptions(input: Inputs, services: Services = defaultServices): HotelOptionsReadiness & { retry: () => void; generation: object } {
  const [retrySequence, setRetrySequence] = useState(0);
  const [state, setState] = useState<OwnedState>(null);
  // Capture one locale for all text/collation operations across timer turns.
  const locale = currentLocale();
  const owner = useMemo<Owner>(() => ({ hotels: input.hotels, destination: input.destination, rates: input.rates,
    attempt: input.attempt, locale, retry: retrySequence }),
  [input.hotels, input.destination, input.rates, input.attempt, locale, retrySequence]);
  const synchronous = useMemo(() => input.cooperative ? null : (services.buildSync ?? buildHotelFilterOptions)(input.hotels, input.destination, input.rates),
    [input.cooperative, input.hotels, input.destination, input.rates, services.buildSync]);
  const observer = useRef(services.observe);
  const jobOrdinal = useRef(0);
  const pendingTerminal = useRef<{ owner: Owner; event: HotelOptionsWorkObservation; publish: NonNullable<Services["observe"]> } | null>(null);
  function flushTerminal(reason: NonNullable<HotelOptionsWorkObservation["cancellationReason"]>) {
    const pending = pendingTerminal.current; pendingTerminal.current = null;
    if (!pending) return;
    try { pending.publish(Object.freeze({ ...pending.event, cancellationReason: reason })); }
    catch { /* Diagnostic consumers cannot affect committed work. */ }
  }
  // Effect cleanup precedes the next committed setup. Hold only the cancelled
  // terminal until that setup can classify the new committed inputs; never
  // mutate ownership during render or retain an inventory in a diagnostic log.
  useLayoutEffect(() => {
    const pending = pendingTerminal.current;
    if (pending) flushTerminal(!input.cooperative ? "disabled" : !input.foreground ? "background"
      : pending.owner !== owner ? "inputs-superseded" : "owner-cleanup");
    observer.current = services.observe;
  });
  const retry = useCallback(() => setRetrySequence(value => value + 1), []);

  useLayoutEffect(() => {
    setState(previous => !input.cooperative || previous?.owner !== owner ? null : previous);
    if (!input.cooperative || !input.foreground || (state?.owner === owner && state.status === "ready")) return;
    const ordinal = ++jobOrdinal.current;
    const publish = observer.current;
    const failInitialization = (failureReason: "locale-unavailable" | "work-construction") => {
      for (const phase of ["started", "terminal"] as const) {
        try { publish?.(Object.freeze({ phase, outcome: phase === "terminal" ? "failed" : null,
          slices: 0, units: 0, callbackPending: false, maximumSliceMs: null, computationMs: null,
          schedulerWaitMs: null, maximumSchedulerWaitMs: null, timingValid: null,
          jobOrdinal: ordinal, inputCount: owner.hotels.length, cancellationReason: null, failureReason })); }
        catch { /* Initialization diagnostics are optional too. */ }
      }
      setState({ owner, status: "error" });
    };
    if (!owner.locale) { failInitialization("locale-unavailable"); return; }
    let current = true;
    let work: HotelFilterOptionsWork;
    try { work = (services.createWork ?? createHotelFilterOptionsWork)(owner.hotels, owner.destination, owner.rates, owner.locale); }
    catch { failInitialization("work-construction"); return; }
    const observe = publish ? (snapshot: HotelWorkObservation) => {
      const event: HotelOptionsWorkObservation = Object.freeze({ ...snapshot, jobOrdinal: ordinal, inputCount: owner.hotels.length,
        cancellationReason: null, failureReason: snapshot.outcome === "failed" ? "runner" : null });
      if (snapshot.phase === "terminal" && snapshot.outcome === "cancelled") {
        pendingTerminal.current = { owner, event, publish };
      } else {
        try { publish(event); } catch { /* Observer isolation also covers hook metadata. */ }
      }
    } : undefined;
    const cancel = runHotelFilterOptionsWork({ work, observe, isCurrent: () => current, schedule: services.schedule, now: services.now,
      onComplete(options, metrics) { if (current) setState({ owner, status: "ready", options, metrics }); },
      onError() { if (current) setState({ owner, status: "error" }); },
    });
    return () => { current = false; cancel(); };
    // Completed matching state is deliberately not a dependency: completion must
    // not start another job. A foreground transition sees the latest state.
  }, [owner, input.cooperative, input.foreground, services.createWork, services.schedule, services.now]);

  // Declared after the job effect so unmount cleanup sees its terminal.
  useLayoutEffect(() => () => flushTerminal("unmount"), []);

  if (!input.cooperative) return { status: "ready", options: synchronous!, metrics: null, retry, generation: owner };
  // Render-time ownership gating is necessary before layout/effect cleanup.
  if (state?.owner !== owner) return { status: "pending", options: null, metrics: null, retry, generation: owner };
  if (state.status === "error") return { status: "error", options: null, metrics: null, retry, generation: owner };
  return { status: "ready", options: state.options, metrics: state.metrics, retry, generation: owner };
}
