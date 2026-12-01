/** Operational timing only. Never accepts criteria, payloads or credentials. */
export type SearchDiagnosticProduct = "flight" | "hotel" | "car";
export const searchDiagnosticPhases = [
  "initiation", "admission", "correlation", "timer-start", "timer-expired", "timer-stop", "cancelled", "terminal",
  "response-received", "body-start", "body-complete", "validation", "state-publication",
  "viewport-reported", "final-inventory", "supplier-start", "supplier-complete",
  "normalization", "deduplication", "aggregation", "cache-queued", "cache-start", "cache-encode", "cache-complete", "projection", "serialization",
  "preparation-start", "preparation-complete",
  "pool-acquire-start", "pool-acquire-complete",
] as const;
export type SearchDiagnosticPhase = typeof searchDiagnosticPhases[number];
export const searchDiagnosticStages = ["session", "visitor-headers", "cohort", "snapshot-lookup", "individual-rows", "cleanup"] as const;
export type SearchDiagnosticStage = typeof searchDiagnosticStages[number];
export type SearchDiagnosticMetrics = {
  count?: number; acceptedCount?: number; rejectedCount?: number; bytes?: number;
  durationMs?: number; deadlineMs?: number; status?: number;
  category?: string; completed?: boolean; provider?: string; relatedRequestId?: string;
  stage?: SearchDiagnosticStage; required?: boolean;
  waitingConnections?: number; totalConnections?: number; idleConnections?: number;
};
const categories = new Set(["success", "empty", "partial", "skipped", "timeout", "ui-deadline", "cancelled", "superseded", "screen-cleanup", "network", "http", "invalid-response", "invalid-json", "invalid-schema", "configuration", "validation", "rate-limit", "unavailable", "server", "failed"]);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function createSearchDiagnostics(
  product: SearchDiagnosticProduct,
  requestId: string | undefined,
  source: "native" | "server" | "web",
  options: { now?: () => number; startedAt?: number; sink?: (event: Record<string, unknown>) => void; platform?: string; span?: "transport" | "presentation" | "route" | "service" | "supplier" | "serialization" | "normalization" | "aggregation" } = {},
) {
  const now = () => { try { const n = (options.now ?? (() => performance.now()))(); return Number.isFinite(n) ? n : undefined; } catch { return undefined; } };
  const started = typeof options.startedAt === "number" && Number.isFinite(options.startedAt) ? options.startedAt : now();
  return (phase: SearchDiagnosticPhase, metrics: SearchDiagnosticMetrics = {}) => {
    try {
      if (!requestId || !uuid.test(requestId) || !searchDiagnosticPhases.includes(phase)) return;
      const event: Record<string, unknown> = { version: 1, product, requestId: requestId.toLowerCase(), source, phase };
      const ended = now();
      if (started !== undefined && ended !== undefined && ended >= started) event.elapsedMs = ended - started;
      if (options.span && ["transport", "presentation", "route", "service", "supplier", "serialization", "normalization", "aggregation"].includes(options.span)) event.span = options.span;
      if (options.platform === "android" || options.platform === "ios" || options.platform === "web") event.platform = options.platform;
      for (const key of ["count", "acceptedCount", "rejectedCount", "bytes", "durationMs", "deadlineMs", "status", "waitingConnections", "totalConnections", "idleConnections"] as const) {
        const n = metrics[key];
        if (typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= Number.MAX_SAFE_INTEGER) event[key] = n;
      }
      if (metrics.category && categories.has(metrics.category)) event.category = metrics.category;
      if (metrics.provider === "kayak" || metrics.provider === "duffel") event.provider = metrics.provider;
      if (metrics.relatedRequestId && uuid.test(metrics.relatedRequestId)) event.relatedRequestId = metrics.relatedRequestId.toLowerCase();
      if (typeof metrics.completed === "boolean") event.completed = metrics.completed;
      if (metrics.stage && searchDiagnosticStages.includes(metrics.stage)) event.stage = metrics.stage;
      if (typeof metrics.required === "boolean") event.required = metrics.required;
      if (options.sink) options.sink(event); else console.info("[search:lifecycle]", JSON.stringify(event));
    } catch { /* Optional diagnostics must never interrupt search execution. */ }
  };
}

