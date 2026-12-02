# Copy-on-write publication prototype

The later copy-on-write candidate is promising in a local synthetic full-path benchmark and remains unadopted. This supersedes only the prior candidate-selection status; the original prepared-only API experiment remains evidence that avoiding Response cloning alone did not deliver a reliable gain.

Whole-child CPU sampling found recursive projection, its callbacks and repeated production-host checks among substantial costs. This includes startup, a baseline control, warmups and validation, so the samples are not exact timed-stage percentages. Hotel accounting was comparatively small in that run. The candidate retains unchanged branches of the private parsed JSON snapshot and allocates changed containers only. Array entries and changed object fields use own data properties. Producer ownership is still severed by canonicalization before awaits, and final revision, filtering, status/accounting and history semantics remain authoritative.

The clean three-path round `R09-shared-publication-three-paths-02.json` has 27 cases: 500/3,779/10,205 offers, live-only/retained/revoked modes, and original Response/COW Response/COW prepared paths. Fresh sequential children, two warmups and five samples per case, rotating order; no concurrent local tests or build/type jobs. Every case matches original final body, metadata and history exactly. Baseline/candidate source text and hashes are retained.

| 10,205 synthetic offers | Original Response | COW Response | COW prepared |
|---|---:|---:|---:|
| Live-only | 247.23 ms | 244.10 ms | 241.05 ms |
| Sandbox retained | 590.23 ms | 467.14 ms | 421.83 ms |
| Sandbox revoked | 435.72 ms | 347.94 ms | 321.03 ms |

Most of this local gain comes from projection changes. Prepared JSON adds a smaller improvement and requires additional route/session API qualification. RSS is whole-child lifetime memory, not per-request peak or total allocation. No Android, provider/network, production or capacity improvement is established. The earlier three-path round briefly overlapped a reviewer test run and preceded own-array-property hardening; it is historical support rather than the clean final comparison.

Nineteen local differential tests and 21 existing policy/storage regressions pass. Both independent source reviews found no confirmed ownership/security defect under the private canonical snapshot invariant. Special property names, nested arrays, first/middle/last/consecutive removals and repeated producer references are covered on both entry paths. Final TypeScript and independent final-suite status is recorded in the checkpoint artifact when complete.

Next gates: establish the actual producer ownership contract and remaining alternative comparison; verify real route preparation, operational-session headers and Next response behavior; retain legacy fallback and final revision/accounting semantics; complete independent review and protected release checks before adoption. Generic root/object redaction remains outside the existing array-member projection contract and must not be implied.

No route uses the new factory. No remote publication, deployment, mobile update, supplier search, provider identity or feature control changed. The fitted emulator remains signed in on Profile with the old failed probe. R10 CLI and R11 full catalog operational acceptance remain unperformed under the recorded normal Shell connectivity gate. Full mission ACTIVE.
