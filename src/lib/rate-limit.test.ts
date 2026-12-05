import test from "node:test";
import assert from "node:assert/strict";
import { createBoundedRateLimiter, createPolicyRateLimiter, RATE_LIMIT_MAX_BUCKETS, RATE_LIMIT_MAX_KEY_LENGTH, RATE_LIMIT_MAX_RETAINED_BUCKETS, RATE_LIMIT_POLICIES } from "./rate-limit";

test("fixed-window quotas remain independent and reset at the exact expiry boundary", () => {
  let now = 0;
  const limiter = createBoundedRateLimiter({ now: () => now });
  assert.deepEqual(limiter.check("flight:a", 2, 60), { allowed: true, remaining: 1, resetAt: 60 });
  assert.equal(limiter.check("flight:a", 2, 60).remaining, 0);
  assert.equal(limiter.check("flight:a", 2, 60).allowed, false);
  assert.equal(limiter.check("hotel:a", 2, 60).allowed, true);
  now = 59;
  assert.equal(limiter.check("flight:a", 2, 60).allowed, false);
  now = 60;
  assert.deepEqual(limiter.check("flight:a", 2, 60), { allowed: true, remaining: 1, resetAt: 120 });
  assert.equal(limiter.retainedBucketCount(), 1);
});

test("new keys cannot evict live quotas or exceed capacity, while existing clients retain their quota", () => {
  let now = 0;
  const limiter = createBoundedRateLimiter({ now: () => now, maxBuckets: 2 });
  limiter.check("existing", 2, 100);
  limiter.check("other", 1, 200);
  for (let n = 0; n < 20_000; n++) {
    assert.deepEqual(limiter.check(`new:${n}`, 1, 10), { allowed: false, remaining: 0, resetAt: 100 });
  }
  assert.equal(limiter.retainedBucketCount(), 2);
  assert.equal(limiter.check("existing", 2, 100).allowed, true);
  assert.equal(limiter.check("existing", 2, 100).allowed, false);
  now = 100;
  assert.equal(limiter.check("new", 1, 10).allowed, true);
  assert.equal(limiter.retainedBucketCount(), 2);
  assert.equal(limiter.check("other", 1, 200).allowed, false);
});

test("expiry reclamation respects mixed window lengths and unused expired keys", () => {
  let now = 0;
  const limiter = createBoundedRateLimiter({ now: () => now, maxBuckets: 3 });
  limiter.check("hour", 1, 3_600_000);
  limiter.check("minute", 1, 60_000);
  limiter.check("second", 1, 1_000);
  now = 1_000;
  assert.equal(limiter.check("replacement", 1, 60_000).allowed, true);
  assert.equal(limiter.retainedBucketCount(), 3);
  now = 61_000;
  assert.equal(limiter.check("fresh", 1, 60_000).allowed, true);
  assert.equal(limiter.retainedBucketCount(), 2);
  assert.equal(limiter.check("hour", 1, 3_600_000).allowed, false);
});

test("oversized keys consume no storage and cannot disturb an existing quota", () => {
  const limiter = createBoundedRateLimiter({ now: () => 0, maxKeyLength: 8 });
  limiter.check("safe", 1, 100);
  assert.deepEqual(limiter.check("x".repeat(1_000_000), 1, 100), { allowed: false, remaining: 0, resetAt: 100 });
  assert.equal(limiter.retainedBucketCount(), 1);
  assert.equal(limiter.check("safe", 1, 100).allowed, false);
});

test("default capacity bounds high-cardinality inputs without reopening exhausted buckets", () => {
  const limiter = createBoundedRateLimiter({ now: () => 0 });
  assert.ok(RATE_LIMIT_MAX_BUCKETS <= 10_000);
  assert.ok(RATE_LIMIT_MAX_KEY_LENGTH <= 1_024);
  for (let n = 0; n < RATE_LIMIT_MAX_BUCKETS; n++) assert.equal(limiter.check(`key:${n}`, 1, 60_000).allowed, true);
  for (let n = 0; n < 5_000; n++) assert.equal(limiter.check(`overflow:${n}`, 1, 60_000).allowed, false);
  assert.equal(limiter.retainedBucketCount(), RATE_LIMIT_MAX_BUCKETS);
  assert.equal(limiter.check("key:0", 1, 60_000).allowed, false);
});

test("concurrent callers consume one process-local window; restart and instance scopes remain explicit", async () => {
  const limiter = createBoundedRateLimiter({ now: () => 0 });
  const results = await Promise.all(Array.from({ length: 100 }, async () => limiter.check("shared-ip", 35, 60_000)));
  assert.equal(results.filter(result => result.allowed).length, 35);
  assert.equal(limiter.retainedBucketCount(), 1);
  const otherInstance = createBoundedRateLimiter({ now: () => 0 });
  assert.equal(otherInstance.check("shared-ip", 35, 60_000).allowed, true, "in-memory protection is not a distributed quota");
});

