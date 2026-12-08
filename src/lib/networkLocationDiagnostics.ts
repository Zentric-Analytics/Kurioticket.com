import type { NetworkLocationObservation } from "./networkLocationObservation";

type Channel = "registered-access" | "guest-page" | "guest-live" | "search" | "handoff";
type Provider = "ipinfo-lite";
type Ingress = "authenticated-edge" | "verified-render" | "unavailable";
type LookupMetric = "cache-hit" | "negative-cache-hit" | "deduplicated" | "budget" | "busy" | "backoff"
  | "success" | "not-found" | "failure" | "rate-limited" | "timeout";
type Metric = { count: number; totalMs: number; maxMs: number };

const metrics = new Map<string, Metric>();
let nextReportAt = 0;

function recordMetric(key: string, elapsedMs = 0) {
  if (process.env.ADMIN_NETWORK_LOCATION_DIAGNOSTICS_ENABLED !== "true") return;
  const now = Date.now();
  if (now >= nextReportAt) {
    if (metrics.size) console.info("[admin-network-location]", Object.fromEntries(metrics));
    metrics.clear();
    nextReportAt = now + 60_000;
  }
  const metric = metrics.get(key) ?? { count: 0, totalMs: 0, maxMs: 0 };
  metric.count += 1;
  metric.totalMs += elapsedMs;
  metric.maxMs = Math.max(metric.maxMs, elapsedMs);
  metrics.set(key, metric);
}

export function recordNetworkLocationLookup(provider: Provider, outcome: LookupMetric, elapsedMs?: number) {
  recordMetric([provider, outcome].join("."), elapsedMs);
}

export function recordNetworkLocationIngress(source: Ingress) {
  recordMetric("ingress." + source);
}

export function recordNetworkLocationAvailability(
  channel: Channel,
  platform: string | null | undefined,
  observation: NetworkLocationObservation | null | undefined,
  status: "observed" | "write-conflict" | "write-failed" = "observed",
) {
  const key = platform?.toLowerCase();
  const safePlatform = key === "desktop_web" || key === "desktop" ? "desktop-web"
    : key === "mobile_web" || key === "mobile" ? "mobile-web"
    : key === "ios" || key === "android" ? key : "unknown";
  const source = observation?.version === 2 ? observation.ingress : observation?.source ?? "unavailable";
  const availability = observation?.countryCode ? "country" : observation?.version === 2 ? "ip-only" : "unavailable";
  recordMetric([channel, safePlatform, status, source, availability].join("."));
}
