# Deployments

Initial baseline: staging web ceff5db50/dep-dc6s72bl550s73bba39g; worker06863e77/dep-dc5dredbedkc73ek63kg; productionfcb4131/dep-dc22rs3bc2fs73evrgr0. No mission deployment triggered.

R02a: PR7046/dc3d8019 merged4377c4ed. Final staging deploy dep-dc73umd4pups73ahuci0 LIVE; primary worker action dep-dc73uk59el5s73carn00 now deactivated after identical-source deployment. Public config attests4377; health+DBconnected; WEB ledger COMPLETE03:36:14UTC Dec1. No native/OTA publication required for WEB unit, no production/main changes. MF004 tracks duplicate manual/worker coordination.

R01a PR7047 merged56b78ae75 afterall10checks. WorkerownsWEBdeploydep-dc74d5mq1p3s73dveod0 andOTA+WEB plan; nativefingerprints match delivered iOS62/Android53. No manualdeploytrigger. Actual finalsource/health/OTAadoption still pending.

December1 follow-up: PR7047 worker OTA+WEB COMPLETE, actual update UUIDs verified in release evidence. PR7048 merged a73fd3db, worker OTA+WEB COMPLETE, web dep-dc74q5cipgvc73faqo30 source/health verified. PR7049 merged3a65376d, worker WEB COMPLETE, dep-dc74vn15efls73f9hpsg source/health verified. PR7050 mergedab12361aba012be424e7b9794897bcd10300db88, worker OTA+WEB COMPLETE05:13:28UTC; webdep-dc75akrrjlhs738tsbc0 LIVE and public source/health/DB verified. Device adoption is separate and remains pending. No manual deployment after MF004.

PR7051 private software observations headbdf8b8456a6f90466a557462a0ef64680498965d submitted; CI pending. No delivery requested manually.

PR7051 headbdf8b8456 all applicable CI green; merged a982ce3796e093bdbf57a2762c529d9a16a69b75. Worker OTA+WEB DELIVERING, WEB action dep-dc75pq3rjlhs738vfp10. Await source, health, actual update UUIDs and device evidence; no manual trigger.

PR7054 merge34e3062b50667a8f1c7de67c14431895442ad63f worker WEB delivery COMPLETE06:51:14.232128UTC; public source, health and database verified. No native publication. PR7055 experiment only, unmerged.

PR7055 workerWEB completed07:39:18.800516UTC for eab867; publicsource/health/database verified. PR7060 draftb39 pendingCI, no delivery yet.
`nPR7061 mergef085fa3 afterallrequiredchecksand2independentreviews;worker deliverypending. No manualRenderdeploy;serveronly3files,no nativepublicationrequest.
`nWorker f085fa3 classificationWEB/stateDELIVERING independently observed09:49UTC; no OTA/native action requested; no manualdeploy.

Normal browser verified servedf085fa3 config09:53:58/healthok/databaseconnected09:54:09UTC. HostPowerShellCloudflarechallenge is separateingressresult,notnetworkfailureorKAYAKdenial. Workercompletionstillbeingchecked.

H1conditionalconfigurationtrial:soleflagfalse→true,stagingwebsrv-dabmo50jo6nc73881d60;Saveanddeployexistingf085build;configdep-dc79p36q1p3s73eetv1g@10:08UTC,pendinglive/runtimeacceptance. Worker sourcef085rowremainsCOMPLETE;configreleaseisrecordedseparately.


## PR7065 merge15:28UTC
All applicable CI green. Protected expected-head merge8d687569b, parents54a9bde/9163fef verified. Canonical staging delivery pending; no post-correction device claim. H1false/main-production protected.


## PR7065 staging web verified15:34UTC
Canonical deploydep-dc7efrl9el5s73d96stg LIVE15:34:35.141401Z. Fresh config exact8d687569b/envstaging/release15:34:38.061Z and health200/DBconnected15:34:56. Fingerprints unchanged7cf9Android/27981iOS, classificationOTA+WEB. OTA publication and installed performance acceptance pending. No duplicate deploy/native build.


## PR7065 actual Android acceptance
See reports/ANDROID-HOTEL-7065-ACCEPTANCE.md. Canonical5f93cf43:10204/9supplier200/details/internal-rate/Back/criteria PASS; options5459/12979ms vs7363/16867ms prior. Retain correction; residualblocking persists and R07 incomplete. WorkerCOMPLETE/OTAonly/Android01a23242active/iOS01a23240published. H1false/main-production protected.


