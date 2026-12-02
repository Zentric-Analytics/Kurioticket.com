Current outcome: worker WEB COMPLETE09:54:02UTC; Android refreshed genuine10204 inventory/details1484ms/internalratepopup/BackcriteriaPASS. See ANDROID-HOTEL-F085-ACCEPTANCE.md. H1false; gate audit in R06-H1-CONDITIONAL-ACTIVATION-GATES.md.

# Hotel details correction — PR #7061

PR #7061 merged into dev as f085fa3bdd4b95ca0895e95af898cd41f4d54749, from reviewed head d1223a314be145a09aed36761cd574927c81c7c1 and unchanged base 8d6c438. The existing release worker is validating delivery. Staging acceptance of this correction is pending; H1 remains false.

A genuine Android hotel details request on the preceding staging source took 6,066 ms. The route resolved the selected offer from a durable snapshot and then read and decoded that snapshot again for sibling rates. The actual-module regression reproduced two reads of the same immutable chunk. The correction reuses one complete, expiry-validated generation within the request and preserves both same-property rates. A nonzero-read assertion ensures the test does not pass through process memory.

This is a three-file server/test change. Existing generic callers retain their result/context shape; the specialized details helper alone requests the decoded cohort. Legacy fallback, complete chunk validation, expiry, criteria/provider matching, ownership, production sandbox policy and public projection remain intact. No process cache, schema, mobile artifact, supplier identity or feature-flag changes were introduced.

Validation: root suite 6,329 passed, zero failures, 21 database-dependent skips; focused route/readers 25 passed; TypeScript, lint, secret scan and production build passed. Two independent reviews found no blocker, with 33 and 32 focused tests. All applicable GitHub checks passed, including PostgreSQL integration, cache recovery, journey integration, mobile/desktop return navigation, platform parity and backend regression.

The first local full run had two browser setup failures when a concurrent build recreated .next CSS. Both unchanged failed suites passed afterward (17 and 7 tests), as did the full suite run after the build. No unrelated source or assertions were changed.

The PostgreSQL workflow's synthetic 10,205-row legacy upgrade measured 493.855 ms; its already-marked sequential scan took 3.984 ms. These are isolated CI measurements, not Render capacity or customer latency.

Removing duplicate reads does not establish how much of the observed 6,066 ms it eliminates. Verify worker completion and public source/health/database before measuring genuine Android details again. Reuse existing inventory only while its original snapshot remains valid; do not extend expiry. Keep flight/car denial experiments stopped and main/production untouched.



Oversight-copy note: bounded confidentiality/source-excerpt redactions and reference aliases may apply. The local original remains authoritative; see [availability](../evidence/EVIDENCE-AVAILABILITY.md).
