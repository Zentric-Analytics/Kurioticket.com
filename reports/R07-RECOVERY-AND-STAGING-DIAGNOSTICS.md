# Native hotel recovery and bounded staging diagnostics

## Latest verified acceptance supersedes dated checkpoints
PR7067/d253delivered; Android01a23278 functional10204/10supplier200/details/internalrate/Back/facetPASS. Options2302/6024ms measured; residualblockingopen, retaincorrection. Fullreport ANDROID-HOTEL-7067-ACCEPTANCE.md. iOS01a23276publishednotyetverified. H1false/main-production unchanged.


## Current status (supersedes dated checkpoints below)
PR7065 delivered and Android01a23242 actual acceptance PASS for10204/9supplier200/details/internal-rate/Back/criteria. Option derivation improves to5459/12979ms from7363/16867ms but remains majorblocking. Retain correction; R07 incomplete. Full evidence reports/ANDROID-HOTEL-7065-ACCEPTANCE.md. iOS01a23240 published; adoption pending owner reopening. Prior01a23201 physicalhotel8308/navigation PASS. H1false/main-production protected.

## Historical integration candidate checkpoint
PR7064 targets dev. Reviewed head16c8e8480 is based on540fd714 and preserves PR7062/7063 guest-source reconciliation and operational credential refresh/handoff behavior. Three independently reversible commits: d8b07ebff recovery,5ae993bc5 diagnostics,16c8e8480 shared-runtime release classification. No delivery or installed acceptance is yet claimed.

## Confirmed defect and correction
A retained hotel destination selection exceeding the existing authority expiry returned a local pre-supplier422. The UI offered a generic retry even though replaying that proof could not recover. Only status422 with exact whitelisted LOCATION_RESOLUTION_FAILED now yields safe Edit search/reselection guidance and suppresses unchanged Retry. Partial inventory and dates/occupancy remain. Authority binding, expiry checks, supplier identity and authorization remain intact.

## Diagnostic scope and limits
Exact staging-origin native foreground handles emit fixed phase/stage allowlists, numeric timings/counts, platform and first-party UUID correlation. Per-handle limits are64 observations overall and8 per phase/stage; scheduling samples250ms, capped60s/240ticks. Monitors stop on abort/background/dispose; non-monitor observations check current foreground and abort state. Clock, scheduler and sink failures preserve required work. No criteria, offer IDs, URLs, storage contents, tokens or raw errors are logged.

Observations cover actual hotel option/filter/sort/visible-price memo evaluations; session-await JS scheduler drift; details handler/effect/session/fetch/response/state-publication boundaries and details interval drift. Monotonic markers allow comparison within one JS runtime. Handles retain immutable correlation. Details diagnostic ID is local-only and adds no wire header/payload/route parameter. Correlation-only changes do not trigger details enrichment again.

Memo evaluations may include repeated or abandoned React renders. Session-await timings include JS scheduling and do not prove native secure-storage execution time. Handler entry is not physical touch time; state publication is not pixel paint. No new results-state-to-viewport scheduling monitor is provided. Existing presentation diagnostics remain separately qualified.

## Verification so far
Both independent source reviews cleared corrections. Actual details-effect VM regression confirms no metadata-only refetch and preserved abort/refetch on criteria changes. This is execution of the actual source effect under a hook harness, not mounted-screen acceptance.

Integrated build passed. Integrated native suite2609 passed. Pre-rebase root6341 passed/21DB skipped; integrated root still running at this checkpoint. Root/native types passed before final release-only entry. Secret scan passed. Full release suite255 passed/4DB skipped after CI caught the missing shared-runtime classification entry; no test/gate was weakened. Final applicable CI remains required.

## Delivery and acceptance boundaries
Classifier OTA+WEB; helper-only future changes also trigger OTA evaluation. No native targets, packages, binary configuration, database schema, supplier identity or H1 flag changes. Canonical worker runtime/fingerprint compatibility verification remains required before Preview publication. Keep H1 false and rejected Android flight/car supplier experiments stopped. Keep same fitted emulator running without reset/reinstall/restart. Main and production remain protected.