## Freshdev7066preservation
Dev advancedcb9013991 after7066merge. Mergedconflictfreeinto7067, newhead89fad8b80 parents11250+cb901. Independentreviewverifies4hotelcandidatefilesbyteidentical11250 and18concurrentadmin/activityfilesexactcb901. AllfreshCI/localbroadchecksrequired; priorbasegreennotmergepermission. Concurrentcb901webdep-dc7f4d0m7kps73e63050buildinprogress, actionadoptedbyworker; no duplicatetrigger orconfigchangebythismission.


## Protected7067merge
AllapplicableCIgreen at89fad8b80, freshdevcb901/worktreeclean/mergeStateCLEAN verified. Expectedheadprotectedmerge succeeded d253db1ee; parentscb901+89fad8b80 verified. CanonicalstagingWEB/compatibleOTA andactualnewdeviceperformance pending. Integratedlocalroot6348/native2625/build/types/secretsPASS;18concurrentadminfiles preserved. No supplier/native/main-production actions.


## d253 canonicaldeliveryclaimed
ValidationPASSED/fingerprintsunchanged7cf9Android/27981iOS/classificationOTA+WEB. WEBactiondep-dc7fat6k1f9s73dk5ca0BUILD_IN_PROGRESS. No manualduplicate ornativeaction. Reviewed89fad8b80treeequalsd253dev exactly. Delivery/actualnewdeviceacceptancepending.


## d253WEBLIVE verified
Depdc7fat6k1f9s73dk5ca0LIVE16:32:58.026772Z; fresh16:34:15health200/DBconnected/configexactd253/envstaging/releaseTimestamp16:33:00.478Z. FreshRenderH1falseUIread/remasked, noenvmutation. Samefittedemulatorretains10204oldresults. CompatibleOTApublicationandactualnewperformancepending.


## PR7067 actualAndroid acceptance
2026-12-01T16:50:48.171089+00:00 — See reports/ANDROID-HOTEL-7067-ACCEPTANCE.md. Canonical41ef0448:3710→10204/10supplier200/exactcriteria/details/internalrate/Back/facet972→10204PASS. Options2302/6024ms vs5459/12979ms prior; residualblocking remains. Pre-finaldetailsexecutionNOTproved. Retaincorrection/R07IN_PROGRESS. WorkerCOMPLETE/Android01a23278active/iOS01a23276publishedunverified. H1false/main-production protected;7052DRAFT_HOLD.


## PR7070 ready checkpoint 2026-12-01T17:53:48.337592+00:00
29acd8320READY; localnative2661/root6356+21DBskip/types/build/secretsPASS; activityguard5PASS+175routes2014signals. BothpinnedPreviewfingerprintsmatch. Allindependentreviewfindingsfixed. Requiredready_event46708004614/backend46708004852/hotelPG46707450439live. No merge/deploy/activation/newdeviceacceptance. See R07-COOPERATIVE-IMPLEMENTATION-REPORT.md.


2026-12-01:7070 protectedmergedc8f7251d; canonical WEB dep-dc7h4hvavr4c73d8jfcg LIVE18:35:23. Browser exactsource/staging/maintenancefalse/cooperativefalse and DBhealthPASS18:36:06. Canonicalunchangedfingerprints ios27981/android7cf9; OTAstillDELIVERING, no nativeactions. MF014 draft7071 bf0e992bd: local272PASS6PGskip; actualisolatedPG CI46716635451/job142890385811 278PASS0skip with real UPDATE/CTE/nextval rejection and unchangedprogression; independent17PASS/secretsPASS. RemainingCIrunning/mergeheld. Androidsameprocess3548/build53/cached10204 preserved; newOTAandnewacceptancepending.


2026-12-01T19:32 checkpoint:7071mergeda3fe04acd/all6728CIpass/workerdep-dc7hvsgjo6nc73e6sq70LIVE19:31:01/canonicalNO_DELIVERYCOMPLETE19:30:38/noWEB-OTA-nativeactions/newworkernormalNO_CHANGEcycles. Mergedfilepatches10/10matchreviewedhead; directlocalparent/treefetchstillTCPblocked. App/webc7 and mobile7070updatesunchanged/coopflagfalse/H1false. MF016localcleanaecff0f62validated2666native/types/19focused/secrets/independent14, notpushedordelivered. FullmissionACTIVE; MF015offlineactualnativeboundedobservabilitynext.

## PR7076 WEB release

Source cc7f78cdd3325d0c6c1414f549741b49470cac26; Render dep-dc7lt7jrjlhs73d0trr0 LIVE at December2 00:00:38.439514UTC. Canonical COMPLETE/PASSED at00:00:48.291133UTC. Only WEB action recorded; no OTA/native action. Worker readiness verified exact source, health/config safety and desktop/mobile rendered commit markers. Fresh browser config/source/cooperativefalse and health/database connection independently verified. No manual duplicate deployment, worker setting, main or production change.


