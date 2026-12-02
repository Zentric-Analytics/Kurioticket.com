# Android hotel baseline — staging 8d6c438

Verified December 1, 2026, 09:22–09:24 UTC. H1 remains disabled; no environment changes performed.

## Software and startup
Same preserved fitted emulator, installed Preview APK build53/version0.3.0. Downloaded active update01a230d9-747d-7945-ae04-0ca181c1e6ed, runtime7cf9b5771cae58bd5eda70aedd0856616c7b6910, preview channel, embedded=false. Actual startup log: health112ms/config84ms success. Existing renderer-relaunch permission already consumed; no further emulator restart, reset or reinstall.

Worker WEB release8d6c438a299289510ad193c04f8bcec4eda0c9a4 COMPLETE09:15:01.328965UTC. Public commit, health and database independently verified.

## Genuine search and navigation
One submission: New York city, December25–29,2026;2adults/0children/1room. Native initial/continuation correlation f31cf82a-7323-4711-8db7-3e36e531e1f1; server canonical request7f95b3a8-0a6e-4bfc-ad60-85b2de7e7296.
Nine parsed KAYAK sandbox initial/poll/metadata/page phase records all HTTP200, no403. Native first3782 offers and final10204 displayed. This is actual supplier sandbox inventory, not live bookable inventory.

| Boundary | Measured |
|---|---:|
| First batch transport terminal |17.551s|
| First state publication |17.597s|
| First viewport callback |24.605s|
| Final state publication |37.025s|
| Server initial request |16.122s|
| Server continuation request |18.433s|
| Server details request HTTP200 |6.066s|
| Details transport response bytes |6948|

Viewport callback is not exact first paint. Native/host/server clocks are not synchronized; compare relative spans, not absolute cross-device timestamps.

[Oversight redaction: Generalize selected-property label; preserve the explicit distinction between external referral and internal rate-panel checks. Detailed contemporaneous evidence remains in the local authoritative record.]

## Measured bottlenecks and qualifications
Server normalized3782 in203.612ms and6422 in289.196ms; serialization88.818ms/11,342,140bytes and145.679ms/18,280,292bytes. Pool acquisition maximum0.302ms: no measured pool queue bottleneck in these records.
Recorded cohort cache completions14 totaling886.542ms. Individual cache completions142 totaling20,308.045ms with one non-success. These sums span both requests, are not independent wall-clock contribution or complete mandatory-publication duration. Individual writes remain awaited on the H1-disabled path. Complete lifecycle evidence is preserved separately.
Source inspection shows details resolves the selected snapshot through getProviderResultWithContext, then independently reloads the same snapshot through getHotelSearchCohort. This is a concrete duplicate read/decode path; how much of6.066s each subspan costs remains unmeasured. Do not attribute the entire delay to it without an isolated measurement.
First state-to-viewport callback gap7.007s remains unexplained; no claim that Windows Node filtering benchmarks represent Android/Hermes rendering.

## Decision
Keep certified snapshot correction7060. H1 remains disabled until every section10C gate and current reader performance/integrity evidence is satisfied. Flight/car unchanged unexplained403 experiments remain stopped. No production/main changes, identity restoration, supplier contact or native build.

`n## Additional timeline partition`nInitial lastcohort cache completion09:22:35.350547 -> serialization09:22:45.012607:9.662s;76individual completions/sum9.384673s,allreported success. Continuation lastcohort completion09:22:53.446314 -> serialization09:23:04.827682:11.381s;66individual completions/sum10.923372s,one timeout. These intervals align with the awaited individual-write path, but include other post-cohort work and are not a controlled H1-on comparison. Final complete durable cohort is required independently of individual-row completion. Request-local details reuse addresses a separate duplicate reader cost.

Oversight-copy note: bounded confidentiality/source-excerpt redactions and reference aliases may apply. The local original remains authoritative; see [availability](../evidence/EVIDENCE-AVAILABILITY.md).
