# H1 conditional staging activation — gate record

Prepared December1,2026, before any flag change. Authority: owner mission attachment78281, section10C. Both independent source/gate reviews found no blocking integrity defect. H1 is stillfalse at preparation.

## Exact scope and procedure
Staging workspace [internal resource; role documented locally]; web service [internal resource; role documented locally], Kurioticket-web-staging. Sole planned mutation: service-local HOTEL_DEFER_INDIVIDUAL_WRITES string false → true. The flag is absent from render.yaml; retain service-local Dashboard configuration and every other variable, group, secret, source and worker mode unchanged.

Use Dashboard Save and deploy for the existing f085fa3 build, as documented by Render; do not rebuild, change source or trigger a second source deployment. The source release worker is already COMPLETE, so this is an isolated configuration release rather than a competing source deployment. Record its separate deploy ID and source. Configuration save is not runtime activation: wait for live/healthy sourcef085 and verify flag plus observed response-before-optional-write behavior.

Immediate rollback: set only the same flag to string false and Save and deploy the existing compatible build. Verify live source/health/database and runtime behavior. Disable on integrity, compatibility or acceptance failure. Retain7060/7061 certified readers/writers, mandatory cohorts and database state. False does not cancel already queued tasks or erase certified rows. An incompatible source rollback requires maximum outstanding cohort AND individual expiry plus in-flight drain or separately verified recovery.

## Prerequisite assessment
| Section10C condition | Evidence |
|---|---|
| Relevant readers/writers compatible | Both independent reviews of certified publication and strict details/location/redirect/continuation readers; two reviews of request-local details reuse; regression suites passed. |
| Mandatory cohort atomic and complete | Captured-generation immutable-extension validation; transactional manifest+lookup CAS and legacy marker upgrade; fail closed on rejected certification. Actual PostgreSQL18 insertion/update/divergent/expiry races and restore passed. |
[Oversight redaction: Generalize property and room labels; retain gate evidence and limitations. Detailed contemporaneous evidence remains in the local authoritative record.]
| Ownership/expiry/snapshot boundaries | Separate operational owner/HMAC binding; PostgreSQL journey/ownership regressions; stale/corrupt/expired/malformed certificate and legacy fallback tests. Certificate metadata grants no ownership. |
| Representative database integrity | Actual PostgreSQL18 fullschema82migration/cache dump-restore, cross-process races and10205-row atomic upgrade; all applicable CI green for7060/7061. |
| Measurable H1-disabled baseline | Same-sourcef085: firststate17.176s/viewportcallback24.983s/final43.953s, serverinitial15.808s/continuation18.071s/details1.484s. Separate session-preparation7.779s remains. |
| Isolated configuration | Only one service-local boolean. No environment-group, supplier identity/key, database, native artifact, worker mode or production mutation. |
| Documented rollback | Above; strict readers retained and deferred-task/expiry qualification explicit. |
| Intended staging only | Workspace/service IDs above, currentpublicsourcef085 and health/database verified; direct H1false UI observation. |
| No production changes | No main/production mutation in this unit. |

## Old-writer drain evidence and its limit
The last pre7060 web deployment was replaced by8d6 around09:15UTC. Currentf085 worker completed09:54:02UTC and subsequent actual search provenance identifies f085. Render metadata specifies one instance; minute instance-count samples09:10–10:04 are allone. No explicit SIGTERM/old-PID exit line was returned by application-log search, and no remote OS process enumeration occurred.

Render documents routing to the new instance, SIGTERM to the original after60seconds, then forced termination after the configured shutdown delay (default30seconds; ordinary supported maximum300seconds), before the deploy sequence completes. The old-writer drain conclusion uses completed platform deployment, the bounded lifecycle, elapsed time well beyond that bound, sole-instance metrics and current-process provenance. It is an operational inference backed by the platform contract, not a claim of directly observing an oldPID exit. Both reviewers were asked to assess this strengthened/qualified evidence before mutation.
Source: [Render deployment lifecycle](https://render.com/docs/deploys#zero-downtime-deploys).

## Post-activation acceptance
Use one freshly verified NewYork city selection, Dec25–29,2026,2adults/0children/1room. Correlate native/server/supplier request IDs. Verify partial/final completeness and genuine supplier200, exact details/rate popup during and after loading, Back/criteria, private ownership binding and expiry. Distinguish server persistence improvement from the unresolved native session/render delay. No flight/car403 retry or identity restoration.

Record flags, source, configuration deployment, runtime diagnostic timing, outcome and retain/disable decision. Any unexplained supplier403 stops that experiment without retry.

Unresolved separate findings: MF009 sandbox price-breakdown inconsistency, MF013 expired-selection generic recovery,7.779s native preparation delay and future prefix-scan scalability. These are not represented as fixed by H1.
Configuration semantics: [Render environment variables](https://render.com/docs/configure-environment-variables#in-the-render-dashboard).


Both independent reviewers explicitly accepted the qualified platform-backed old-writer drain evidence and final gate record. No remaining prerequisite blocker identified; proceeding under section10C without a new routine permission request. No flag change had occurred at this entry.

At10:08UTC saved only HOTEL_DEFER_INDIVIDUAL_WRITES=true on intended staging service using Save and deploy. Separate configuration deployment dep-dc79p36q1p3s73eetv1g; savedvalueindependentlyrereadtrue/remasked. No newsourcebuild/workerchange/productionaction. Runtime activation and acceptance still pending. Immediate sameflagfalse Saveanddeploy rollback remains ready.

Trial disposition: required live details-before-final-publication acceptance remains unproven despite partial UI at click. Native final event10:12:55.508 precededclick10:13:05.846 andserverdetailsstart~10:13:15.975. No observed integrity failure. Both independent reviewers recommended precautionary flag-only rollback. Sole flagfalse saved/verified/remasked10:16:20;configuration rollback dep-dc79st59el5s73csc0p0 pendingLIVE. Sourcef085/certified readers retained. Do not repeat supplier searches merely to justify rollback.

Oversight-copy note: bounded confidentiality/source-excerpt redactions and reference aliases may apply. The local original remains authoritative; see [availability](../evidence/EVIDENCE-AVAILABILITY.md).
