# Rollback

Each implementation unit needs a concrete independent rollback before integration. Disable H1 before reverting to incompatible readers. No broad speculative rollback.

H1 audit correction: disabling the flag prevents future Android progressive deferral but cannot restore already missing individual rows. Preserve compatible durable-fallback readers through the last possibly deferred publication plus30-minute cohort TTL, with allowance for in-flight publication, or separately verify a complete drain/backfill before incompatible reader rollback. Canonical web/iOS already defer independently of H1, so H1false alone is insufficient. No rollback executed.

PR7060 strict-reader requirement: retain compatible readers until maximum outstanding cohort AND marked-individual expiresAt, accounting for late optional writes/in-flight work. Existing unmarked individuals become marked atomically with new certification. Old/nonmarking writers must drain; no rollback executed.

PR #7061 rollback: server-only request-local cohort reuse, no data format or schema change. Revert only its merge through a fresh dev PR and normal CI/worker delivery if necessary; retain PR #7060 certified readers and writers. Returning to 8d6c438 restores duplicate reads but remains certificate compatible. Do not roll back main/production or unrelated PR #7058 work. H1 is currently false. If activation occurs later, apply the documented flag rollback before any incompatible reader rollback; do not assume disabling H1 removes existing certified rows.

H1trial precautionaryrollback:acceptanceincomplete,notconfirmedpersistencefailure. Flagfalse saved10:16:20;configdep-dc79st59el5s73csc0p0pendinglive. Sourcef085 unchanged,allcertreadersretained. Verifyruntimehealth/flag before nextwork.


2026-12-01 newestcheckpoint:7070cooptrialFAILED/MF015, onlyflagfalse rollbackpublicverified c7ac/dep-dc7hlsff3r2c739ukf30LIVE19:12:10/health19:12:52; nativefailclosedsyncusable10204/facet972ClearPASS, configreadscontinue8stimeout. ActualAndroidf7ca10supplier200/detailsstate3.46secbeforefinal/ratepopup/BackPASS. iOS01a232e6/build62owner8421~16sec/navPASS matchedcanonical238575c6/exactcriteria/SearchHistory11112ms/8supplier200. MF016separatelateabortbug reproduced4FAILbefore, correctedlocalcommitaecff0f62; native2666/types/focused19/secrets/independent14PASS, notdelivered. 7071READY6728requiresfreshcurrentheadCI. FullmissionACTIVE; no supplieridentity/native/main/production/H1 changes.

## PR7076 artifact retention rollback

This unit changes CI/tooling only and creates no live schema or application data. A protected source revert can remove the writer/upload step while preserving previously retained evidence; it cannot erase prior proof. Do not treat artifact removal or expiration as a valid live comparison. No mobile/runtime or supplier rollback is required. H1/customer cooperative/private probe remain false.


## December 1, 2026 — catalog bounds milestone

7077 changes only tooling/staticquery andCI; no live schema/data or persistent settings changed. Protectedrevert is source-only. Expectedartifact/query fingerprints must match restoredsource; never compare with mismatched oldartifact.


## Diagnostic lifecycle checkpoint

7078/7079notmergedordeployed: no live rollbackneeded. PreserveH1/customercooperative/privateprobefalse; supplieridentityreverted/main71a893/productionuntouched. Do not roll back currentworkingweb/iOS for diagnosticCI.

7082COWretain: allsource/CIandWEBreadinessgatespass; no verifiedregression. PCconnectivityfailurepredatesdeliveryandisnotCOWregressionevidence. Ifactualregressionisestablished, useisolatedfollowuprevert/fixthroughprotecteddevCI/stagingworkflow; no manualhistoricaldeploy/settingschangeorproduction/native/DBrollback. COWhasno schema/credential/clientchange. No rollbackexecuted.

Oversight-copy note: bounded confidentiality/source-excerpt redactions and reference aliases may apply. The local original remains authoritative; see [availability](evidence/EVIDENCE-AVAILABILITY.md).
