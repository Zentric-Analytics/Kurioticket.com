const sources = ["native_journey", "journey_api", "journey_store"] as const;
const outcomes = ["skipped", "unavailable", "rejected", "retry", "persisted"] as const;
const reasons = [
  "identity_unavailable", "search_reference_unavailable", "result_reference_invalid", "invalid_request", "identity_changed",
  "ownership_mismatch", "environment_mismatch", "product_mismatch", "event_conflict",
  "history_pending", "storage_unavailable", "network_error", "rate_limited", "retry_exhausted",
  "retryable_response", "response_rejected", "processing_unavailable",
  "accepted", "replay",
] as const;

type ActivityDiagnosticSource = (typeof sources)[number];
type ActivityDiagnosticOutcome = (typeof outcomes)[number];
type ActivityDiagnosticReason = (typeof reasons)[number];
export type ActivityDiagnostic = (outcome: ActivityDiagnosticOutcome, reason: ActivityDiagnosticReason) => void;

type Entry = Readonly<{
  source: ActivityDiagnosticSource;
  outcome: ActivityDiagnosticOutcome;
  reason: ActivityDiagnosticReason;
}>;

const windowMs = 60_000;
const limitPerOutcome = 5;

/** Bounded first-party diagnostics with a closed vocabulary and no event or identity data. */
export function createActivityDiagnostics(source: ActivityDiagnosticSource, options?: {
  now?: () => number;
  report?: (entry: Entry) => void;
}): ActivityDiagnostic {
  const now = options?.now ?? (() => performance.now());
  const report = options?.report ?? (entry => console.info("[activity:delivery]", entry));
  const counts = new Map<ActivityDiagnosticOutcome, number>();
  let startedAt: number | undefined;

  return (outcome, reason) => {
    if (!sources.includes(source) || !outcomes.includes(outcome) || !reasons.includes(reason)) return;
    try {
      const time = now();
      if (startedAt === undefined || time - startedAt >= windowMs) {
        startedAt = time;
        counts.clear();
      }
      const count = counts.get(outcome) ?? 0;
      if (count >= limitPerOutcome) return;
      counts.set(outcome, count + 1);
      report({ source, outcome, reason });
    } catch {
      // A diagnostics sink must never affect delivery or the underlying action.
    }
  };
}
