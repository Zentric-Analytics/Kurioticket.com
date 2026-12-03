# Kurioticket eight-goal search recovery

Mission `kurioticket-search-recovery-eight-goals` — **ACTIVE**, primary **G2**. Previous mission remains cancelled. No time cap.

Checkpoint: 2026-12-03T18:55:58.699225+00:00

Last verified application result: **Android responsiveness FAILED**, December 3, 17:00 UTC. The current milestone is the reviewed design choice and isolated implementation of bounded presentation work; no new recovery is claimed.

| Goal | Outcome | Actual state |
|---|---|---|
| G1 | Android KAYAK flight/car rejection | NOT STARTED in this mission |
| G2 | Android hotel responsiveness | Functional checks pass; responsiveness fails; bounded correction in progress |
| G3 | Android car visibility | NOT STARTED; depends on G1 |
| G4 | Large searches and lifecycle deadlines | NOT STARTED |
| G5 | Unnecessary hotel persistence delay | NOT STARTED |
| G6 | Response processing/transfer | NOT STARTED |
| G7 | Cross-platform search lifecycle | NOT STARTED |
| G8 | Hotel total/rate breakdown | NOT STARTED; known issue retained |

## Current correction and decision

Fresh baseline `492eeba81`; isolated branch `fix/android-hotel-presentation-g2-20261203`. Move Android presentation out of synchronous render calculations using the existing runner and shared predicates/comparators. Resumable filtering, stable sorting, visible prices and cheapest-ID selection must publish a coherent current-owner result, preserve complete original rate objects/order/FX, and keep pending state truthful. Preserve synchronous compatibility and working iOS/web paths. Independent design review supports this direction; implementation review and all delivery/device gates remain required.

The cache-only alternatives removed proven redundant work but actual spans remain multi-second. No timeout increase, inventory truncation or supplier change is proposed. A separate default-off presentation control will avoid silently widening the old options-only flag. **No flag has changed.**

Direct verification dependency: the existing guarded admin probe currently uses repeated low-cardinality data. One fixed high-cardinality case using the proposed hook is needed to validate native completion, slices and ownership before customer activation. Reuse its staging/Android/Preview/admin guards, 60-second cap and bounded scalar metrics; do not create another tools/reporting project.