## December 1, 2026 — catalog bounds milestone

PR7077 canonicalCOMPLETE/PASSED/WEB-only00:34:44UTC, Renderdep-dc7md3e1egvs7392t9m0LIVE00:34:35/source78798. OnlyWEBaction; noOTA/native. Runtimeconfig/health/privategate404 independentlyverified.


##7078 delivery and7079 integration

7078protectedmerged75b69e4d/finalallCIgreen; onlyWEBdep-dc7ncth5efls73e10q8gLIVE01:41:53/canonicalCOMPLETE01:42:02;runtime75/cooperativefalse/healthDBconnected/privateactual404verified. NoOTA/native.


##7079 operational acceptance

7079protected0fc/workerLIVE01:58:53/canonicalCOMPLETE_NO_DELIVERY/noactions. Web75unchanged/main71a893fresh.

7081delivery checkpoint: worker2c LIVE2026-12-02T04:14:33.352492Z; canonicalCOMPLETE/PASSED/NO_DELIVERY/zeroactions. Web09LIVE unchanged. Startupactive/dev2c observed with source-fieldqualification. Afterdeployment normalShellnavigation confirmedconnectiontimeout/noHTTPstatus; actualhistoricalCLI NOT_RUN, R11fullcatalog NOT_RUN. No guardwaiver/manualdeploy/settings/OTA/native/prod/main action. See reports/R10-7081-DELIVERY-AND-ACCEPTANCE-STATUS.md. FullmissionACTIVE.

Draft7082/head4b0a6de/treef79ef85d published exacttestedlocaltree. Clean offlineinstall resolvedjunction buildgate withoutconfigchanges: normalTurbopackbuildPASS,6372testsPASS21DBskip0fail,sequentialfulllintPASS8unchangedwarnings,tsc/secretsPASS. Ledger/security/migrationCIpassed; samehotel/backend/required runsactive. KeepdraftpendingallCI/reviews/freshprotection. WEBonlyclassification/no runtimeactions. Productionhostscope meansnostagingtimingclaim. FullmissionACTIVE.

7082all6initialCIgreen/6372root21DBskip/308PG0skip/44browser. Freshsource/base/main/protection/threadsverified; markedREADYsamehead4b0a6de/tree f79ef85d. Newtransitionrequired46818108831/backend46818108999live, no merge/deploy. Missionfrontmatterstalesafetyclaimsreconciled. SeparateNodeResponseprobe8PASSshowscloneeagerencoding; requirementsrecorded, notruntimecandidate. MissionACTIVE.

7082protectedmerged5d/tree f79/parents2c+4b exacttestedcorrespondence; all8CISUCCESS/final6372root21DBskip/308PG0skip/44navigation, freshprotection/source/reviewsverified. Canonical5dactiveVALIDATING/heartbeatadvancing; web09/worker2cstillLIVE, no manualkick/env/OTA-native/supplieractions. Candidateartifactprotectedtreebound, notlivecatalogaccepted. SeparatelocalResponsecontrol9a6 has26equivalence+1confirmedpreinstalledhookgapwitness; unselected/no routeadoption. FullmissionACTIVE.

7082canonical5dvalidationPASSED,classWEB,DELIVERING; oneactualWEBBUILD_IN_PROGRESSaction/no OTA-native rows. Existingworkertriggered exactwebdep-dc7r5gu8bjmc73cklm40 source5d, actualpre_deploy_in_progress. Old09stillLIVE; no duplicatekick/settingschange/runtimeacceptance. Follow samehandle.

7082WEBLIVE5d/dep-dc7r5gu8bjmc73cklm40/canonicalCOMPLETE-PASSED-WEB/exactoneWEBLIVEaction/no OTA-native. Actualworkerrecordedsource/safety/HTMLreadiness andreadonlyapprovedDBidentity/0unfinishedmigrationsPASS. Artifactprotected+deployedtreebound. PChealthabort/noHTTP,IABShelltimeout+errorpagepolicy,EdgeCDPfocusfailure: no command/preflight/catalog/historicalCLIrun. No unchangedretry/guardswaived. Native/supplierrecoveryandfullschema/PITR/capacityunproved. FullmissionACTIVE.

Oversight-copy note: bounded confidentiality/source-excerpt redactions and reference aliases may apply. The local original remains authoritative; see [availability](evidence/EVIDENCE-AVAILABILITY.md).
