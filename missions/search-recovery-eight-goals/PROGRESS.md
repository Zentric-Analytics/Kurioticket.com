# Kurioticket eight-goal search recovery

Mission `kurioticket-search-recovery-eight-goals` — **ACTIVE**, primary **G2**. Previous mission remains cancelled. No time cap.

Checkpoint: 2026-12-03T19:24:50.412190+00:00

| Goal | Outcome | Actual state |
|---|---|---|
| G1 | Android KAYAK flight/car rejection | NOT STARTED |
| G2 | Android hotel responsiveness | Native proof FAILED; changed update adopted, proof pending |
| G3 | Android car visibility | NOT STARTED; depends on G1 |
| G4 | Large searches and lifecycle deadlines | NOT STARTED |
| G5 | Unnecessary hotel persistence delay | NOT STARTED |
| G6 | Response processing/transfer | NOT STARTED |
| G7 | Cross-platform lifecycle | NOT STARTED |
| G8 | Hotel total/rate breakdown | NOT STARTED; known issue retained |

## Current task and next decision

[PR #7108](https://github.com/Zentric-Analytics/Kurioticket.com/pull/7108) is protected-merged as `8df84e2e3` at 19:05:31 UTC. Reviewed head `bd7d41ff2`, identical tree `6f6259d5`; all 11 applicable exact-head checks passed, one migration-specific check skipped. Main is unchanged. Local 2,739 native tests, mobile types/path checks, activity coverage, secrets and diff checks passed; independent source review found no concrete blocker.

The correction reduces locale conversion only in cooperative work, with native capability checks and Unicode/sensitive-case fallback. Existing synchronous/iOS behavior and cache bounds remain. The existing guarded probe checks target-runtime locale parity before timed work. Source operation-count reduction is not native performance acceptance.

Staging `dep-dc8rrr5g1s2s73cof1m0` is live on `8df84e2e3` (19:12:09 UTC); canonical release COMPLETE 19:16:52 UTC. Compatible Android `01a23d56`/runtime `7cf9` and iOS `01a23d54`/runtime `27981` are officially verified. Health/config returned 200 in 278/229 ms; both customer controls remain false and the private gate returns 404.

Android emulator adoption of `01a23d56` is verified at 19:22:36 UTC (runtime `7cf9`, PID31540); startup update/health/config succeeded in 956/401/433 ms. Home/admin panel is ready. Only the private gate was requested true, triggering same-source deploy `dep-dc8s3hl9el5s7380icn0`; it is pending, and no test has run. Customer controls remain false.

Next: after the private gate is live and authentication is verified, run the changed staged 3,710-to-10,204 proof once. Only a passing proof permits a reversible customer presentation trial. Preserve the same 60-second watchdog, near-8-ms/below-50-ms work target, complete inventory/prices/variants and actual initial/continuation/filter/details/Back requirements. No unchanged supplier request or probe will be repeated.

## Latest native proof — FAILED

[PR #7107](https://github.com/Zentric-Analytics/Kurioticket.com/pull/7107), source `827bb3d66`, reached verified Android update `01a23d24`/runtime `7cf9`. Installed 0.3.0/build 53 was unchanged. Native startup health/config succeeded in 520/363 ms. One staged synthetic run began 18:35:34 UTC and hit its 60-second watchdog. Initial owner cancellation worked; scrolling was observed, but neither overrides the failed timing/completion requirements.

| Work | Outcome | Computation | Scheduler wait | Maximum slice |
|---|---|---:|---:|---:|
| Presentation | Complete after about 46.5 s | 14.218 s | 32.308 s | 103.781 ms |
| Facets | Incomplete at timeout | 21.567 s | 36.404 s | 207.788 ms |

Timing was valid. Exact-source stepping localized facets at 21,413 units to area accumulation with about 7,475 locale-lower calls, before facilities/final sorting. Native cost attribution among conversion, clocks, iterators, GC and scheduling is not yet established. PR7108 is a justified correction candidate, not a verified root cause or recovery.

Customer presentation was **never enabled**, and no new Android supplier search was submitted. The private gate was restored false by same-source deploy `dep-dc8rdqijnfac73e3jj50`, live 18:42:10 UTC; unauthenticated endpoint returned 404 and both customer controls were false. New activation is contingent on source8df delivery/adoption and the recorded safeguards in STATE.json.

## Last genuine application evidence

PR7106 Android/source `492eeba81`: one New York city, December 25–29, 2026, 2 adults/0 children/1 room search returned genuine KAYAK sandbox inventory; 9 supplier responses all 200. Initial 3,720/final 10,203, Pool 1,065, Clear 10,203; details/internal popup/Back/criteria passed. Pool filtering still took 9.681 s, full facets 8.609 s. Responsiveness FAILED at 17:00 UTC; this is not acceptance of later code. Pre-final interaction remained unverified in that run.

Owner-run iPhone/source `827bb3d66`, update `01a23d22`/runtime `27981`: about 16 seconds and requested Pool/Clear/details/internal popup/Back checks reported working. Server returned 8,421 KAYAK sandbox offers, 7 supplier responses all 200. Exact displayed full/Pool counts were not supplied. This is owner-reported functional regression with server correlation, not independent physical capture or Android acceptance.

Earlier cache corrections PR7103/7105/7106 removed redundant work but failed actual Android responsiveness. Different supplier inventories/environment conditions prevent a controlled percentage claim. Exact references and evidence remain in STATE.json and local records.

## Boundaries

H1, old options control and customer presentation control remain false; private probe gate change is pending; it has not been used for this update. Flight identity remains reverted. Main/production, supplier permissions, privacy/security, native binaries and unrelated work are preserved. No old source-guard/catalog/history/security/recovery queue is active. The earlier missed checkpoint cadence remains recorded honestly.

[Structured state](STATE.json) contains exact references, test scope, rollback and unfinished acceptance. Raw/private evidence stays local. [Previous cancellation handover](../../MISSION-CLOSEOUT.md) remains unchanged.
