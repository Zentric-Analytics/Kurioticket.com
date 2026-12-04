import { dealsProductOrder, type DealsProduct } from "./dealsSearchParams";

export const packageModeLabels = {
  "hotel-flight": "Hotel + Flight",
  "flight-car": "Flight + Car",
  "hotel-car": "Hotel + Car",
  "hotel-flight-car": "Hotel + Flight + Car",
} as const;

export type PackageProviderEvidence = {
  provider: string;
  status: "success" | "failed" | "skipped";
  latencyMs: number;
  errorReason?: string;
  error?: string;
};

export type PackageRecordedComponent = {
  product: DealsProduct;
  origin: string | null;
  destination: string | null;
  start: string | null;
  end: string | null;
  outcome: "success" | "empty" | "unavailable" | "not_run" | "partial";
  resultCount: number | null;
  requestId: string | null;
  providers: PackageProviderEvidence[];
  observedAtMs?: number;
  latencyMs?: number;
  reason?: string;
};

export type PackageSearchRecord = {
  combination: string | null;
  staged: boolean;
  components: PackageRecordedComponent[];
};

export function packageSearchStatus(components: PackageRecordedComponent[]) {
  const outcomes = components.map(component => component.outcome);
  if (outcomes.every(outcome => outcome === "unavailable")) return "FAILED";
  if (outcomes.includes("unavailable") || outcomes.includes("not_run") || outcomes.includes("partial")) return "PARTIAL";
  return "SUCCESS";
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function text(value: unknown) {
  return typeof value === "string" && value.length ? value.slice(0, 160) : null;
}

export function readPackageComponents(value: unknown): PackageRecordedComponent[] {
  const components = record(value);
  return dealsProductOrder.flatMap(product => {
    const component = record(components[product]);
    const outcome = component.outcome;
    if (outcome !== "success" && outcome !== "empty" && outcome !== "unavailable" && outcome !== "not_run" && outcome !== "partial") return [];
    const providers = Array.isArray(component.providers) ? component.providers.slice(0, 20).flatMap<PackageProviderEvidence>(value => {
      const { provider, status, latencyMs, errorReason } = record(value);
      const name = text(provider);
      return name && (status === "success" || status === "failed" || status === "skipped") &&
        typeof latencyMs === "number" && Number.isFinite(latencyMs) && latencyMs >= 0
        ? [{ provider: name, status, latencyMs, ...(text(errorReason) ? { errorReason: text(errorReason)! } : {}) }]
        : [];
    }) : [];
    return [{
      product, outcome, providers,
      ...(typeof component.observedAtMs === "number" && Number.isSafeInteger(component.observedAtMs)
        ? { observedAtMs: component.observedAtMs } : {}),
      ...(typeof component.latencyMs === "number" && Number.isSafeInteger(component.latencyMs)
        ? { latencyMs: component.latencyMs } : {}),
      origin: text(component.origin), destination: text(component.destination),
      start: text(component.start), end: text(component.end), requestId: text(component.requestId),
      resultCount: typeof component.resultCount === "number" && Number.isSafeInteger(component.resultCount)
        && component.resultCount >= 0 ? component.resultCount : null,
      ...(text(component.reason) ? { reason: text(component.reason)! } : {}),
    }];
  });
}

export function readPackageSearchRecord(query: Record<string, unknown>): PackageSearchRecord {
  const mode = query.mode;
  return {
    combination: typeof mode === "string" && Object.hasOwn(packageModeLabels, mode)
      ? packageModeLabels[mode as keyof typeof packageModeLabels] : null,
    staged: query.packageScope === "staged" || query.packageScope === "hotel_only",
    components: readPackageComponents(query.packageComponents),
  };
}
