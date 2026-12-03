import type { HotelFilterOptions } from "./hotelFilters";

export type HotelYieldingWork<T> = {
  step: (maximumUnits: number) => { done: false } | { done: true; value: T };
  dispose: () => void;
};

export type HotelWorkScheduler = (callback: () => void) => () => void;
export type HotelWorkObservation = Readonly<{
  phase: "started" | "scheduled" | "executed" | "progress" | "terminal";
  outcome: "complete" | "cancelled" | "failed" | null;
  slices: number; units: number; callbackPending: boolean;
  maximumSliceMs: number | null; computationMs: number | null;
  schedulerWaitMs: number | null; maximumSchedulerWaitMs: number | null; timingValid: boolean | null;
}>;
export type HotelWorkMetrics = { slices: number; units: number; maximumSliceMs: number | null; computationMs: number | null };

/** A timer turn yields to the host; promises/setImmediate are deliberately not used. */
export const scheduleHotelWork: HotelWorkScheduler = callback => {
  const timer = setTimeout(callback, 0);
  return () => clearTimeout(timer);
};

/** Owns one asynchronous callback and releases work on completion, failure or cancellation. */
export function runHotelWork<T>(input: {
  work: HotelYieldingWork<T>;
  isCurrent: () => boolean;
  onComplete: (value: T, metrics: HotelWorkMetrics) => void;
  onError: () => void;
  observe?: (snapshot: HotelWorkObservation) => void;
  schedule?: HotelWorkScheduler;
  now?: () => number;
}) {
  const schedule = input.schedule ?? scheduleHotelWork;
  const clock = input.now ?? (() => performance.now());
  let work: HotelYieldingWork<T> | null = input.work;
  let cancelScheduled: (() => void) | null = null;
  let cancelled = false;
  const metrics: HotelWorkMetrics = { slices: 0, units: 0, maximumSliceMs: null, computationMs: null };
  let clockReliable = true;
  let previousReading: number | null = null;
  const now = () => {
    try {
      const value = clock();
      if (Number.isFinite(value)) {
        if (previousReading !== null && value < previousReading) clockReliable = false;
        previousReading = value; return value;
      }
    }
    catch { /* Work caps still guarantee finite turns. */ }
    clockReliable = false; return null;
  };
  let queuedAt: number | null = null;
  let schedulerWaitMs: number | null = null;
  let maximumSchedulerWaitMs: number | null = null;
  let terminal = false;
  function observe(phase: HotelWorkObservation["phase"], outcome: HotelWorkObservation["outcome"] = null) {
    // Fixed milestones bound each job to seven observations including its
    // terminal. No inventory, owner references or identifiers leave this runner.
    try { input.observe?.(Object.freeze({ phase, outcome, ...metrics,
      maximumSliceMs: clockReliable ? metrics.maximumSliceMs : null,
      computationMs: clockReliable ? metrics.computationMs : null,
      schedulerWaitMs: clockReliable ? schedulerWaitMs : null,
      maximumSchedulerWaitMs: clockReliable ? maximumSchedulerWaitMs : null,
      timingValid: !clockReliable ? false : previousReading === null ? null : true,
      callbackPending: cancelScheduled !== null })); }
    catch { /* Diagnostics never control work or error handling. */ }
  }
  function finish(outcome: NonNullable<HotelWorkObservation["outcome"]>) {
    if (terminal) return;
    terminal = true;
    observe("terminal", outcome);
    release();
  }
  function cancel() { finish("cancelled"); }
  function release() {
    cancelled = true;
    const scheduled = cancelScheduled; cancelScheduled = null;
    const owned = work; work = null;
    // Cleanup remains complete if a host cancellation adapter fails. Delayed
    // callbacks still see cancelled=true and cannot touch the released work.
    try { scheduled?.(); } catch { /* Local scheduler cleanup is best-effort. */ }
    try { owned?.dispose(); } catch { /* Never throw from lifecycle cleanup. */ }
  }
  function current() { try { return !cancelled && input.isCurrent(); } catch { return false; } }
  function enqueue() {
    // No extra clock read when diagnostics are absent. The queue interval ends
    // at the existing slice-start reading, before calculation begins.
    queuedAt = input.observe ? now() : null;
    cancelScheduled = schedule(tick);
    if (metrics.slices === 0) observe("scheduled");
  }
  function tick() {
    cancelScheduled = null;
    try {
      if (!current() || !work) { cancel(); return; }
      const started = now();
      if (input.observe && clockReliable && queuedAt !== null && started !== null) {
        const waited = started - queuedAt;
        schedulerWaitMs = (schedulerWaitMs ?? 0) + waited;
        maximumSchedulerWaitMs = Math.max(maximumSchedulerWaitMs ?? 0, waited);
      }
      queuedAt = null;
      let last = started;
      metrics.slices++;
      if (metrics.slices === 1) observe("executed");
      let result: { value: T } | undefined;
      // Work-unit cap guarantees a finite turn even if a clock is unavailable,
      // frozen or moves backwards. One string operation is not a real-time bound.
      for (let unit = 0; unit < 2048; unit++) {
        if (!current()) { cancel(); return; }
        const next = work.step(1); metrics.units++;
        if (next.done) { result = { value: next.value }; break; }
        last = now();
        if (started !== null && last !== null && last < started) clockReliable = false;
        if (started !== null && last !== null && last >= started && last - started >= 8) break;
      }
      const ended = now();
      if (started !== null && ended !== null && ended < started) clockReliable = false;
      if (clockReliable && started !== null && ended !== null && ended >= started) {
        const elapsed = ended - started;
        metrics.maximumSliceMs = Math.max(metrics.maximumSliceMs ?? 0, elapsed); metrics.computationMs = (metrics.computationMs ?? 0) + elapsed;
      } else { metrics.maximumSliceMs = null; metrics.computationMs = null; }
      if (!current()) { cancel(); return; }
      if ([8, 64, 256].includes(metrics.slices)) observe("progress");
      if (result) {
        finish("complete");
        input.onComplete(result.value, { ...metrics });
      } else enqueue();
    } catch {
      const report = current();
      finish("failed");
      if (report) input.onError();
    }
  }
  observe("started");
  try { if (current()) enqueue(); else cancel(); }
  catch { const report = current(); finish("failed"); if (report) input.onError(); }
  return cancel;
}

// Existing facet consumers keep the same concrete interface and scheduler.
export const runHotelFilterOptionsWork = runHotelWork<HotelFilterOptions>;