Local correction is implemented in [PR #7107](https://github.com/Zentric-Analytics/Kurioticket.com/pull/7107), head `777ccdeb3`, tree `65f0efeb`: resumable filter/stable-sort/visible-price/cheapest work, atomic owned rows/prices, retained facets, truthful pending labels and local computation retry. All 2,731 native tests, 13 root policy/privacy tests, root/mobile TypeScript, path uniqueness, secret and diff checks pass. Independent integrated source review found no concrete blocker. Pure parity/high-cardinality, ownership/cancellation/projection and mounted filter-draft behavior are covered. The existing guarded probe now covers the final high-cardinality presentation inside its unchanged admin/60-second/four-job limits. Fixture setup is outside measured work slices. No staging control or supplier request changed.

CI found required declarations for three local retry controls and one config-response expectation missing the new default-off field. Both are corrected without runtime changes; 18 focused config/policy/privacy tests pass. All 11 applicable final-head CI checks passed; one migration-specific check skipped. Protected merge `827bb3d66` at 18:10:41 UTC has identical reviewed tree `65f0efeb`; main is unchanged.

Staging `dep-dc8r24ui0phs7395n2eg` is live on `827bb3d66` (18:17:29 UTC); canonical release COMPLETE18:22:16UTC. Official compatible updates: Android `01a23d24`/runtime `7cf9`; iOS `01a23d22`/runtime `27981`. iOS adoption verified; owner reports about16seconds and requested functional checks working. Server returned8421KAYAK sandbox offers/all7responses200; exact physical full/Pool counts were not supplied. Android actual01a23d24 adoption/home/admin panel verified18:27:14UTC; startuphealth520ms/config363ms. Android acceptance remains pending.

Controlled sequence: after Android adoption, enable only the existing admin probe on this staging service, verify native high-cardinality completion/valid bounded slices, then close it. Only a passing native proof permits a reversible new presentation-control trial for compatible staging Android Preview. Roll back that control on correctness/inventory/lifecycle/responsiveness failure. Exact source, scope, prerequisites and rollback are in STATE.json. Private gate deploy `dep-dc8r9qmq1p3s739ko9dg` went live18:34:01UTC; unauthenticated401 confirmed authentication. The single native proof then failed, and the gate was restoredfalse. Both customer controls remainfalse; H1/flight identity unchanged.

Remaining: focused correction of native work cost, changed native proof, then genuine Android acceptance. iPhone functional regression is owner-reported with count qualifications. G2 is not complete. G2 remains unfinished. No unchanged supplier request will be repeated.

## PR7107 native proof — FAILED

One staged synthetic3710→10204 run on verified Android01a23d24 timed out at60seconds. Presentation completed after about46.5seconds (14.218s computation,32.308s scheduler wait), maximum slice103.781ms. Options remained incomplete (21.567s computation,36.404s wait), maximum slice207.788ms. Timing valid; initial-owner supersession worked. Scrolling was observed but does not override failed completion/slice requirements. No acceptance limit was weakened.

Customer presentation was never enabled and no Android supplier search was submitted. Private gate restoredfalse through same-source deploy `dep-dc8rdqijnfac73e3jj50`, live18:42:10UTC.

Focused next question: source/fixture stepping locates the options timeout in area accumulation, before facility work/final sorting, after about7475 locale-lower calls. Assess a narrow locale-safe ASCII path for cooperative work with native fallback for uppercaseI/non-ASCII, parity/error tests and target-runtime verification. This is a justified correction candidate, not a proven native root cause; clock/iterator/GC/scheduling contributions remain unmeasured. Do not repeat the unchanged probe or supplier search. G2 remains unfinished.

Next correction starts from verified `827bb3d66` on isolated `fix/android-hotel-textwork-g2-20261203`: opt-in cooperative ASCII lowering with same-locale native capability checks, native fallback for Unicode/sensitive cases, and unchanged synchronous/iOS behavior. Validate parity/error/cache bounds and repeat only after changed compatible delivery. Implemented in [PR #7108](https://github.com/Zentric-Analytics/Kurioticket.com/pull/7108), head `bd7d41ff2`, tree `6f6259d5`. All2739native tests/mobile types, activity coverage, path/secrets/diff checks pass; independent source review found no concrete blocker. Existing guarded probe now requires target-native differential parity before timed work. Exact-head CI, compatible delivery and changed native proof remain. This is not yet a verified native correction.

## Latest Android acceptance — PR7106

[PR #7106](https://github.com/Zentric-Analytics/Kurioticket.com/pull/7106): reviewed head `f85fc3680`, merge `492eeba81`, identical tree `561c63da`. All applicable exact-head checks passed. Staging `dep-dc8piaavcj2c73fcjadg` live 16:35:32 UTC; canonical release COMPLETE 16:40:19 UTC. Android update `01a23cc6`, runtime `7cf9`; actual native/staging adoption verified 16:47:55 UTC. Installed 0.3.0/build 53 unchanged; no native build/reset/reinstall/AVD restart.

One genuine New York city, December 25–29, 2026, 2 adults/0 children/1 room search: 9 matching KAYAK sandbox responses, all HTTP 200. Initial 3,720, final 10,203; Pool 1,065; Clear restored 10,203. Hotel details/internal rate popup open/close, Back and criteria preservation passed. Pre-final filter/details responsiveness remains unverified in this run.

| Measured work | Duration |
|---|---:|
| Initial/full options | 3,772.657 / 8,608.948 ms |
| Pool filtering | 9,681.373 ms |
| Clear filtering | 18.985 ms |
| Clear sorting / visible 24 price rows | 620.117 / 574.320 ms |

Initial HTTP response 23,623 ms; initial state publication 24,718 ms; first viewport callback 32,199 ms; final state publication 62,295 ms. State/callback is not native paint. Inventory/source/emulator conditions differ between runs; no controlled percentage speedup or complete live inventory fingerprint is claimed. **G2 is not DONE.**

## iPhone regression and earlier attempts

Owner-correlated iPhone update `01a23cc4`/runtime `27981`, source `492eeba81`: approximately 20 seconds, 8,421 displayed offers; server supplier count 8,421 and 8 matching KAYAK sandbox responses all 200. Owner confirms requested Pool/Clear/details/internal popup/Back/criteria checks. Exact Pool count was not supplied. This is owner-reported functional regression, not independent device capture or Android performance acceptance.

Earlier [PR7103](https://github.com/Zentric-Analytics/Kurioticket.com/pull/7103) actual Android options 3.300/10.745 s and facility filter 80.950 s failed responsiveness. [PR7105](https://github.com/Zentric-Analytics/Kurioticket.com/pull/7105) options 4.760/12.034 s and filter 12.768 s also failed; functional journeys passed. Exact commits, updates and local/synthetic validation are retained in STATE.json and local evidence. Passing CI/merge/publication did not override these failures.

## Acceptance and boundaries

Keep the original representative roughly 10k hotel-rate inputs and complete inventory/prices/variants/selection/FX. Initial/continuation, filters/counts/Clear, details/internal rates/Back during loading must be responsive. Existing engineering target remains near 8 ms slices and below 50 ms, with no multi-second synchronous stall; separate network/supplier waiting, processing, publication and actual interaction. Required application acceptance cannot be replaced with synthetic counts or CI.

H1, options experiment and private probe remain off. Reverted flight identity, supplier permissions, security/privacy, main/production and native-release boundaries remain enforced. No old source-guard/catalog/history/security/recovery/capacity queue is reactivated. Checkpoint cadence was previously missed during CI waiting and is recorded honestly in structured state.

[Structured state](STATE.json) contains exact references and remaining requirements. Raw/private evidence stays local. [Previous cancelled mission handover](../../MISSION-CLOSEOUT.md) remains unchanged.
