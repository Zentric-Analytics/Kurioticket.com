# Android admin return and bounded source-guard trace

The same fitted emulator was independently observed on signed-in Profile, with logout and the admin synthetic panel visible. The panel retains the earlier terminal-failed result. PID6408 remains running. A bounded1500-row sanitized log read found no build observations, so the active OTA was not reverified. Staging TCP failed after3093ms (exit1): no HTTP response or new KAYAK403 was observed. No probe or supplier search was repeated.

The staging weba7/pf4mj Git guard diagnosis measured HEAD/index clean in5.83ms and index/worktree stat differences in9.75ms. Three reported-modified samples have identical raw bytes to their indexed blobs; this does not prove full source or filtered equivalence.

Independent review required trace-target isolation and asynchronous owned-group supervision before any trace. Corrected Windows tests:7PASS/3Linuxskips. Actual isolated staging Linux controls:5PASS/1Windows-onlyskip/0fail, including normal descendant cleanup45.17ms, timeout506.50ms, overflow42.71ms and a realGit configured/inherited raw-trace-file negative control. Only owned synthetic children/private fixtures were used.

One exact `git diff --quiet HEAD -- .` Trace2 diagnostic retained7584bytes in memory and timed out at2016.99ms under the unchanged2000ms work limit. Cleanup succeeded, no output overflow occurred, and only sanitized allowlisted projection was persisted. Tree traversal consumed1350.569ms (nested unpack-trees1350.687ms); a later index refresh was entered but had not completed. Both read-index/preload stages were small.4234entries were read/preloaded twice. No child-start event was observed before timeout; that does not establish universal helper/filter absence.

This localizes the current operator preflight failure to source verification before database access. It does not establish why the deployment checkout needs this work or prove source cleanliness. The committed guard remains unchanged and fail-closed. Full catalog capture is NOT_RUN. No timeout increase, manual index refresh/reset, configuration/security change or collector retry was performed. The automatic index-refresh side effect discovered below qualifies this statement.

An initial control-command encoding error failed before test execution and was corrected; a saved-summary projection quoting error was also corrected. The actual Git trace was executed once.

References: [Git Trace2](https://git-scm.com/docs/api-trace2), [Node child-process lifecycle](https://nodejs.org/api/child_process.html). Source/test controls are operational diagnostics, not a replacement source validator.

Main, production, supplier identities and H1/cooperative/private-probe gates were untouched. Postmeasurement independent interpretation is pending. The full R01-R11 mission remains ACTIVE.

## Automatic refresh side effect — correction

Git2.39.5 computes the diff result and then may call `refresh_index_quietly`, acquiring an index lock, re-reading and refreshing the index before returning. The trace matches that path. Thus the earlier blanket assertion that the diagnostic made no index changes was too strong: no manual refresh was requested, but porcelain itself can perform one. Group cleanup alone does not establish filesystem cleanup.

Read-only lstat at08:42:23UTC found the510744-byte index timestamp07:38:50UTC and an owned, regular, nonsymlink zero-byte index.lock timestamp08:38:33.802UTC, consistent with this trace. No before-hash or exclusive lock ownership proof exists. The lock remains untouched; no further application-repository Git command is permitted by this checkpoint. No catalog capture or guard retry occurred.

Independent source review found `GIT_OPTIONAL_LOCKS=0` does not guard this direct Git2.39.5 lock call chain. Disabling diff.autoRefreshIndex or substituting basic plumbing can change stat-only semantics and is not an established equivalent correction. Next work is a reviewed narrow recovery procedure and isolated tests of a fully bounded private-index/read-only source-verification design; no live workaround is selected.

Primary source: [Git2.39.5 builtin diff](https://raw.githubusercontent.com/git/git/v2.39.5/builtin/diff.c), [Git diff auto-refresh documentation](https://git-scm.com/docs/git-diff/2.39.0).

A bounded same-UID process/descriptor inspection observed7processes,90descriptors, no Git process or holder, no access denial, and one vanished descriptor. This is not race-free attribution. The temporary summary and Git index are on different filesystems, so no cross-filesystem move was attempted. An independently reviewed same-filesystem quarantine then stopped before any mutation: the timestamp Date assertion differed by1ms between ordinary and bigint Stat representations. No recovery directory, index hash read, rename or removal occurred. Exact nanosecond evidence must resolve that representation difference before a revised recovery.

## Reviewed recovery completed

At08:47:50UTC, a same-inode ordinary/bigint/bigint/ordinary read showed stable exactmtime/ctime1796200713801984236ns, device2097308/inode12625135. Ordinary Date rounded to.802Z, while BigInt Date truncated to.801Z. The failed expectation was explicitly replaced with these newly verified exact values after independent review; earlier evidence was not retroactively assigned nanosecond precision.

At08:48:43UTC, fresh bounded inspection again observed7same-UIDprocesses/90descriptors/no Git process/no holder/no denied access (one vanished descriptor). The unchanged exact zero-byte single-link artifact was renamed into newly created private same-filesystem `.git/kt-diagnostic-recovery.2Kuk4j/preserved-index.lock`. Before/outcome JSON records were retained privately beside it. No copy/unlink fallback or deletion was used. The source index SHA256 and device/inode/size/modification/change times matched before and after quarantine; the original lock path was absent afterward. This verifies index preservation across recovery, not retrospectively before the initial diagnostic. `.git` directory metadata necessarily changed and index reading may affect access time.

Attribution remains strongly corroborated, not mathematically exclusive or race-free. No Git guard or catalog command was retried after recovery. Further live porcelain probes remain prohibited until a read-only equivalent design is tested and independently reviewed. Main/production/native state and feature/supplier boundaries remain preserved.

Oversight-copy note: bounded confidentiality/source-excerpt redactions and reference aliases may apply. The local original remains authoritative; see [availability](../evidence/EVIDENCE-AVAILABILITY.md).