/** Measures work only: success does not imply an authenticated session or consent. */
export async function measureSearchPreparation<T>(
  trace: ReturnType<typeof createSearchDiagnostics>,
  stage: "session" | "visitor-headers",
  task: () => Promise<T>,
  clock: () => number = () => performance.now(),
): Promise<T> {
  const now = () => { try { const value = clock(); return Number.isFinite(value) ? value : undefined; } catch { return undefined; } };
  const emit = (phase: SearchDiagnosticPhase, metrics: SearchDiagnosticMetrics) => {
    try { trace(phase, metrics); } catch { /* A diagnostic callback is never required work. */ }
  };
  const started = now();
  const duration = () => {
    const ended = now();
    return started !== undefined && ended !== undefined && ended >= started ? ended - started : undefined;
  };
  emit("preparation-start", { stage });
  try {
    const result = await task();
    emit("preparation-complete", { stage, durationMs: duration(), category: "success" });
    return result;
  } catch (error) {
    emit("preparation-complete", { stage, durationMs: duration(), category: "failed" });
    throw error;
  }
}

/** Shared artifact metadata only; never a device/user identifier or attestation. */
export type ReportedNativeSoftware = {
  trust: "client-reported"; platform: "ios" | "android";
  runtime?: string; updateId?: string; nativeBuild?: string; buildSource?: "ios-bundle";
  channel?: "preview" | "production"; launch?: "embedded" | "ota";
};
const softwareHeaderFields = {
  platform: "x-kt-software-platform", runtime: "x-kt-software-runtime", updateId: "x-kt-software-update",
  nativeBuild: "x-kt-software-build", buildSource: "x-kt-software-build-source",
  channel: "x-kt-software-channel", launch: "x-kt-software-launch",
} as const;
const softwareMarker = "x-kt-software-report";
const softwarePaths = new Set(["/api/mobile/v1/config", "/api/flights/search", "/api/hotels/search", "/api/cars/search", "/api/mobile/v1/hotels/progressive"]);
export function isPreviewSoftwareDestination(path: string, origin: string) {
  return origin === "https://staging.kurioticket.com" && softwarePaths.has(path);
}
export function normalizeReportedNativeSoftware(value: unknown): ReportedNativeSoftware | undefined {
  try {
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    const input = value as Record<string, unknown>;
    const { platform, runtime, updateId, nativeBuild, buildSource, channel, launch } = input;
    if (platform !== "ios" && platform !== "android") return;
    const report: ReportedNativeSoftware = { trust: "client-reported", platform };
    if (typeof runtime === "string" && runtime.length <= 128
      && /^(?:[a-f0-9]{40}|[a-f0-9]{64}|[a-f0-9]{128}|(?:preview|production)-[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3})$/i.test(runtime)) report.runtime = runtime;
    if (typeof updateId === "string" && uuid.test(updateId)) report.updateId = updateId.toLowerCase();
    if (platform === "ios" && buildSource === "ios-bundle" && typeof nativeBuild === "string"
      && /^[1-9][0-9]{0,8}$/.test(nativeBuild)) { report.nativeBuild = nativeBuild; report.buildSource = "ios-bundle"; }
    if (channel === "preview" || channel === "production") report.channel = channel;
    if (launch === "embedded" || (launch === "ota" && report.updateId)) report.launch = launch;
    return report.runtime || report.updateId || report.nativeBuild ? report : undefined;
  } catch { return; }
}
export function nativeSoftwareReportHeaders(value: unknown): Record<string, string> {
  const report = normalizeReportedNativeSoftware(value);
  if (!report) return {};
  const headers: Record<string, string> = { [softwareMarker]: "1" };
  for (const key of Object.keys(softwareHeaderFields) as Array<keyof typeof softwareHeaderFields>) {
    const field = report[key]; if (field) headers[softwareHeaderFields[key]] = field;
  }
  return headers;
}
export function parseNativeSoftwareReport(headers: { get(name: string): string | null }): ReportedNativeSoftware | undefined {
  try {
    if (headers.get(softwareMarker) !== "1") return;
    const fields: Record<string, string | null> = {};
    let length = softwareMarker.length + 1;
    for (const [key, header] of Object.entries(softwareHeaderFields)) {
      const value = headers.get(header); if (value && value.length > 128) return;
      length += header.length + (value?.length ?? 0);
      if (length > 512) return;
      fields[key] = value;
    }
    return normalizeReportedNativeSoftware(fields);
  } catch { return; }
}
