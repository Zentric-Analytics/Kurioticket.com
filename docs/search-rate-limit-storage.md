# Process-local rate-limit storage

`src/lib/rate-limit.ts` retains fixed-window quotas in bounded, server-defined
policy partitions. Expired entries are reclaimed on the first request at or
after the earliest retained expiry. Live entries are never evicted to admit a
new key; doing so could reopen an exhausted quota.

Each ordinary policy reserves up to4,096 keys. Existing hexadecimal presence
groups reserve65,536 heartbeat keys and4,097 admission keys. Internal/global
controls have separate exact-key reservations. Total reserved capacity is
135,178 entries, allocated on demand; retained keys are at most1,024 UTF-16 code
units. These limits are memory safety budgets, not measured customer capacity
or a throughput guarantee.

At capacity, an existing key continues using its own quota. A new key is denied
until that policy has space. Saturating one policy cannot consume another
policy's reservation. Oversized and unregistered keys are denied without
retention. An endpoint introducing a new key prefix must explicitly register
its policy and review capacity, cardinality, matching, and saturation isolation.

Exact internal/global keys match before prefixes, then longer prefixes match
before shorter ones. Do not construct a policy prefix from untrusted input.
Do not log raw keys, IPs or visitor identifiers. Caller authentication and
trusted request attribution are separate policies; bounded storage does not
make a forwarded header trustworthy.

The quotas are per process. They reset on restart and are independent across
instances. Crawler quotas continue using their existing durable verification
and reservation path. This change neither claims distributed enforcement nor
changes supplier identities, provider credentials or inventory semantics.

Private staging software observations reserve two exact diagnostic counters:
60 bootstrap observations and 180 search observations per minute per process.
Bootstrap volume cannot consume the search observation budget. Exhaustion drops
optional observations; it never rejects a request or changes authorization.

Regression coverage includes exact expiry, mixed windows, high cardinality,
oversized keys, no live eviction, concurrent calls, explicit restart scope,
cross-policy saturation and reserved global controls. Operational acceptance
must separately measure expected cardinality, cleanup and heap costs. Use
isolated traffic for saturation testing, not genuine supplier load tests.

Rollback requires only a code revert and compatible deployment; there is no
database migration. The previous implementation's unbounded retention returns
on rollback and must remain a documented risk.
