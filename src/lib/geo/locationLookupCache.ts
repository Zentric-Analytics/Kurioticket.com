import { createHmac, randomBytes } from "node:crypto";
import { isIP } from "node:net";
import { publicVisitorIp } from "./ipinfo";
import { recordNetworkLocationLookup } from "../networkLocationDiagnostics";

type LookupResult<T> = { value: T | null; outcome: "success" | "not-found" | "failure" | "rate-limited" | "timeout"; backoffMs?: number };

type LookupOptions = {
  maxEntries: number;
  maxPending: number;
  maxRequests: number;
  deadlineMs: number;
  positiveTtlMs: () => number;
  negativeTtlMs: number;
  diagnostics?: "maxmind-admin" | "ipinfo-lite";
  now?: () => number;
};

function canonicalPublicIp(input: string) {
  const ip = publicVisitorIp(input);
  if (!ip || isIP(ip) !== 6) return ip;
  const canonical = new URL("http://[" + ip + "]").hostname.slice(1, -1);
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(canonical);
  if (!mapped) return canonical;
  const upper = Number.parseInt(mapped[1], 16);
  const lower = Number.parseInt(mapped[2], 16);
  return [upper >> 8, upper & 255, lower >> 8, lower & 255].join(".");
}

export function createLocationLookupCache<T>(options: LookupOptions) {
  const keySecret = randomBytes(32);
  const cache = new Map<string, { value: T | null; expiresAt: number }>();
  const pending = new Map<string, Promise<T | null>>();
  const now = options.now ?? Date.now;
  let nextRequestWindowAt = 0;
  let startedInWindow = 0;
  let backoffUntil = 0;

  function record(outcome: Parameters<typeof recordNetworkLocationLookup>[1], elapsedMs?: number) {
    if (options.diagnostics) recordNetworkLocationLookup(options.diagnostics, outcome, elapsedMs);
  }

  return async (input: string, lookup: (ip: string, signal: AbortSignal) => Promise<LookupResult<T>>): Promise<T | null> => {
    const ip = canonicalPublicIp(input);
    if (!ip) return null;
    const key = createHmac("sha256", keySecret).update(ip).digest("base64url");
    const startedAt = now();
    const cached = cache.get(key);
    if (cached && cached.expiresAt > startedAt) {
      record(cached.value === null ? "negative-cache-hit" : "cache-hit");
      return cached.value;
    }
    cache.delete(key);
    const active = pending.get(key);
    if (active) {
      record("deduplicated");
      return active;
    }
    if (startedAt < backoffUntil) {
      record("backoff");
      return null;
    }
    if (pending.size >= options.maxPending) {
      record("busy");
      return null;
    }
    if (startedAt >= nextRequestWindowAt) {
      nextRequestWindowAt = startedAt + 60_000;
      startedInWindow = 0;
    }
    if (startedInWindow >= options.maxRequests) {
      record("budget");
      return null;
    }
    startedInWindow += 1;

    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<LookupResult<T>>(resolve => {
      timeout = setTimeout(() => {
        resolve({ value: null, outcome: "timeout" });
        controller.abort();
      }, options.deadlineMs);
    });
    const work = Promise.resolve().then(() => lookup(ip, controller.signal)).catch((): LookupResult<T> => ({
      value: null, outcome: "failure",
    }));
    const result = Promise.race([work, deadline]).then(({ value, outcome, backoffMs }) => {
      clearTimeout(timeout);
      const finishedAt = now();
      record(outcome, Math.max(0, finishedAt - startedAt));
      if (backoffMs) backoffUntil = Math.max(backoffUntil, finishedAt + backoffMs);
      if (cache.size >= options.maxEntries) {
        const oldest = cache.keys().next().value;
        if (oldest !== undefined) cache.delete(oldest);
      }
      const ttl = value === null ? options.negativeTtlMs : options.positiveTtlMs();
      cache.set(key, { value, expiresAt: finishedAt + ttl });
      return value;
    });
    pending.set(key, result);
    // An adapter that ignores cancellation still occupies a slot until it settles.
    void Promise.all([work, result]).then(() => pending.delete(key));
    return result;
  };
}
