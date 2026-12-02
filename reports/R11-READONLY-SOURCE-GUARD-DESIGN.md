# Read-only source verification — candidate requirements

Status: design only, no product implementation selected. Fresh remote dev remains b1a52755a5574ef321a29927b0aee21d9530d81e; main remains71a893bee24f53f2ab5c037f05e33f12f012becc. Current staging weba7 and worker2c are distinct deployment identities.

The existing catalog and historical-ledger CLIs both use porcelain `git diff --quiet HEAD -- .` with a2-second/64KiB bound. Git2.39.5 can automatically refresh the live index after computing the comparison result, causing extra work and a lock side effect. This is an operator diagnostic defect; it is unrelated to Android's upstream403 or network timeout. The source predicate must not be replaced by a stat-only plumbing check, a disabled auto-refresh configuration, or a larger timeout simply to obtain acceptance.

Investigate a confined private-index comparison in isolated owned fixtures first. It must retain the existing comparison's content, mode, staged, deletion, symlink and unmerged semantics, while preventing any write or lock on the application index or shared Git metadata. A private `GIT_INDEX_FILE` alone is insufficient evidence: split-index/shared-index behavior, alternate Git directories, configuration, attributes/filters, index flags, symlink/hardlink races and object availability must be addressed or rejected explicitly.

Required proof before selecting this design:

1. Run real installed Git on owned synthetic fixtures, with no application imports, DB or supplier calls. Compare clean, stat-only, real equal-length content change, staged change, staged/worktree cancellation, mode, symlink-target, deletion, intent-to-add and unmerged states against the original predicate. Unsupported platform cases remain explicit skips.
2. Preserve the original index content hash, device/inode/size/modification/change times and lock-path state across every candidate invocation, including timeout, output overflow and child failure. Reading can affect access time; directory metadata changes from owned recovery cannot be called universally unchanged.
3. Reject unsupported or split indexes before Git. Bound bytes, entries, process time, output and private disk artifacts. Validate source/index identity before and after comparison; reject a concurrent change. Never reuse a private snapshot as fresh live acceptance.
4. Disable unrelated inherited raw trace outputs without changing functional configuration. Do not print raw argv, index paths, configuration values, credentials or customer information. Any helper/filter activity must remain authorized and bounded.
5. Use owned asynchronous process supervision with graceful termination before forced cleanup where feasible. Forced termination can leave artifacts, so prevention of writes to application metadata is mandatory; successful process-group cleanup alone is insufficient.
6. Review source/equivalence/security independently. If the candidate cannot satisfy these conditions under unchanged limits, reject it and evaluate a separately specified, stricter immutable-source contract. Do not select an incomplete approximation.

Only after isolated proof, regression coverage, latest-dev preservation and protected validation may a product correction be proposed. Staging's committed preflight and full catalog collection remain unaccepted until an actual corrected deployment and all existing source, runtime, DB, migration, safety and artifact gates pass. No live application-repository Git probe follows directly from the recovered lock.

The diagnostic artifact was preserved at `.git/kt-diagnostic-recovery.2Kuk4j/preserved-index.lock` after reviewed fresh identity/holder checks. Its before/outcome records remain private beside it. Index hash and checked identity matched across recovery. Attribution is strongly corroborated, not exclusive or race-free. No guard retry followed.

References: [Git2.39.5 porcelain diff](https://raw.githubusercontent.com/git/git/v2.39.5/builtin/diff.c), [Git diff semantics](https://git-scm.com/docs/git-diff/2.39.0), [Git index format](https://git-scm.com/docs/gitformat-index), [Node child processes](https://nodejs.org/api/child_process.html).
