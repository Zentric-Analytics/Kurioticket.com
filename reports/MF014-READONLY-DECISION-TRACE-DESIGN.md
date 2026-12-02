## Protected integration — newest

7071allcurrent6728CIpassed inclrequired46724624315/backend46724624399/hotelPG46723922529/releasePG46723922539/security/migration. Freshdevc7/main71/cleanbranch/admin7072preserved/zero reviewthreads andexpectedheadmergepassed. Merged a3fe04acd24946e60890dfe0d30e4434a374642e. Canonicalworkerauto-deploydep-dc7hvsgjo6nc73e6sq70 UPDATE_IN_PROGRESS. NormalizedGitHubmergedfilepatches10/10exactlymatchreviewedcandidate. DirectpostmergegitfetchTCPfailed; localparent/treeverificationpending. Do notclaimdelivery/operationalCLIacceptanceyet ortriggerduplicate. No liveCLI/manualledgerwrites.

# Current implementation checkpoint

Draft PR7071/headbf0e992bd is based on c8f7251d. CLI/snapshot/default/explicitactive repair safeguards implemented and independently reviewed. Local service272PASS6PGskip; actual isolated PostgreSQL CI46716635451/job142890385811:278PASS0skip, including real UPDATE/writableCTE/nextval rejection, unchanged progression and released connection before remote ancestry. SecretsPASS. No schema/role/environment/credential changes; no live decision-trace execution. Other CI gates pending; hold merge during7070staging acceptance. Historical proposal text below describes discovery, not current implementation absence.

# MF014 — read-only decision trace can repair release progression

Status: confirmed in isolated reproduction; not corrected or operationally exercised. R10/F19 remains open.

## Verified source and reproduction

At devb82896bea, decision-trace.mjs constructs PreviewOrchestrator, calls deriveDecision() and prints mutationPerformed:false. The same method checks completedCurrentDevProgressionCandidate() and can call reconcileCompletedCurrentDevProgression(). The ledger implementation performs UPDATE preview_release, assigns nextval(preview_release_progression_order_seq) and updates updated_at. README promises that this CLI performs no ledger writes.

An isolated test in work/kurioticket-readonly-release-trace-20261201/services/preview-release/decision-trace-readonly.test.mjs supplies synthetic current/completed/missing-progression rows and only mock adapters. In both active and dry-run configurations, default deriveDecision invoked the mock repair once; the required zero-write assertion failed (actual1/expected0). Evidence MF014-readonly-trace-reproduction.log. No actual database, Render, GitHub, EAS or supplier call occurred. This proves a reachable source defect, not a historical live mutation or inventory incident.

Do not execute the existing decision-trace CLI against an operational database until corrected and validated. Its claimEligibility reader is SELECT-only; the progression repair is the confirmed write path. Other diagnostic/readers need a capability audit rather than an assumption that a method named derive is pure.

## Independent architecture review

The historical DELIVERING rows should first get a pure status projection: historical incomplete; WEB deployment replaced; OTA completion unverified. Neither descendant ancestry nor later COMPLETE alone proves all-platform delivery. Operational state mutation can affect lastSuccessful, native/OTA gaps, claims/leases and recovery selection. SUPERSEDED is not universally terminal; distribution reconciliation can reopen it. No ordinary application/admin release reader surfaced in the inspected source. Do not fabricate historical COMPLETE or republish artifacts.

## Proposed narrow correction for independent review

1. Make decision derivation read-only by default; active cycle explicitly opts into its existing progression repair. Preserve current repair ancestry/CAS checks and worker behavior. Do not reuse a configuration mode string as permission to mutate during diagnostics.
2. Detect/report a pending repair without applying it. Distinguish observed progression from an unapplied proposal; do not label an observed-only trace as an already-repaired worker outcome or grant claim eligibility from hypothetical state. Consider an explicit PROGRESSION_REPAIR_REQUIRED diagnostic operation until the active cycle repairs it.
3. Run CLI ledger reads on one connection inside an explicitly READ ONLY transaction, preferably repeatable-read for coherent snapshots. Expose only query capability to the diagnostic ledger, release/rollback on success and failure, and bound transaction lifetime. Database enforcement should reject accidental future writes even if an application guard regresses. Never change persistent database/session defaults on the service or role.
4. Keep the active worker's operational cycle outside that read-only transaction. No schema migration, ledger-row reconciliation, service repurposing, mode/credential change or delivery is proposed.
5. Reassess the read-only CLI configuration requirements and error redaction, but do not broaden credentials or print configured secrets. Tests import a side-effect-free runner; no environment/connection work should occur merely by importing it.