After compatible delivery, independently verify actual active installed update and staging identity, then perform approved minimum hotel recovery and timing acceptance. Do not repeat already completed website searches or unexplained supplier-denial experiments. Required expired-selection recovery must be evidenced through ordinary reselection; no proof expiry extension or authorization bypass.

## Final local regression and release correction
Integrated root6344 passed/21DB skipped; integrated native2609 passed; build passed. CI caught a missing mobile-shared-runtime registration for the new helper; added one exact allowlist entry, retaining all delivery and native restrictions. Helper-only classification OTA+WEB independently verified; release suite255 passed/4DB skipped, independent runtime-delivery6 passed. Finalhead16c8e84807cacf007af40e5b7dd7c7d25e35980b. PR7064 ready, applicableCI stillpending. No delivery claimed.

## Separate current security check
GitHub Dependabot API confirms94 open alerts:9critical,32high,48medium,5low. Code scanning returned404/noanalysisfound plus scope notice; secret scanning returned404. Their counts remain unknown. No permission expansion requested/performed, and no secret values fetched. Existing native-sensitive security draft7052 remains held at its approval boundary.

## Historical resource-pressure evidence (read-only)
Render09:57–10:15UTC spans the recorded H1-off baseline, configuration deployment and H1 trial. Sampled MAX CPU web0.1927273core of1core; PG0.060677867core of0.1core. Web per-series memory max860872700bytes versus2147483600limit; PG154460160versus268435460. PGactiveconnections max11. These samples do not establish sustained resource exhaustion in that window, but cannot exclude short bursts, waiting/network/storage delays or native JS scheduling. Deployments overlap the window; do not interpret cold/warm memory variation as a causal H1 effect. No new search or load test was submitted. Sanitized timestamp/value evidence: R07-recorded-search-resource-metrics.json.

## Integration complete; delivery pending
All applicable PR7064 checks passed. Backend CI also6344pass/21DBskip. Final fresh-dev/head verification CLEAN: base540fd714,head16c8e8480, cleanworktree. Expected-head merge succeeded2026-12-01T14:14:53Z into dev54a9bde77576d85842a31d2c71c560b9b4525293; verified parents540fd714+16c8e8480. Canonical worker detected exactmerge and is VALIDATING at14:14:57.880552Z. No manual duplicate deployment, native action or installed acceptance claimed. Continue worker exact-source validation, fingerprint/runtime checks, deployment and compatible Preview adoption.

## Delivery progress
Canonical worker validation PASSED and independently generated Android7cf9b5771cae58bd5eda70aedd0856616c7b6910/iOS27981e57481f1ff4f79037bb8b38ad5f1ccd7739 fingerprints for54a9bde, matching installed-compatible baselines. Renderdep-dc7ddagm7kps73e1a940 build succeeded14:18:04UTC. Predeploy reported84existing migrations, none pending, and required-table/schema verification passed14:19:40UTC. The two additional migrations belong to preserved prior dev work; this PR introduces no schema migration or prefix index. Deployment update_in_progress14:19:48.906749Z. Reloaded authorized Render env page confirmed saved H1false; revealed only that non-secret flag then remasked; no environment changes.

## Exact-source web deployment verified
Renderdep-dc7ddagm7kps73e1a940 LIVE14:21:15.316709UTC. Normal in-app browser fresh health14:21:37.477UTC ok/database configured+connected. Public mobile config environment staging, releaseReadiness.commitSha54a9bde77576d85842a31d2c71c560b9b4525293, releaseTimestamp14:21:21.080UTC, expectedstagingservice. No website supplier search repeated. Compatible Preview publication and actual installed adoption remain pending. Main independently unchanged71a893bee24f53f2ab5c037f05e33f12f012becc.

