# Residual hotel derivation: design and review gate

## Measured problem

PR7067 is retained: actual Android option construction fell to2.30s at3,710 rates and6.02s at10,204. The latter remains one uninterrupted useMemo calculation on the JavaScript thread. It runs after final transport/state publication and delays a details interaction. Functional inventory, rate information, Back and facet counts passed. See ANDROID-HOTEL-7067-ACCEPTANCE.md. No new supplier search is needed to establish this residual block.

Fresh design branch: perf/native-hotel-derived-lifecycle-20261201 at verified dev7c5c3fa4f. No source edits yet. Concurrent7066/7068 admin work is preserved.

## Source constraints

ApprovedResultsScreen builds complete options synchronously, then filters and sorts. hotelMatchesFilters uses the options object only for price evaluation; other predicates read the rate and selected values directly. activeHotelFilterCount and price shortcuts additionally use price bounds; facility/room shortcuts resolve selected labels from option arrays. Full and quick filter sheets expose counts and empty states directly. Search-key changes reset hotel filters; progressive batches retain the same canonical request identity.

A pending calculation cannot masquerade as an empty set of facets or reuse another search's options. Price filtering must not use an old FX snapshot. Complete inventory must remain accessible even if local facet derivation fails.

## Alternatives

1. Further pure-work reduction or append reuse: useful, but does not by itself guarantee interruption of a2–6s task. Append reuse must validate exact owner, criteria, rates and immutable prefix; do not assume every repeated ID has unchanged content.
2. Delay the existing function with a Promise, timer, transition or InteractionManager: reject as the complete correction. Starting one long synchronous function later still blocks when it runs.
3. Lazy calculation only when filters open: reject as the complete correction; it moves the freeze into the filter interaction.
4. Native/worker-thread dependency: not proposed. Existing binary support is not established and native delivery remains separately restricted.
5. Cooperative incremental facet construction with atomic completion: preferred direction for independent review, subject to the gates below. It may increase total elapsed completion time; that tradeoff must be measured rather than hidden.

React Native0.81 documents that nested setImmediate callbacks can continue without yielding to native. Its InteractionManager page deprecates long-task use in favor of idle scheduling. Installed0.81.5 timer sources also show microtask/immediate scheduling and separate idle callback support. Use actual capability detection and an owned cancellable macrotask/idle scheduler; do not assume a new native module exists in the installed APK. References: https://reactnative.dev/docs/0.81/timers and https://reactnative.dev/docs/0.81/interactionmanager. No clock, device setting or package change is proposed.

## Proposed contract to review

- One pure facet engine with a resumable accumulator; retain synchronous draining for compatibility rather than maintain a second facet implementation. Preserve every label, count, alias, stable ordering, Unicode/default-locale rule, structured authority and price result.
- Keep existing invocation-local cache admission bounds. No process cache, rate truncation, deduplication of independent offers or new provider behavior.
- Runner yields after bounded work/time quanta. A clock failure still yields via a work-unit cap. One scheduled callback is owned at a time. Check cancellation and generation before work and before publication; dispose timers, accumulator and closures on supersession/unmount/background.
- Sorting/finalization must not hide another unbounded synchronous pass. Evaluate stable resumable ordering for high-cardinality facets and streaming price maximum instead of an unbounded spread. A quantum target is not a hard real-time guarantee for an individually large input unit.
- Publish complete facet options atomically for the exact results/criteria/rates generation. No partial counts are labelled complete. Never publish old success or old error into a newer search.
- Separate current-price evaluation needed for filtering from expensive facet enumeration. Avoid adding a new synchronous all-rate price scan to render. Existing filtering semantics, selected thresholds and currency behavior must remain exact.
- Search results/details/Edit/Back remain available while facet work is pending. Filter sheets/shortcuts must explicitly distinguish updating, ready and local failure; they must not show false empty messages, stale counts or apply stale price bounds. Close/clear remain usable. Local retry recomputes facets, never resubmits supplier search.
- Preserve existing iOS and website behavior initially unless a measured reason and regression coverage justify wider scheduling changes. Shared pure semantics must remain one source. Android Preview rollout must be explicitly reversible and inactive in production.

