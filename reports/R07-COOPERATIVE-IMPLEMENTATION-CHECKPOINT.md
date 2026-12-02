# R07 cooperative calculation — local implementation checkpoint

Local checkpoint commit:7a230e1bcda4d737c0d8ca0cfd0492a77413dc18; clean worktree, not pushed.

Status: IN PROGRESS. Not pushed, merged, deployed, activated or operationally accepted. The full mission remains ACTIVE.

## Evidence and implementation

Actual Android source d253/update01a23278 still spends 2.30 seconds at3,710 rates and6.02 seconds at10,204 inside synchronous facet construction. Existing genuine acceptance remains valid and source-qualified; no new supplier request was made for this implementation.

The fresh branch perf/native-hotel-derived-lifecycle-20261201 started at verified dev7c5c3fa4f. Fetch reconfirmed origin/dev7c5c3fa4f and protected main71a893bee. Current local implementation adds one shared accumulation engine with synchronous and cooperative execution, stable resumable merge ordering, streaming price bounds, nested collection yields and unchanged invocation-local cache admission. Complete options publish atomically. The synchronous caller retains native array sorting and avoids per-unit iterator allocations. No inventory cap, dropped rate or price change is introduced.

A cancellable timer runner owns one callback, uses an8ms observed time target and2,048-unit cap, and releases work on cancellation, failure or completion. These are cooperative bounds, not hard real-time promises for individual string/comparison operations. Clock failures or any observed regression produce unavailable/null duration metrics. Separate current-price evaluation is exported for the upcoming screen integration.

The local React hook owns results reference, search attempt/retry, destination, FX reference and captured locale. Render-time gating hides old ready/error values before layout cleanup. It cancels unfinished work in background/supersession/unmount, restarts only current local work, preserves matching completed options and supports local-only retry. Failure to capture locale becomes a facet error rather than crashing inventory presentation. Inputs must remain immutable; final producer audit is still required.

## Review and validation

Both independent plan reviews supported this direction conditionally. Subsequent engine/runner and mounted-hook reviews found no remaining engine/lifecycle blocker after fixing stale initial scheduling errors and throwing cancellation cleanup. A later metrics review identified incomplete backwards-clock detection; consecutive-reading tracking and within/between-slice regression tests now cover that correction.

Reference comparison against the original pre-edit7c5 builder passed for0,8,3,710,3,805,10,204 repeated-rate and4,098/12,000 high-cardinality fixtures. It compared all complete facet arrays/counts/order, price bounds and every rate's converted price, not only summary counts. The evidence includes source identity and hashes. Synthetic Node timings are not Android measurements. An initial synchronous overhead of about35% was identified and corrected; the later single-pass host comparison ranged approximately82ms new versus87ms old at10,204, without a statistical speedup claim.

52 native focused tests passed at the first combined checkpoint; two later targeted additions (clock regression and missing locale) brought the current set to54 tests covered across those runs. The final changed engine/hook delta passed18/18. Mobile types and secrets passed at the preceding checkpoints; final type command also passed (R07-cooperative-final-types.log). Six server policy/config tests passed. Mounted hook tests use the repository's matching React19.2.4/DOM/jsdom pair in StrictMode, not nativeReact19.1 timing. No package/runtime/native dependency changed. Full build/native/root regression and CI have not yet been run for this incomplete unit.

## Explicit rollout contract

The additive public mobile config field clientExecution version1 defaults androidHotelOptionsCooperative=false. True requires MOBILE_ANDROID_COOPERATIVE_HOTEL_OPTIONS exactly true, Render enabled, the exact staging web service, staging provider mode and both canonical staging URLs. It adds no database read and grants no provider/data permission. The client additionally requires Android, Preview variant, actual Preview update channel, exact staging API, compatible config version, staging environment and maintenance disabled. Old clients ignore this additive field. iOS/production remain outside cooperative activation.

The unwired policy observer refreshes configuration on mount/foreground and every60 seconds while active, with at most one config request in flight. A failed/invalid response chooses synchronous compatibility. This is configuration traffic, not a supplier search. Refresh timing is not a hard immediate rollback guarantee: transport timeout and JS availability apply. Background cancels work; the last policy value may remain in memory until foreground refresh. No flag or service setting has been changed.

After final checks/review, activation must be a separate recorded staging-only operation with exact source/update verification. Rollback is explicit flag false/unset plus config refresh or compatible prior OTA; no database migration exists. Do not activate merely because code merges. Verify actual fingerprints before compatible publication rather than assuming unchanged dependencies are sufficient proof.

## Next work before integration

1. Audit immutable producer inputs, attempts/progressive revisions and FX ownership.
2. Wire rollout and derivation hooks into the existing hotel screen without changing supplier transport, sorted inventory or navigation.
3. Filter using current FX evaluation while bounds are pending; never pass null price evaluation for an active price predicate. Keep transport and derivation status separate.
4. Implement explicit pending/error handling in full and quick sheets. Do not show false empty facets, stale counts or zero-initialized price ranges. Keep Close/Clear and current results/details/Back usable; local retry never resubmits search. Gate choices/Apply until exact current options are complete.
5. Mount presentation tests for pending/error/price state and generation changes; complete independent review, fresh-dev reconciliation, meaningful broader regression and protected CI.
6. Canonical staging delivery with flag initially off, verified compatible runtime/update, controlled staging activation only after gates, then minimum genuine Android hotel responsiveness/inventory/navigation acceptance. Preserve iOS regression coverage and correlate physical software before asking for another search.

H1 stays false. Android flight/car403 retries, supplier identity changes/contact, native binary publication, main and production remain outside this work.

Oversight-copy note: bounded confidentiality/source-excerpt redactions and reference aliases may apply. The local original remains authoritative; see [availability](../evidence/EVIDENCE-AVAILABILITY.md).
