type Bucket = {
  count: number;
  resetAt: number;
};

export const RATE_LIMIT_MAX_BUCKETS = 10_000;
export const RATE_LIMIT_MAX_KEY_LENGTH = 1_024;

/** Per-process protection only: instances and restarts do not share quotas. */
export function createBoundedRateLimiter(options: {
  now?: () => number;
  maxBuckets?: number;
  maxKeyLength?: number;
} = {}) {
  const clock = options.now ?? (() => Date.now());
  const maxBuckets = options.maxBuckets ?? RATE_LIMIT_MAX_BUCKETS;
  const maxKeyLength = options.maxKeyLength ?? RATE_LIMIT_MAX_KEY_LENGTH;
  for (const value of [maxBuckets, maxKeyLength]) {
    if (!Number.isSafeInteger(value) || value < 1) throw new RangeError("Invalid rate limiter capacity");
  }
  const buckets = new Map<string, Bucket>();
  let nextExpiry = Infinity;

  function check(key: string, limit: number, windowMs: number) {
    const now = clock();
    if (!Number.isFinite(now) || !Number.isSafeInteger(limit) || limit < 1
      || !Number.isSafeInteger(windowMs) || windowMs < 1 || !Number.isSafeInteger(now + windowMs)) {
      throw new RangeError("Invalid rate limit window");
    }
    // Scan only when the earliest retained window expires. A stream of new
    // keys at capacity must neither trigger repeated scans nor evict live quotas.
    if (now >= nextExpiry) {
      nextExpiry = Infinity;
      for (const [retainedKey, bucket] of buckets) {
        if (bucket.resetAt <= now) buckets.delete(retainedKey);
        else nextExpiry = Math.min(nextExpiry, bucket.resetAt);
      }
    }
    if (key.length > maxKeyLength) {
      return { allowed: false, remaining: 0, resetAt: now + windowMs };
    }
    const existing = buckets.get(key);
    if (!existing) {
      if (buckets.size >= maxBuckets) {
        return { allowed: false, remaining: 0, resetAt: nextExpiry };
      }
      const resetAt = now + windowMs;
      buckets.set(key, { count: 1, resetAt });
      nextExpiry = Math.min(nextExpiry, resetAt);
      return { allowed: true, remaining: limit - 1, resetAt };
    }
    if (existing.count >= limit) {
      return { allowed: false, remaining: 0, resetAt: existing.resetAt };
    }
    existing.count += 1;
    return { allowed: true, remaining: limit - existing.count, resetAt: existing.resetAt };
  }

  return { check, retainedBucketCount: () => buckets.size };
}

type RateLimitPolicy = { key: string; exact?: boolean; maxBuckets: number };

// Capacity belongs to a server-defined policy, never to an arbitrary caller
// prefix. Reserve global controls separately from public, high-cardinality keys.
export const RATE_LIMIT_POLICIES: readonly RateLimitPolicy[] = [
  { key: "native-software-bootstrap", exact: true, maxBuckets: 1 },
  { key: "native-software-search", exact: true, maxBuckets: 1 },
  { key: "production-sandbox-kayak", exact: true, maxBuckets: 1 },
  { key: "presence-admission-total", exact: true, maxBuckets: 1 },
  { key: "car-handoff:global", exact: true, maxBuckets: 1 },
  { key: "package-handoff-transfer:global", exact: true, maxBuckets: 1 },
  ...["places", "flights", "hotels", "cars"].map(product => ({ key: `kayak-sandbox:${product}`, exact: true, maxBuckets: 1 })),
  ...["flight-search:", "hotel-search:", "car-search:", "package-search:", "deals-v2-flight:",
    "car-details:", "car-handoff:ip:", "package-handoff-transfer:ip:", "kayak-sandbox:", "android-hotel-progressive:",
    "page-view:", "activity-interaction:", "web-presence:", "admin-behavioral-activity:",
    "visitor-consent:", "visitor-merge:", "journey-event:",
    "account-analytics-consent:", "guest-consent-observation:"].map(key => ({ key, maxBuckets: 4_096 })),
  { key: "activity-price-alert:", maxBuckets: 2_048 },
  // Presence uses existing four/three hexadecimal-character groups, not raw IPs.
  { key: "presence-heartbeat:", maxBuckets: 65_536 },
  { key: "presence-admission:", maxBuckets: 4_097 },
];
export const RATE_LIMIT_MAX_RETAINED_BUCKETS = RATE_LIMIT_POLICIES.reduce((sum, policy) => sum + policy.maxBuckets, 0);

export function createPolicyRateLimiter(
  policies: readonly RateLimitPolicy[] = RATE_LIMIT_POLICIES,
  now: () => number = () => Date.now(),
) {
  const identities = new Set<string>();
  const partitions = policies.map(policy => {
    const identity = `${policy.exact ? "exact" : "prefix"}:${policy.key}`;
    if (!policy.key || identities.has(identity)) throw new RangeError("Invalid rate limit policy");
    identities.add(identity);
    return { ...policy, limiter: createBoundedRateLimiter({ maxBuckets: policy.maxBuckets, now }) };
  }).sort((a, b) => Number(Boolean(b.exact)) - Number(Boolean(a.exact)) || b.key.length - a.key.length);
  return {
    check(key: string, limit: number, windowMs: number) {
      const partition = partitions.find(policy => policy.exact ? key === policy.key : key.startsWith(policy.key));
      if (!partition) {
        const resetAt = now() + windowMs;
        if (!Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(windowMs) || windowMs < 1 || !Number.isSafeInteger(resetAt)) {
          throw new RangeError("Invalid rate limit window");
        }
        // A new caller must register its server-owned capacity explicitly.
        return { allowed: false, remaining: 0, resetAt };
      }
      return partition.limiter.check(key, limit, windowMs);
    },
    retainedBucketCount: () => partitions.reduce((sum, policy) => sum + policy.limiter.retainedBucketCount(), 0),
  };
}

const limiter = createPolicyRateLimiter();

export function checkRateLimit(key: string, limit: number, windowMs: number) {
  return limiter.check(key, limit, windowMs);
}

export function getClientIp(request: Request) {
  const forwarded = request.headers.get("x-forwarded-for");
  return forwarded?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "local";
}