## Open design choices before implementation

1. Exact accumulator API and stable-sort boundaries, including first/last label rules and duplicate facility aliases within each rate.
2. Minimal price-evaluation interface: filtering needs a current evaluator, while price bounds can remain unavailable until complete. Pending filter-chip and sheet behavior must not invent metadata.
3. Explicit compatibility/rollout mechanism: reuse a suitable existing control or introduce a default-off staging-only scheduling control. Avoid repurposing provider controls, adding database dependency to pure bootstrap, changing worker configuration or enabling experimental behavior merely because it merged.
4. Input immutability/ownership contract and reset behavior for same-query retries, progressive batches, FX updates, foreground resume and details navigation.

## Required evidence

## Independent plan review checkpoint — December 1, 17:04 UTC

Both existing independent reviewers support the direction but require concrete ownership, pending-price, locale and rollout contracts before source implementation. No implementation approval or deployed performance result is implied by that agreement.

- Ownership includes search attempt/retry, results reference/revision, destination and FX snapshot. Matching must be checked during render, before effect cleanup, so old ready options cannot flash for new inputs. Filter/sort changes do not restart derivation.
- A current constant-time price evaluator must remain available during pending/error states. Passing a null price context into existing price filtering would reject all selected-price results. Bounds and facet choices remain unavailable until complete; inventory transport status stays independent.
- Work caps must cover nested collections, materialization and stable sorting as well as rate iteration. One owned callback, generation checks before work/publication, cancellation, finite fallback progress and background cleanup are mandatory. Completed matching options may survive background; unfinished jobs release references and restart only for current inputs.
- Locale must be captured consistently for a generation; synchronous default-locale behavior cannot simply be assumed across yields. Producer immutability needs verification rather than a costly render-time clone.
- Exact Android Preview-only gating and a verified synchronous fallback remain unresolved. Production must remain inactive. These are design blockers, not a reason to change provider controls or worker settings.

The owner reported Preview reopened. A separate read-only staging provenance query for 16:50–17:04:39 UTC returned no iOS observations, with no further log page. Latest independently correlated iOS startup remains 15:47:39 UTC, update 01a23240/build 62/runtime 27981e57481f1ff4f79037bb8b38ad5f1ccd7739. This does not prove the reopen failed or identify its active update. Do not request another supplier search on an unverified software cohort. Evidence: ../evidence/ios-reopen-check-20261201-1704.json.

## Required evidence, continued

- Complete-output parity against the current pure builder at small,3,710/3,805,10,204 and high-cardinality inputs, including Unicode, saturation, mixed structured/fallback labels, per-rate counts and prices.
- Fake scheduler/clock tests demonstrate actual yields and runnable unrelated callbacks, bounded outstanding scheduling, finite progress with unavailable/backward clocks, cancellation, background/resume, supersession, same-key retry and FX changes.
- Mounted/actual-hook tests prove pending/error do not become filter-empty, old generations cannot publish, filter actions use current evaluation and details/Back retain results. No source-string-only substitute for lifecycle behavior.
- Independent architecture/security review before integration; final types, focused/full native/root/build and applicable protected CI; preserve current dev.
- Canonical compatible staging delivery only, active Android update identity, then minimum genuine hotel acceptance. Measure total derivation, maximum observed slice, viewport callbacks, details handler/effect/fetch and complete inventory/facet parity. Do not claim pixel paint, hardware-touch or native storage execution from JS markers.

No implementation, feature activation, supplier call, native build or service change is authorized by this document alone; use the owner's master mission and its conditional gates. H1 stays false; Android flight/car403 experiments remain stopped.

Oversight-copy note: bounded confidentiality/source-excerpt redactions and reference aliases may apply. The local original remains authoritative; see [availability](../evidence/EVIDENCE-AVAILABILITY.md).