Alternatives: a full separate decision implementation risks policy duplication; a boolean that skips only today's UPDATE without a database/capability boundary is weaker; merely removing mutationPerformed:false leaves a misleading read-only tool that still mutates. Select the smallest shared policy implementation with an enforced read-only execution boundary after review.

## Required tests and delivery gates

- Both reproduced modes pass zero-write assertions; repair-required observations remain explicit and inputs unchanged.
- Active cycle still performs permitted progression repair with original ancestry/CAS guards; ordinary no-change/native/OTA/distribution priorities remain unchanged.
- Instrumented transaction tests prove READ ONLY before any read, rollback/release/close on every error/success path, no write/claim/status/publication/delivery capability, and no raw credential/payload output.
- Representative isolated PostgreSQL test proves writes are rejected by the actual read-only transaction and coherent reads remain possible. Use existing approved scratch/CI conventions; never seed live release rows.
- Independent review, freshdev reconciliation, applicable unit/integration/root/CI and controlled staging delivery. No native publication or manual ledger mutation. Keep PR7070 delivery/acceptance independent and prioritized.

Prepared isolated branch fix/readonly-preview-decision-trace-20261201 atb82896bea. Only a failing regression test is currently uncommitted; no production source correction exists yet. Root node_modules is a junction to the validated R07 dependency tree for read-only test resolution: do not npmci/install/remove through that junction. No mobile dependency tree is linked or required for these pure .mjs tests.


## Independent design review refinement

The separate reviewer supports readonly derivation by default and explicit active-cycle repair. Prefer fetching the immutable currentdevSHA first, collecting the needed ledger snapshot in a short READONLY transaction, closing it, then doing remote ancestry comparisons. Do not hold repeatable-read snapshots across GitHub retries. If a smaller implementation retains network work inside the transaction, it must independently bound overall and idle lifetime, not just SQL statement time.

A possible capability-limited snapshot adapter supplies existing shared decision logic with captured lastSuccessful, pendingOTA, currentrow/repaircandidate, per-platform delivered/recovery states, pendingdistribution, and read-only eligibility observations for bounded candidate sources. Preserve observation/source/ancestry timestamps and distinguish unapplied repair from observed progression. Do not duplicate authoritative decision policies or expose write/delivery credentials to the diagnostic runner.

Actual isolated PostgreSQL must reject UPDATE, sequence advancement and writable CTEs through the boundary. Success, SQL/GitHub failure, timeout and cleanup failure must safely release the connection; import must be side-effect free and errors must redact connection/provider data. These are implementation gates, not completed tests. No production source fix exists yet.


Currentheadbf0e992bd finalCI: all applicable checks passed, PR7071DRAFT/CLEAN and zero reviewthreads observed18:48UTC. Remains intentionallyunmerged during7070stagingacceptance. This is code/isolatedCI verification, not operationalCLI acceptance or historicalledger reconciliation.


Deliverynowverified: a3fe canonicalNO_DELIVERYCOMPLETE19:30:38/PASSED/noWEB-OTA-nativeactions. Workerexacta3fe deploydep-dc7hvsgjo6nc73e6sq70LIVE19:31:01; newworkernormalNO_CHANGEcycles19:30:57/19:31:56. No operationalCLI/manuallyeditedledgerrows. Source10/10mergedpatchesequalreviewedcandidate; directlocalparent/treefetchstillfailedTCP. FullR10/historicalprojection/operationalCLIacceptanceremainopen.