## Parallel held security refresh
Existing draft7052 refreshed conflict-free with dev54a9bde, head1b8af06d5a4bf5cba320d7ace22c9f29a76969d1 and pushed only to its draft branch. Independent review verifies current-dev ancestry, exactly4 package/lock files in diff, byte-identical remediation to reviewed3eb4b5. Fresh root/native audits each0 findings; targeted dependency-security22pass. No current-base full regression/export/installed acceptance claim. Remains draft/OPEN and ANDROID_NATIVE+IOS_NATIVE+WEB, no OTA candidates; no merge/ready/automerge/native publication. Updated PR description explicitly separates historical full validation from current lightweight checks. Current dev itself remains root6/native12 findings; default-branch (dev) Dependabot94 is a different inventory.

## Compatible delivery and actual Android adoption
Worker COMPLETE14:30:25.583217UTC. WEB actionLIVEdep-dc7ddagm7kps73e1a940; OTA groups iOSd5ce52a3-63df-4e6c-9f9e-7c7a6f2de3b6/Android886675ce-c749-4189-b1aa-56d147e6627b. Read-only EAS update:view verifies actual Androidupdate01a23203-5df7-709e-8212-ea689c4ac1f4/runtime7cf9 and iOS01a23201-63e6-7798-8b66-c5080407538f/runtime27981, both exact54a9bde messages.

Normal AndroidHome→recentappcard resume triggered available/downloaded/activation in7.172s. New buildlog14:33:30.324UTC verifies Androidactive01a23203/runtime7cf9/preview/embeddedfalse. AppPID3548 unchanged; ADB independently APK0.3.0/build53. Build bridge reports unavailable, not assumed53fromOTA. Health125ms/config118ms success. Privatebootstrap14:33:32.799584225UTC source54a9bde reports matchingsoftware (clientreported, notattestation). No reset/reinstall/emulatorrestart/newbinary. Visiblehome startupPASS.

Timed recovery test prepared without supplier submission: cityNewYork selected14:35:03.880UTC, Dec25–29/2adults0children1room verifiedvisible. Wait>=14:51UTC fornormal15minuteauthorityexpiry; then one local422 UX check and fresh ordinaryreselection/genuinehotelperformanceacceptance. No token or routeproof captured/persisted. OwneriOSactive-update evidence requested asynchronously; no newphysicaladoptionclaim.



## Current iOS correlation and held security CI update
Ownerreports0.3.0/build6/Previewstaging. Privatebootstrap14:42:52.453804452UTC source54a9bde reports expectedactive01a23201/runtime27981/preview/OTA, nativeBuild62fromios-bundle. This is time-correlated client-reported software, not physicalbinaryattestation; build6vs62discrepancy and directin-appprefix/runtimeconfirmation remainpending. Evidenceios-01a23201-staging-provenance.json. No iOSsearch requested yet.

Refreshed7052allapplicableCIgreen, actualroot6344pass/21DBskip/native2609pass,AndroidMetroexportandPGreturn/releasechecksPASS. Draft/HOLD/no nativepublication remain. Current-baseiOSexport/fingerprint and installedbinaryacceptance notclaimed. GitHubAPIverifiesdefaultbranchdev; priornewreportdefault-mainlabel corrected. Originalsource/auditobservations retained ashistorical and currentregisterfields reconciled without closingremainingacceptance.

## Actual Android recovery and hotel acceptance
Normal cityselection14:35:03.880UTC retained unchanged until onesubmit14:51:51.503UTC. Nativea7914b18-f868-4b6e-8b95-e136dd851102/canonicald3edfc4b-a0e0-488b-8f68-3f72bf184625 returned422 atnative458.940ms. Actionable reselect-in-Editsearch message shown, no unchangedRetry; single recovery action opened Editsearch preservingDec25–29/2guests1room. Its tiny label was not legible at fittedscale, but code identifies it asEditsearch and actual action openedthecorrectmodal. OrdinaryfreshNewYorkcityreselection14:53:42.359UTC retainedallcriteria, onesubmit14:54:03.794UTC launchedanewexecution.

