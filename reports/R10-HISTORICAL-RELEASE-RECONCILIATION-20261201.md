# Current read-only historical release projection

December 1 follow-up independently verifies an iOS publication from stranded source `bb28437316ed7d406360a2e915fc841b582d18e2`: update `01a21f1f-0bd4-7268-8256-6b00d05fcaea`, group `8342c42d-d7b8-4d4e-9494-f8c23b8db9ce`, created November 27 at 22:27:38.068 UTC, runtime `27981e57481f1ff4f79037bb8b38ad5f1ccd7739`. Pinned read-only EAS update:view verifies the full source hash. This proves artifact/source publication, not publisher identity, physical adoption or the cause of missing ledger action.

Fresh read-only ledger queries still show BB and FF (`ffb80675c71cd9b183fbc2fce7bc32c30c71e850`) as DELIVERING/PASSED with null completion/progression. Each has only one WEB action. Exact recorded staging Render deploys are currently deactivated with matching source hashes. Preserve last-recorded WEB state and its timestamp separately from current remote state: BB recorded LIVE; FF recorded BUILD_IN_PROGRESS. Deactivation does not establish current health.

The pure report projection is **historical ledger reconciliation incomplete**, with delivery partly verified. BB has independently verified iOS publication; Android remains unknown. FF's mobile publication remains unknown. Do not interpret either as proof that publication failed. Missing action rows and missing legacy scalar IDs are not proof that an OTA never occurred. Both sources are verified ancestors of current dev a3fe, but descendant completion does not complete them.

Current a3fe is recorded COMPLETE/NO_DELIVERY, validation PASSED, progression2602, no delivery actions. That is its orchestration outcome, not deployed app identity, complete historical coverage or production readiness. The staging app/web remains separately observed c7ac; worker source a3fe is a separate workload.

Evidence: `R10-F19-HISTORICAL-PURE-PROJECTION.json`, `R10-bb284-ios-publication.json`, `R10-preview-history-safe-groups.json`. The bounded EAS list covers two pages of fifty group presentation rows; message prefix selected a candidate, and update:view verified its full source. List descriptions omit commit hashes/timestamps. No other candidate does not prove non-publication, cover deleted updates or cover other branches. The initial zero extracted rows in page0-safe were an unsupported extractor shape, not an empty history.

Independent evidence review passed with these qualifications. No operational ledger rows, progression pointers, notifications, publication, services or settings were changed. F19 remains open for an independently reviewed, idempotent disposition/read-model implementation that preserves original facts and prohibits publication side effects. Corrected CLI operational acceptance is still separate and unperformed.

# Historical checkpoint below

The references to dev8d687 and the 7067 pipeline below describe the earlier checkpoint, not current deployment identities.

# Historical staging release reconciliation

Read-only current-release-ledger inspection December1,2026 confirms originalF19 remains open. bb28437316ed7d406360a2e915fc841b582d18e2 remainsDELIVERING/PASSED/nullcompletion; WEBdep-dc504r7f3r2c73d0lbvg actionLIVE, lastaction22:25Nov27. ffb80675c71cd9b183fbc2fce7bc32c30c71e850 remainsDELIVERING/PASSED/nullcompletion; WEBdep-dc501qdg1s2s7382o09g actionBUILD_IN_PROGRESS, lastaction22:15Nov27. NoOTAaction on eitherinspectedrow. Bothsourcesareancestors ofcurrentdev8d687.

IndependentRenderget_deploy exactstagingservice: bb284deployfinishedNov27T22:24:32.146445Z/currentstatusdeactivated/updated22:36:08.527117Z; ffb806finished22:19:43.670657Z/currentdeactivated/updated22:24:32.145504Z. Deactivation isnotcurrentlivehealth or proofOTApublication. Preservehistoricalforensicliveevidence and currentdeactivatedstate separately. No duplicateOTA established. Otheroldernative/failedrows surfaced; theywere notchangedorclassifiedascomplete.

Currentorchestrator completion writes consolidated evidence and actions; legacytop-levelrender_deploy_id/render_deployed_sha/eas_update_id areacceptedbyledgertransition butnotpopulatedinthispath. Nulllegacycolumnsdo notbythemselvesmean deploymentfailure. SinglelegacyOTAcolumnalso cannotexpress currentseparateiOS/Androidgroups cleanly. Correct operationalreadmodel mustuse action/evidence/source identity and time-qualifiedremoteobservation.

Nextdesign: auditableidempotentstaging-onlysuperseded disposition with exactdescendant/deliverycoverage proof, preserve originalincomplete/failurefacts, distinguish observedremoteterminalaction from fullreleasecompletion, and preventrepublication/nativeactions duringhistoricalreconciliation. Need isolatedDB tests/independentreview/explicitrecordmutationplan before anyoperationalwrite. Noledgerrows/services/settings changedinthisinvestigation. Current7067deliverypipeline remainsseparate.
