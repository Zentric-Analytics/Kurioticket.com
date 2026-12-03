# Kurioticket eight-goal search recovery

Mission `kurioticket-search-recovery-eight-goals` — **PAUSED — Android connection blocker**, primary **G2**. Previous mission remains cancelled. No time cap.

Checkpoint: 2026-12-03T21:02:24.041051+00:00

| Goal | Outcome | Actual state |
|---|---|---|
| G1 | Android KAYAK flight/car rejection | NOT STARTED |
| G2 | Android hotel responsiveness | Delivered; Android update adoption/startup connection blocked |
| G3 | Android car visibility | NOT STARTED; depends on G1 |
| G4 | Large searches and lifecycle deadlines | NOT STARTED |
| G5 | Unnecessary hotel persistence delay | NOT STARTED |
| G6 | Response processing/transfer | NOT STARTED |
| G7 | Cross-platform lifecycle | NOT STARTED |
| G8 | Hotel total/rate breakdown | NOT STARTED; known issue retained |

## Current task and next decision

[PR #7109](https://github.com/Zentric-Analytics/Kurioticket.com/pull/7109), reviewed head `6868629d9`, is protected-merged as `3fa9705a2`. All 11 applicable exact-head CI checks passed, one migration-specific check skipped. Local 2,750 native tests, mobile types/path, activity coverage, secret scan and diff checks passed. Previous-source comparisons passed 66 options cases and 36 presentation/sort/price cases through 10,204 rates. Independent cross-review found no concrete blocker.

**Recovery verified:** GitHub comparison of reviewed head `6868629d9` to merge `3fa9705a2` has no file differences. All 11 applicable exact-head checks passed; one migration-specific check skipped. Current dev is `3fa9705a2`; main remains `71a893bee`. Staging is already live on `3fa9705a2` via `dep-dc8sr2pksfps73afe1ug`, finished 20:19:38 UTC. This recovery did not initiate or duplicate that deployment.

Recovery checkpoint `f2a16026a` was published on the existing documentation-only branch and both files read back exactly. Direct Git remains unavailable; connector publication uses the existing tree, only these two files, a normal fast-forward and expected-head protection. No concurrent remote changes were overwritten.

**Delivery verified:** the canonical worker completed source `3fa9705a2` at 20:24:31 UTC. Official Expo metadata confirms Android `01a23d94`/runtime `7cf9` and iOS `01a23d92`/runtime `27981`, both built from source `3fa9705a2`. No duplicate deployment, manual OTA publication or native binary was initiated by recovery.

**G2 remains unfinished and is paused on an actual device prerequisite.** One normal Preview foreground followed by one Preview-only recent-task close/reopen left Android PID3738 on older update `01a23d56`/runtime `7cf9`. The app visibly shows “Kurioticket is having trouble connecting” and Retry. Retry was not pressed. PC staging health/config/private-endpoint requests also failed at connection level with no HTTP response (about24 seconds each). No matching new staging bootstrap was found. These observations do not establish the precise Android network cause or a KAYAK403; the new candidate was not adopted or performance-tested.

The owner has been asked to restore the usual approved connection while keeping security controls enabled. After changed connectivity evidence: one normal startup/update check, verify actual `01a23d94` adoption/source, then the unchanged 60-second/below-50-ms controlled native proof. Only a passing proof permits the genuine hotel acceptance trial. Applicable iPhone regression remains required; prior accepted checks are retained and no new owner search is requested now.

No new probe, supplier search, Retry, feature-gate change, emulator reset/reinstall/relaunch, network/security-setting change or production/main action occurred. Existing controls were last verified closed before recovery; effective current controls could not be read because configuration connectivity failed. Do not claim a fresh control-state verification.

[PR #7108](https://github.com/Zentric-Analytics/Kurioticket.com/pull/7108) is protected-merged as `8df84e2e3` at 19:05:31 UTC. Reviewed head `bd7d41ff2`, identical tree `6f6259d5`; all 11 applicable exact-head checks passed, one migration-specific check skipped. Main is unchanged. Local 2,739 native tests, mobile types/path checks, activity coverage, secrets and diff checks passed; independent source review found no concrete blocker.

The correction reduces locale conversion only in cooperative work, with native capability checks and Unicode/sensitive-case fallback. Existing synchronous/iOS behavior and cache bounds remain. The existing guarded probe checks target-runtime locale parity before timed work. Source operation-count reduction is not native performance acceptance.

Staging `dep-dc8rrr5g1s2s73cof1m0` is live on `8df84e2e3` (19:12:09 UTC); canonical release COMPLETE 19:16:52 UTC. Compatible Android `01a23d56`/runtime `7cf9` and iOS `01a23d54`/runtime `27981` are officially verified. Health/config returned 200 in 278/229 ms; both customer controls remain false and the private gate returns 404.

Android update `01a23d56`/runtime `7cf9` was adopted and correlated with source `8df84e2e3` at 19:22:36 UTC. One changed staged synthetic proof began 19:31:23 UTC. Target-runtime text differential passed, but the unchanged 60-second watchdog expired. Presentation completed with a 205.452 ms maximum slice; options remained incomplete with a 153.334 ms maximum slice. Both failed the below-50-ms requirement.

The private gate was restored false by `dep-dc8s9g61egvs73a0ug4g`, live 19:41:06 UTC. Config verified both customer controls false and private endpoint404. Customer presentation was never enabled and no new Android supplier search was submitted.

Source replay places options at 189,128 units in the first area merge; full options require about770,486 generator resumptions. These are operation counts, not native timing attribution. Computation metrics are wall spans including possible GC/descheduling; scheduler waits include concurrent work. No exclusive root cause is established.

Next correction: shared explicit resumable cursors on `fix/android-hotel-cursors-g2-20261203`, baseline `8df84e2e3`, to reduce nested resumptions and transient result allocation while preserving canonical predicates, comparison order, complete inventory/FX and cancellation. Existing 8-ms clock checks, 2,048-unit fallback, 60-second native watchdog and below-50-ms requirement remain. Parity tests, independent review, protected CI/delivery and actual native verification are required. No unchanged proof or supplier request will be repeated.

## Last genuine application evidence

PR7106 Android/source `492eeba81`: one New York city, December 25–29, 2026, 2 adults/0 children/1 room search returned genuine KAYAK sandbox inventory; 9 supplier responses all 200. Initial 3,720/final 10,203, Pool 1,065, Clear 10,203; details/internal popup/Back/criteria passed. Pool filtering still took 9.681 s, full facets 8.609 s. Responsiveness FAILED at 17:00 UTC; this is not acceptance of later code. Pre-final interaction remained unverified in that run.

Owner-run iPhone/source `827bb3d66`, update `01a23d22`/runtime `27981`: about 16 seconds and requested Pool/Clear/details/internal popup/Back checks reported working. Server returned 8,421 KAYAK sandbox offers, 7 supplier responses all 200. Exact displayed full/Pool counts were not supplied. This is owner-reported functional regression with server correlation, not independent physical capture or Android acceptance.

Earlier cache corrections PR7103/7105/7106 removed redundant work but failed actual Android responsiveness. Different supplier inventories/environment conditions prevent a controlled percentage claim. Exact references and evidence remain in STATE.json and local records.

## Boundaries

At the last successful control read, H1, old options and customer presentation were false, and the private probe had been restored false after the failed proof. Current effective controls could not be refreshed during the connection failure. Flight identity remains reverted. Main/production, supplier permissions, privacy/security, native binaries and unrelated work are preserved. No old source-guard/catalog/history/security/recovery queue is active. The earlier missed checkpoint cadence remains recorded honestly.

[Structured state](STATE.json) contains exact references, test scope, rollback and unfinished acceptance. Raw/private evidence stays local. [Previous cancellation handover](../../MISSION-CLOSEOUT.md) remains unchanged.

Publication failed: the postmerge checkpoint push could not connect to GitHub on443 (21.176 seconds). Last successfully published/read-back checkpoint is `33b5e14fa`; newer checkpoint `b52234924` and this failure record are local only. That pause is superseded by the owner’s explicit resumption; the publication failure remains historical evidence.
