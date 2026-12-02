# Current checkpoint — historical reproduction retained below

MF010/MF011 corrected and delivered in PR7060; PR7061 details reuse also delivered and accepted on Android. H1false; current complete gate assessment and isolated activation/rollback procedure are in R06-H1-CONDITIONAL-ACTIVATION-GATES.md. Earlier red/uncommitted/draft statements below are historical evidence and superseded.

---

# H1 activation audit and reproduced snapshot regression

H1 remainsfalse. The owner mission section10C grants conditional staging activation only once every prerequisite is proven; no activation has occurred.

Independent review found and a deterministic isolated test reproduced MF010. PublishA, pause an olderA+B final manifest write, publishA+B thenA+B+C, resume the olderA+B write. With individual rows absent, a fresh actual providerResultCache reader returnsnull for exactC. This confirms a durable completeness defect, not a supplier authorization or emulator failure. The red regression is currently uncommitted on fix/hotel-snapshot-publication-monotonic-20261201.

A process-local lock is insufficient across workers. A count-only guard cannot establish inventory/value preservation. A CAS must protect the exact captured generation; decoding by rereading the mutable alias would weaken its proof. Manifest+lookup must publish atomically with correct first-insert contention handling.

The initially proposed semantic-superset validation plus CAS and generic individual fallback is NOT yet accepted as a complete correction. Review found two fallback hazards: the current fallback receives onlyoutcome.results and may lose same-property sibling rates; conflicting values rejected at cohort level could be reintroduced by individual upserts, which have reader precedence. Existing process-local hotel caches must also preserve coherent snapshot values and criteria. A final contract must certify full exact inventory/rates across durable and in-memory readers, including stale subsets, incomparable continuation candidates and conflicting immutable offers.

Next design work: evaluate an immutable semantic union with bounded optimistic compare-and-publish, or fail closed for irreconcilable conflicts, with no supplier identity/timeout changes. Preserve the existing10-second bounded persistence budget and avoid compression inside long transactions. Test PostgreSQL interleavings, initial insert races, CAS contention, propertyOffers, exact cold details/location/redirect, expiry/corrupt chunks and both alias forms. Do not silently claim correctness from the isolated red test alone.

Rollback correction: H1false prevents future Android progressive deferral, but cannot backfill old missing rows. Canonical web/iOS already defer independently. Retain compatible readers for all outstanding cohorts through the last possible affected publication plus30-minute TTL and in-flight allowance, or prove a complete drain/backfill. Drain all old non-CAS writers before activation.

The H1-off Android baseline is preserved:10,204 rate offers/949properties;19.292s firststate/26.755s firstviewport callback/38.167s finalstate; post-loading details/internal-rate/Back pass. Immediate details while continuation loads remain an activation acceptance requirement. MF009 rate-breakdown inconsistency remains separately qualified.

Evidence: evidence/R06-overlapping-publication-red.log; source modifiedhotelDeferredReaders.test.ts; independent review19existingfocusedtests passed but did not cover this ordering.


Oversight-copy note: bounded confidentiality/source-excerpt redactions and reference aliases may apply. The local original remains authoritative; see [availability](../evidence/EVIDENCE-AVAILABILITY.md).
