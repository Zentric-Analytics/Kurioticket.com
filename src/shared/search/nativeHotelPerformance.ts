/** Bounded observations of JS work/scheduling. These are not pixel or native-storage timings. */
export type HotelPerformanceStage = "hotel-options" | "hotel-filter" | "hotel-sort" | "hotel-prices" | "hotel-presentation" | "session" | "hotel-search" | "hotel-details";
export type HotelPerformancePhase = "memo-evaluation" | "handler-entry" | "effect-entry" | "preparation-start" | "preparation-complete" | "fetch-start" | "response-received" | "state-publication" | "event-loop-summary" | "cooperative-complete" | "work-progress";
type Metrics = { workUnits?: number; sliceCount?: number; maxSliceMs?: number; computationMs?: number; schedulerWaitMs?: number; maxSchedulerWaitMs?: number; jobOrdinal?: number; durationMs?: number; count?: number; maxEventLoopLagMs?: number; sampleCount?: number; category?: "success" | "failed" | "cancelled" | "capped" };
type Options = {
  platform: string; apiBaseUrl: string; active?: boolean; operation: "results" | "details" | "request";
  now?: () => number; sink?: (event: Record<string, unknown>) => void;
  schedule?: (callback: () => void, intervalMs: number) => () => void;
  subscribeInactive?: (callback: () => void) => () => void;
  signal?: AbortSignal;
  isActive?: () => boolean;
};
const stages: readonly string[] = ["hotel-options", "hotel-filter", "hotel-sort", "hotel-prices", "hotel-presentation", "session", "hotel-search", "hotel-details"];
const phases: readonly string[] = ["memo-evaluation", "handler-entry", "effect-entry", "preparation-start", "preparation-complete", "fetch-start", "response-received", "state-publication", "event-loop-summary", "cooperative-complete", "work-progress"];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const intervalMs = 250;
const lifetimeMs = 60_000;

export function createNativeHotelPerformance(requestId: string | undefined, options: Options) {
  const enabled = options.active === true && options.apiBaseUrl === "https://staging.kurioticket.com"
    && (options.platform === "android" || options.platform === "ios")
    && ["results", "details", "request"].includes(options.operation) && Boolean(requestId && uuid.test(requestId));
  const clock = () => { try { const value = (options.now ?? (() => performance.now()))(); return Number.isFinite(value) ? value : undefined; } catch { return undefined; } };
  const startedAt = enabled ? clock() : undefined;
  let disposed = false;
  let emitted = 0;
  const budgets = new Map<string, number>();
  const stops = new Set<(category?: Metrics["category"]) => void>();
  let unsubscribe: (() => void) | undefined;
  let detachAbort: (() => void) | undefined;
  const canObserve = () => {
    if (!enabled || disposed || options.signal?.aborted) return false;
    try { return options.isActive ? options.isActive() === true : true; } catch { return false; }
  };
  const mark = (phase: HotelPerformancePhase, stage: HotelPerformanceStage, metrics: Metrics = {}) => {
    if (!canObserve() || emitted >= 64 || !phases.includes(phase) || !stages.includes(stage)) return;
    const key = phase + ":" + stage;
    const used = budgets.get(key) ?? 0;
    if (used >= 8) return;
    budgets.set(key, used + 1); emitted++;
    try {
      const event: Record<string, unknown> = { version: 1, product: "hotel", source: "native", requestId: requestId!.toLowerCase(), operation: options.operation, platform: options.platform, phase, stage };
      const endedAt = clock();
      if (endedAt !== undefined && endedAt >= 0) event.monotonicMs = endedAt;
      if (startedAt !== undefined && endedAt !== undefined && endedAt >= startedAt) event.elapsedMs = endedAt - startedAt;
      for (const key of ["durationMs", "count", "maxEventLoopLagMs", "sampleCount", "workUnits", "sliceCount", "maxSliceMs", "computationMs", "schedulerWaitMs", "maxSchedulerWaitMs", "jobOrdinal"] as const) {
        const value = metrics[key]; if (typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER) event[key] = value;
      }
      if (["success", "failed", "cancelled", "capped"].includes(metrics.category ?? "")) event.category = metrics.category;
      if (options.sink) options.sink(event); else console.info("[search:native-performance]", JSON.stringify(event));
    } catch { /* Observations cannot affect required work. */ }
  };
  const elapsed = (from: number | undefined) => { const to = clock(); return from !== undefined && to !== undefined && to >= from ? to - from : undefined; };
  const dispose = () => {
    if (disposed) return;
    for (const stop of [...stops]) stop("cancelled");
    disposed = true;
    try { unsubscribe?.(); } catch { /* Optional subscription. */ }
    try { detachAbort?.(); } catch { /* Optional subscription. */ }
    unsubscribe = undefined; detachAbort = undefined;
  };
  const monitor = (stage: HotelPerformanceStage) => {
    if (!canObserve() || stops.size || !stages.includes(stage)) return () => {};
    let previous = clock();
    const began = previous;
    let maxLag: number | undefined;
    let sampleCount = 0;
    let finished = false;
    let cancel: (() => void) | undefined;
    const sample = () => {
      const current = clock();
      if (previous !== undefined && current !== undefined && current >= previous) maxLag = Math.max(maxLag ?? 0, Math.max(0, current - previous - intervalMs));
      // Discard discontinuities instead of attributing a clock reset to JS work.
      previous = current !== undefined && previous !== undefined && current < previous ? undefined : current;
    };
    const stop = (category: Metrics["category"] = "success") => {
      if (finished) return;
      finished = true; sample();
      try { cancel?.(); } catch { /* Optional scheduler. */ }
      stops.delete(stop);
      mark("event-loop-summary", stage, { maxEventLoopLagMs: maxLag, sampleCount, durationMs: elapsed(began), category });
    };
    stops.add(stop);
    try {
      cancel = (options.schedule ?? ((callback, delay) => { const timer = setInterval(callback, delay); return () => clearInterval(timer); }))(() => {
        if (finished || disposed) return;
        sample(); sampleCount++;
        if (sampleCount >= 240 || (elapsed(began) ?? 0) >= lifetimeMs) stop("capped");
      }, intervalMs);
      if (finished) cancel();
      if (!unsubscribe && options.subscribeInactive) {
        const cleanup = options.subscribeInactive(dispose);
        if (disposed) cleanup(); else unsubscribe = cleanup;
      }
      if (!detachAbort && options.signal) {
        options.signal.addEventListener("abort", dispose, { once: true });
        detachAbort = () => options.signal?.removeEventListener("abort", dispose);
        if (options.signal.aborted) dispose();
      }
    } catch { stop("failed"); }
    return stop;
  };
  return {
    mark, monitor, dispose,
    evaluate<T>(stage: HotelPerformanceStage, count: number, task: () => T): T {
      if (!canObserve()) return task();
      const began = clock();
      try { const value = task(); mark("memo-evaluation", stage, { count, durationMs: elapsed(began), category: "success" }); return value; }
      catch (error) { mark("memo-evaluation", stage, { count, durationMs: elapsed(began), category: "failed" }); throw error; }
    },
    async prepare<T>(task: () => Promise<T>): Promise<T> {
      if (!canObserve()) return task();
      const began = clock(); const stop = monitor("session"); mark("preparation-start", "session");
      try { const value = await task(); mark("preparation-complete", "session", { durationMs: elapsed(began), category: "success" }); return value; }
      catch (error) { mark("preparation-complete", "session", { durationMs: elapsed(began), category: "failed" }); throw error; }
      finally { stop(); }
    },
  };
}
