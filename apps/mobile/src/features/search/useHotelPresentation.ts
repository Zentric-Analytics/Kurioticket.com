import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createHotelPresentationWork, createHotelPriceProjectionWork, type HotelPresentationInput, type HotelPresentationResult } from "./hotelPresentationWork";
import { runHotelWork, type HotelWorkMetrics, type HotelWorkObservation, type HotelWorkScheduler } from "./hotelFilterOptionsWorkRunner";
import type { HotelOptionsWorkObservation } from "./useHotelFilterOptions";

type Input = HotelPresentationInput & { enabled: boolean; foreground: boolean; attempt: string };
type Owner = HotelPresentationInput & { attempt: string; retry: number };
type Snapshot = { owner: Owner; value: HotelPresentationResult; metrics: HotelWorkMetrics };
type State = { owner: Owner; status: "ready"; snapshot: Snapshot } | { owner: Owner; status: "error" } | null;
export type HotelPresentationObservation = HotelOptionsWorkObservation;
type Services = {
  createWork?: typeof createHotelPresentationWork;
  createPriceWork?: typeof createHotelPriceProjectionWork;
  schedule?: HotelWorkScheduler;
  now?: () => number;
  observe?: (event: HotelPresentationObservation) => void;
};

/** One coherent local presentation. No supplier/session work or cross-search retention. */
export function useHotelPresentation(input: Input, services: Services = {}) {
  const [retrySequence, setRetrySequence] = useState(0);
  const [state, setState] = useState<State>(null);
  const [retained, setRetained] = useState<Snapshot | null>(null);
  const observer = useRef(services.observe);
  const ordinal = useRef(0);
  const pendingTerminal = useRef<{ owner: Owner; event: HotelPresentationObservation; publish: NonNullable<Services["observe"]> } | null>(null);
  function flushTerminal(reason: NonNullable<HotelPresentationObservation["cancellationReason"]>) {
    const pending = pendingTerminal.current; pendingTerminal.current = null;
    if (pending) { try { pending.publish(Object.freeze({ ...pending.event, cancellationReason: reason })); } catch { /* Observer isolation. */ } }
  }
  const owner = useMemo<Owner>(() => ({ hotels: input.hotels, filters: input.filters, sort: input.sort,
    rates: input.rates, currency: input.currency, visibleLimit: input.visibleLimit, attempt: input.attempt, retry: retrySequence }),
  [input.hotels, input.filters, input.sort, input.rates, input.currency, input.visibleLimit, input.attempt, retrySequence]);
  useLayoutEffect(() => {
    const pending = pendingTerminal.current;
    if (pending) flushTerminal(!input.enabled ? "disabled" : !input.foreground ? "background"
      : pending.owner !== owner ? "inputs-superseded" : "owner-cleanup");
    observer.current = services.observe;
  });
  useLayoutEffect(() => {
    if (!input.enabled) { setRetained(null); setState(null); return; }
    if (retained?.owner.attempt !== owner.attempt) setRetained(null);
    if (!input.foreground || (state?.owner === owner && state.status === "ready")) return;
    let current = true;
    const jobOrdinal = ++ordinal.current;
    const publish = observer.current;
    const observe = publish ? (event: HotelWorkObservation) => {
      const snapshot: HotelPresentationObservation = Object.freeze({ ...event, jobOrdinal, inputCount: owner.hotels.length,
        failureReason: event.outcome === "failed" ? "runner" : null, cancellationReason: null });
      if (event.phase === "terminal" && event.outcome === "cancelled") pendingTerminal.current = { owner, event: snapshot, publish };
      else { try { publish(snapshot); } catch { /* Observation never controls work. */ } }
    } : undefined;
    let work: ReturnType<typeof createHotelPresentationWork>;
    try {
      const previous = retained;
      // Immutable base ownership matches the screen's former memo dependencies.
      // Currency/reveal changes reuse rows only inside this exact base generation.
      const reusable = previous && previous.owner.attempt === owner.attempt && previous.owner.hotels === owner.hotels
        && previous.owner.filters === owner.filters && previous.owner.sort === owner.sort && previous.owner.rates === owner.rates;
      work = reusable ? (services.createPriceWork ?? createHotelPriceProjectionWork)(owner, previous.value)
        : (services.createWork ?? createHotelPresentationWork)(owner);
    }
    catch {
      if (publish) {
        const event: HotelPresentationObservation = { phase: "terminal", outcome: "failed", jobOrdinal, inputCount: owner.hotels.length,
          failureReason: "work-construction", cancellationReason: null, slices: 0, units: 0, callbackPending: false,
          maximumSliceMs: null, computationMs: null, schedulerWaitMs: null, maximumSchedulerWaitMs: null, timingValid: null };
        try { publish(Object.freeze(event)); } catch { /* Observer isolation. */ }
      }
      setState({ owner, status: "error" }); return;
    }
    const cancel = runHotelWork({ work, isCurrent: () => current, schedule: services.schedule, now: services.now,
      observe,
      onComplete(value, metrics) {
        if (!current) return;
        const snapshot = { owner, value, metrics };
        setRetained(snapshot);
        setState({ owner, status: "ready", snapshot });
      },
      onError() { if (current) setState({ owner, status: "error" }); },
    });
    return () => { current = false; cancel(); };
    // Completion/retention is deliberately not a dependency: it must not restart
    // the same owner. Every owner/foreground transition sees the current state.
  }, [owner, input.enabled, input.foreground, services.createWork, services.createPriceWork, services.schedule, services.now]);
  useLayoutEffect(() => () => flushTerminal("unmount"), []);
  const retry = useCallback(() => setRetrySequence(sequence => sequence + 1), []);
  const committed = input.enabled && state?.owner === owner && state.status === "ready" ? state.snapshot : null;
  const ready = committed !== null;
  const previous = retained?.owner.attempt === owner.attempt ? retained : null;
  return {
    status: !input.enabled ? "idle" as const : ready ? "ready" as const
      : state?.owner === owner && state.status === "error" ? "error" as const : "pending" as const,
    snapshot: input.enabled ? committed ?? previous : null,
    retry,
    generation: owner,
  };
}