test("invalid server configuration cannot create unbounded or never-expiring buckets", () => {
  for (const value of [0, -1, Infinity, NaN, 1.5]) {
    assert.throws(() => createBoundedRateLimiter({ maxBuckets: value }), RangeError);
    assert.throws(() => createBoundedRateLimiter({ maxKeyLength: value }), RangeError);
  }
  const limiter = createBoundedRateLimiter({ now: () => 0 });
  for (const value of [0, -1, Infinity, NaN, 1.5]) {
    assert.throws(() => limiter.check("key", value, 60), RangeError);
    assert.throws(() => limiter.check("key", 1, value), RangeError);
  }
  assert.equal(limiter.retainedBucketCount(), 0);
});

test("saturating public activity cannot consume search, admin or provider control capacity", () => {
  const limiter = createPolicyRateLimiter([
    { key: "page-view:", maxBuckets: 2 },
    { key: "flight-search:", maxBuckets: 2 },
    { key: "admin-behavioral-activity:", maxBuckets: 1 },
    { key: "production-sandbox-kayak", exact: true, maxBuckets: 1 },
  ], () => 0);
  for (let n = 0; n < 20_000; n++) limiter.check(`page-view:untrusted-${n}`, 90, 60_000);
  assert.equal(limiter.retainedBucketCount(), 2);
  assert.equal(limiter.check("flight-search:customer", 35, 60_000).allowed, true);
  assert.equal(limiter.check("admin-behavioral-activity:admin", 60, 60_000).allowed, true);
  assert.equal(limiter.check("production-sandbox-kayak", 250, 3_600_000).allowed, true);
  assert.equal(limiter.check("page-view:new", 90, 60_000).allowed, false);
  assert.equal(limiter.retainedBucketCount(), 5);
});

test("global controls retain reserved capacity even when a related IP partition is full", () => {
  const limiter = createPolicyRateLimiter([
    { key: "car-handoff:ip:", maxBuckets: 1 },
    { key: "car-handoff:global", exact: true, maxBuckets: 1 },
    { key: "kayak-sandbox:", maxBuckets: 1 },
    { key: "kayak-sandbox:cars", exact: true, maxBuckets: 1 },
  ], () => 0);
  limiter.check("car-handoff:ip:untrusted", 30, 60_000);
  assert.equal(limiter.check("car-handoff:ip:other", 30, 60_000).allowed, false);
  assert.equal(limiter.check("car-handoff:global", 1, 60_000).allowed, true);
  assert.equal(limiter.check("car-handoff:global", 1, 60_000).allowed, false);
  limiter.check("kayak-sandbox:192.0.2.1", 10, 60_000);
  assert.equal(limiter.check("kayak-sandbox:192.0.2.2", 10, 60_000).allowed, false);
  assert.equal(limiter.check("kayak-sandbox:cars", 16, 3_600_000).allowed, true);
});

test("unregistered namespaces cannot allocate memory or displace registered callers", () => {
  const limiter = createPolicyRateLimiter([{ key: "flight-search:", maxBuckets: 1 }], () => 0);
  for (let n = 0; n < 10_000; n++) assert.equal(limiter.check(`arbitrary:${n}`, 1, 60_000).allowed, false);
  assert.equal(limiter.retainedBucketCount(), 0);
  assert.equal(limiter.check("flight-search:customer", 35, 60_000).allowed, true);
  assert.throws(() => createPolicyRateLimiter([{ key: "", maxBuckets: 1 }]), RangeError);
  assert.throws(() => createPolicyRateLimiter([{ key: "x:", maxBuckets: 1 }, { key: "x:", maxBuckets: 1 }]), RangeError);
  assert.ok(RATE_LIMIT_MAX_RETAINED_BUCKETS < 150_000, "total reserved allocation remains bounded");
  assert.equal(RATE_LIMIT_MAX_RETAINED_BUCKETS, RATE_LIMIT_POLICIES.reduce((sum, policy) => sum + policy.maxBuckets, 0));
});

test("default policies include consent and journey handlers that inject the limiter under an alias", () => {
  const limiter = createPolicyRateLimiter(undefined, () => 0);
  for (const transport of ["web", "native"]) {
    assert.equal(limiter.check(`visitor-consent:${transport}:192.0.2.1`, 10, 60_000).allowed, true);
    assert.equal(limiter.check(`visitor-merge:${transport}:192.0.2.1`, 30, 60_000).allowed, true);
  }
  assert.equal(limiter.check("journey-event:192.0.2.1", 60, 60_000).allowed, true);
  for (const transport of ["web", "native"]) assert.equal(limiter.check(`canonical-guest:${transport}:192.0.2.1`, 20, 60_000).allowed, true);
});

test("public bootstrap diagnostic volume cannot consume the separate search observation budget", () => {
  const limiter = createPolicyRateLimiter(undefined, () => 0);
  for (let index = 0; index < 60; index++) assert.equal(limiter.check("native-software-bootstrap", 60, 60_000).allowed, true);
  assert.equal(limiter.check("native-software-bootstrap", 60, 60_000).allowed, false);
  assert.equal(limiter.check("native-software-search", 180, 60_000).allowed, true);
  assert.equal(limiter.check("native-software-bootstrap:untrusted", 60, 60_000).allowed, false);
  assert.equal(limiter.retainedBucketCount(), 2);
});