[Oversight redaction: Generalize property/room and cancellation labels; preserve aggregate timings and navigation outcome. Detailed contemporaneous evidence remains in the local authoritative record.]

## Confirmed options-construction bottleneck; correction next
Actualmemo durations: first3805 hotel-options7362.656ms/filter2.731ms/sort68.921ms/visible24prices83.378ms. Final10204 hotel-options16867.416ms/filter11.038ms/sort285.189ms/visible24prices68.054ms. Continuationsessionawait8397.373mscoincideswithJSsamplerlag8147.348ms; this does not establish nativeSecureStoreexecutiontime. Finalstatepublicationprecedes16.867soptionswork; it is NOTfinalpixelpaint. DelayedratepopupeventeventuallyopenedafterJSbecameresponsive; no discardedtapclaim.

NextsmallJS-onlyunit: invocation-local boundedreuseofrepeatedlocale-textnormalizationduringoptionsbuilding, preservingnormalizationorder/labels/counts/filtering/ordering/pricebehavior. No session/globalcache, supplieridentity/auth/HTTP/H1change. Independentdesignreviewacceptsentry-boundpluscharacter-admissionbudgetanduncachedfallback; functional/parity/work-reductiontestsandrealAndroidvalidationrequiredbeforeclaimingperformancefix.

## iPhone owner-run hotel correlation
Owner reports~20seconds/8308visible,normaldetailsandBackpreservingcriteria. Canonicala388b563-9290-4741-a349-4108c3ef4f30 onstaging54a9bde recordsNewYorkDec25–29,2026/2adults0children1room,8308SUCCESS,storedlatency10206ms. EightmatchingKAYAKsandboxhotelresponseHTTP200. Actualsearchmetadatareports01a23201/runtime27981/iosbundle62/preview/OTA and agreeswithAppStoreConnectPreviewbuild62. OwnerreportedTestFlightbuild6matchesseparateproductionrecord. This is strongtime/count/criteria/softwarecorrelation, notdeviceattestation; nativeiOSconsolememo timingsarenotavailablefromserver. Internalroom/ratepopupnotexplicitlyconfirmed. No repeatsearchrequested.

## Optimization candidate PR7065
Branchfix/native-hotel-filter-derivation-20261201 based54a9bde, committed9163fef06. Fourfiles:privateoptionshelpersplusboundedtextlookupandtargetedtests. Lookuponecalculation,4096entries/262144key+valuecodeunitadmission,uncachedfallback. No global/session/authcache orchangednormalization/labels/counts/sort/price/filterbehavior. Beforecorrectivechange redtest recorded530611lowercalls@10204 (419@8); corrected26@both.35focusedtestsPASSincl4098distinctinputs,Unicode,admissionlimits,freshcalls andcompleteper-ratecounts. Tworeviewersclear (35/28independenttargeted). Build/nativepathTS/secretsPASS,fullnative2618PASS;rootfullrunning. SourceclassifierOTA;canonicalworkeraddsexact-sourceWEBreadiness. PRdraft7065; no merge/deploy/postfixperformanceclaimyet.


## PR7065 staging web verified15:34UTC
Canonical deploydep-dc7efrl9el5s73d96stg LIVE15:34:35.141401Z. Fresh config exact8d687569b/envstaging/release15:34:38.061Z and health200/DBconnected15:34:56. Fingerprints unchanged7cf9Android/27981iOS, classificationOTA+WEB. OTA publication and installed performance acceptance pending. No duplicate deploy/native build.

Oversight-copy note: bounded confidentiality/source-excerpt redactions and reference aliases may apply. The local original remains authoritative; see [availability](../evidence/EVIDENCE-AVAILABILITY.md).
