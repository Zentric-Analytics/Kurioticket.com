# Read-only staging diagnostic Git source guard

Live staging catalog capture, capture summary and historical-report callers use
the private comparison pipeline. Deployment and target acceptance still require
fresh protected-release, artifact, runtime and safety gates. The disposable CI
catalog mode retains its owned, writable checkout behavior.

`createPrivateGitSourceGuard` runs a fixed internal task with a two-second work
deadline and bounded failure cleanup. Source acceptance requires both
`result.ok === true` and `result.value.clean === true`. Execution success alone
does not mean that the source is clean. The predicate remains working tree versus
HEAD; it does not establish a clean index or absence of untracked files.

The caller must independently attest the executable SHA-256 and compiled runtime
paths. These are reviewed internal policy, never CLI or environment overrides.
Factory shape validation is not attestation. Environment selection happens before
serialization and excludes unrelated credentials and trace destinations.
The original PATH is retained privately and checked before/after the task;
its first executable Git must resolve to the attested executable. Relative,
empty or ambiguous effective PATH entries reject instead of being normalized.
Every PATH component is validated, including unused trailing components. Real
and effective UID/GID must match before relying on access checks.

The fixed staging profile selects `/usr/bin/git` SHA-256
`2540879925a6881e3877ff7e3330746ba3027b04edf16a3a12dccd1644c4f32d`,
`/etc/gitconfig`, `/etc/gitattributes` and `/usr/lib/git-core`. Separate web and
worker descriptor fingerprints matched this official Debian Git 2.39.5 package.
Its build rules and pinned upstream path handling corroborate the system paths.
This is official-HTTPS/vendor-build provenance, not GPG verification,
reproducible-build or shared-library attestation. Service-role gates admit only
the existing staging web service and Preview worker; production and CI cannot
select this live profile. Original overrides and effective files are still
validated at each execution. Node 24.14.0 and24.14.1 have separate test coverage.

Captured external config/default attributes are consumed privately. Git still
reads live worktree attributes through held worktree/index anchors to preserve
index fallback. Before/after presence and content checks detect changes but do
not create an atomic or adversarial lease. Shared ancestors bind identity, mode
and ownership; actual repository directories and nearest input parents retain
full stability checks.

The observed staging web checkout is shallow and omits its local `config` file.
Complete metadata inventory must positively establish config absence before it
becomes an empty layer; present directories, links, unreadable or changing files
still reject. System/global configuration retains its existing precedence.
A captured `shallow` file is copied verbatim into both private contexts before
any Git startup. The supported subset is 1–1,024 unique nonzero lowercase SHA-1
object names, each followed by LF (at most 41,984 bytes). Empty files and other
formats reject; absence is distinct from presence. Original shallow bytes and
metadata are rechecked, and private presence/content must match the captured
manifest. No fetch, unshallow, graft or replacement override is performed.
Cleanup permits a known partial shallow file within that bound only after its
existing ownership/no-writer checks; successful comparison requires the exact
captured file set. Existing work/command deadlines and aggregate budgets remain.

The private index preserves its captured racy threshold conservatively and has
an exclusive private lock. Both creator-tracked groups register before source
writes. A responsive group leader runs task code in a non-detached executor; a
separate supervisor terminates writers and verifies bounded artifact cleanup
before completion. Creator fallback waits for both groups to have no live writers.
External leader destruction, hostile detached descendants, joint creator and
supervisor loss, observation-to-signal races and uninterruptible I/O remain limits.
The conservative racy floor can add content checks and reject more than the
original predicate; it does not claim universal return-code or work equivalence.

Acceptance limits include 8 MiB captured file bytes and 4 MiB charged metadata.
Independent captures can temporarily retain up to 16 MiB file bytes and 8 MiB
charged metadata before their combined check, plus repository, index, context and
JavaScript allocations. These charged limits are not a measured heap/RSS bound.

CI extracts only one hash-pinned Git 2.39.5 executable from the official Debian
package into a private temporary directory. It installs no system package and
uses no provider, database, mobile publication or live service configuration.
Only fixture paths/digests are published to the CI job environment. Git execution
overrides are scoped to the test step, preserving checkout post-action settings.
This fixture is not evidence of the deployed binary or compiled paths.

Staging invocations require an approved commit and tree. Obtain them from
independently verified artifact/deploy provenance; do not derive them by running
the old original-index predicate or retagging an earlier catalog capture.

```sh
node scripts/staging-catalog-readonly.mjs --staging \
  --expected-source "$APPROVED_SOURCE_SHA" --expected-tree "$APPROVED_TREE_SHA" \
  --expected-query "$APPROVED_QUERY_DIGEST" --check

node services/preview-release/historical-report-cli.mjs --staging \
  --expected-source "$APPROVED_SOURCE_SHA" --expected-tree "$APPROVED_TREE_SHA" \
  --source "$HISTORICAL_SOURCE_SHA" --check
```

Check mode verifies source/target guards without opening a database connection.
Catalog check mode additionally loads the driver to verify dependency packaging;
historical check mode retains the existing lazy database-driver import.
Catalog-summary invocations also require `--expected-tree`. Source guards finish
before PostgreSQL imports/connections or private capture reads. Historical output
includes the executing source tree separately from the historical sources read.

Remaining gates include fresh post-delivery runtime identity, complete
failure-transition/capacity acceptance and actual R10/R11 staging acceptance.

## Private failure categories

The two operator-only diagnostic CLIs retain their generic nonzero failure
messages and may append one fixed source-guard reason. The reason is limited to
the existing actor categories or `unknown`; it cannot authorize source acceptance,
change a deadline, or expose a raw error, path, environment or actor result.
Only module-branded failures from context validation carry this advisory field.
Unknown values and exceptions collapse to `unknown`, and arbitrary error fields
cannot forge the brand. A reported `worker-failed` still does not identify the
internal task phase; a reported `timeout` does not authorize increasing its budget.

## Latest observed phase diagnostics

The fixed private Git source task emits short versioned ASCII markers on its
existing stdout pipe. Only that module's actor collects them. All stdout bytes
still count toward the existing 65,536-byte bound before parsing; generic tasks
retain their prior behavior. The parser retains only a prefix of a closed marker
vocabulary and discards malformed, unknown, oversized or truncated lines.

On failure, the actor may add one optional `phase` enum. Collection freezes at
the creator's failure boundary before fallback cleanup, so delayed output cannot
alter the failure snapshot. Supervisor cleanup may already have started.
Synchronous marker-sink exceptions are best-effort; actor stream errors and
raw-byte enforcement remain unchanged. Branded errors and own-data checks carry
only the allowlisted reason/phase to the private catalog and historical CLIs.
These may print `CATALOG_SOURCE_GUARD_PHASE` or `PREVIEW_SOURCE_GUARD_PHASE` after
the existing fixed failure and category lines. No paths, source bytes, config,
arbitrary stdout, credentials or exception text are exposed.

A phase is the latest **observed** instrumentation marker, not proof of the
failing operation, elapsed time, exclusive stdout origin or source cleanliness.
Pipe buffering can delay delivery. Descendants can inherit stdout; this design
assumes the trusted source task keeps helper output separately captured. It does
not authenticate stdout. Missing or truncated CLI output is indeterminate; the
existing CLI failure-exit behavior does not promise to drain stderr. Acceptance
never depends on diagnostic phase/category. The 2,000-ms deadline, byte limits,
ownership, cleanup and exact source checks are unchanged.
