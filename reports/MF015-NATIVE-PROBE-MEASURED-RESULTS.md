# Android native synthetic work measurements

Verified emulator: Preview0.3.0/APK53, runtime7cf9, activeOTA01a23366, PID6408, stagingAPI4eac. Same fitted AVD retained; normalapprelaunch/update only.

| Case | Input | Outcome | Callback elapsed | Queue wait | Max callback | Slices |
|---|---:|---|---:|---:|---:|---:|
| 3710 | 3710 | complete | 2.58s | 3.09s | 26.2ms | 304 |
| 10204 | 10204 | complete | 6.92s | 8.15s | 20.3ms | 824 |
| staged | 3710 | cancelled | 0.08s | 0.12s | 15.9ms | 8 |
| staged | 10204 | complete | 6.37s | 7.12s | 21.0ms | 766 |

All timingValidtrue; no invalid/capped collector rows. Staged first job cancelled at8slices withinputs-superseded; replacement completed329139units. The cancellation snapshot callbackPendingtrue precedes cleanup in source; it is not evidence of a leaked callback. No later observation for that oldjob occurred.

The fourth attempt, intended to test manualCancel during work, failed inauthorizing before any probeevent. No matched gateHTTPrequest was found after23:18:30UTC. At23:22, the same stagingIPv4address that connected at23:05 timedout from bothPC andemulator; currentIPv6lookup failed. This supports a renewed external-path prerequisite failure but does not establish its exact cause or rule out localpreparation. ManualCancel andbackgroundacceptance remain unverified; no repeat was made.

Callback elapsed is not pure CPU or FPS evidence. Fixture construction/freezing, fresh authorization and Reactcommit overhead are not included. Host/devicewallclocks are not aligned for clicklatency. Queuewaiting is a measured cost; its underlying mechanism is not yet proven. The original real-results pending stall remains unexplained. No new supplier request, identity workaround, production/main action or nativebinary occurred. Customercooperative/H1 remainfalse; privategatefalse rollback requested andruntimeverificationpending.

Closure update: the false-setting deployment dep-dc7ldpuq1p3s738dm51g reached LIVE at 23:27:41.670986 UTC on source4eac. A fresh staging config browser reload then timed out; runtime endpoint404 remains unverified. The emulator was independently observed still fitted, signed in on Profile and showing the retained terminal-failed fourth attempt. No retry was made.

Read-only results-input tracing is documented in MF015-REAL-RESULTS-INPUT-TRACE.md. It establishes intentional progressive page supersession, but no continuous restart-loop defect or original stall root cause.

Current closure supersedes the pending-runtime qualification above:7077source78798 canonicalCOMPLETE/WEB-only; independent configcooperativefalse/healthDBconnected and actualRenderHTTP404 atDecember2 00:35:03UTC verify privategateclosure. CurrentProfile remainscached/adminvisible; no newRun or supplierrequest. Fullnativeacceptance remains incomplete.

Oversight-copy note: bounded confidentiality/source-excerpt redactions and reference aliases may apply. The local original remains authoritative; see [availability](../evidence/EVIDENCE-AVAILABILITY.md).
