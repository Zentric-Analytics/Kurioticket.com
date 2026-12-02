# Bounded Git source-guard diagnosis

Current source investigation baseline is exact devb1/tree3f in the clean local worktree `work/kurioticket-staging-source-preflight-20261202`. No implementation change is selected. The staging target remains weba7/treea471, distinct from the worker2c and current development QA commit.

Actual committed no-connect preflight failed before database acquisition. The exact `git diff --quiet HEAD -- .` probe timed out in2020.01ms with the unchanged2000ms limit. `git ls-files --modified` returned empty in1440.63ms; that is not HEAD/index/content equality. The timeout cause remains unresolved.

Independent source review found repository attributes contain only text/EOL rules and no tracked `.gitmodules`. Effective service-local, system/global and environment configuration remains unverified.

Next bounded staging diagnostics:

1. Read installed Git version and only allowlisted effective configuration names/origins for fsmonitor, attributes, external/trusted diff/textconv drivers, filters, submodule ignores and partial-clone/promisor configuration. Report presence-only relevant environment overrides. Never print arbitrary configuration, URLs, helper command values or environment dumps.
2. Measure HEAD↔index and index↔worktree separately under the same2s/64KiB bounds. Record clean/changed/timeout/error and elapsed time. These diagnostics cannot substitute for the committed preflight.
3. Only if still necessary, run one exact-command diagnostic with child-only Trace2 and the same hard budget. Retain bounded trace privately and emit allowlisted stage/child counts and timings, never raw arguments/configuration. No further unchanged retry-as-acceptance.

Keep the committed guard failing closed. No source reset/cleanup, index refresh, timeout increase, replacement weaker check, TLS/network/configuration change or catalog collection is authorized by this plan. Any correction requires a confirmed cause, preserved security equivalence, regression tests, independent review and protected validation.

Technical references: [Git ls-files](https://git-scm.com/docs/git-ls-files), [Git diff controls](https://git-scm.com/docs/git-diff), [Git configuration sources](https://git-scm.com/docs/git-config). Local source review is not effective Render configuration evidence.
