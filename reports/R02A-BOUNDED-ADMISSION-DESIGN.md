# R02a — Bounded limiter storage and isolated policy capacity

Status: independently reviewed, merged through PR7046 to dev4377c4edaf9088b68eaee8cdafb768fe532c2b43, and staging source/health smoke verified. Full R02 admission and operational acceptance remain incomplete.

## Problem and scope

The current dev limiter retains every distinct key indefinitely unless the same key returns after expiry. A synthetic isolated baseline with50,000 distinct keys retained50,000 entries and50,001 after an expired window and a new key. This is F14; no OOM is inferred from it. R02a does not yet change ingress trust, add the missing car route admission, or provide distributed quotas.

The first candidate capped one shared map at10,000 entries. Separate review identified a P1 availability defect: a low-trust policy could consume capacity needed by admin, other search products, or the internal provider quota. That candidate will not be integrated. Review finding RV001 was corrected before merge by independent server-defined policy partitions and reserved exact global controls; final independent review passed.

## Selected implementation

- Keep fixed-window counts, remaining count and resetAt response contract.
- Reclaim all expired entries when the earliest retained expiry is reached; do not rescan on every saturated request.
- Never evict a live quota to admit another key.
- Bound each retained key to1024 UTF-16 code units; oversized keys fail closed without storage.
- Use a closed registry of server-owned policy prefixes. Unregistered keys fail closed without creating a new namespace.
- Reserve exact keys for internal provider/global controls before matching broader prefixes.
- Each ordinary IP or account policy reserves4096 buckets. Existing presence heartbeat/admission groups reserve65536/4097, matching their four/three-character group spaces plus unknown handling. Fixed controls reserve one bucket each.
- The total reserved bound is135,176 buckets, allocated only as needed. This is a memory safety budget, not measured customer or distributed capacity. Known short presence groups use much shorter keys than the maximum key length.
- Quotas remain process-local and reset on restart. Multi-instance consistency is explicitly unresolved and belongs to the remaining R02 design.

## Alternatives

Expiry cleanup alone does not bound active high-cardinality keys. LRU eviction lets callers reopen an active quota. One shared fail-closed cap creates cross-policy denial. An external distributed store introduces infrastructure/dependency questions and is not necessary for this narrow memory correction. Static independent policy budgets provide bounded allocation and isolation without paid infrastructure; they require registration and coverage tests for future callers.

## Validation and rollback

Eleven focused tests pass: exact expiry, mixed windows, saturation, no live eviction, oversized inputs, high cardinality, concurrent use, explicit restart/instance scope, invalid configuration, policy isolation, reserved controls and unknown policies. Final focused coverage passed53 tests; full root suite passed6274 with0 failures and21 database skips. Build, types, lint and secret checks passed. Final independent limiter/visitor regression passed29 tests.

Integration prerequisites were completed on the exact reviewed head before protected merge. Staging acceptance must observe rate-limit/error behavior without high-volume genuine supplier traffic. No supplier identity or request contract is changed.

Rollback is an isolated code revert through protected dev, followed by verified staging deployment. It has no database migration or durable state dependency. A rollback restores prior unbounded-storage exposure, so it is a recovery option rather than a permanent design. Do not alter S1 crawler quotas or supplier safety limits.



Oversight-copy note: bounded confidentiality/source-excerpt redactions and reference aliases may apply. The local original remains authoritative; see [availability](../evidence/EVIDENCE-AVAILABILITY.md).
