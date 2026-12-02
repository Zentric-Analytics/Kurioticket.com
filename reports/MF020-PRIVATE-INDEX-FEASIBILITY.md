# MF020 — private-index feasibility and limits

The previous goal turn produced concrete evidence: the live Git2.39.5 source guard timed out in automatic porcelain index refresh after about1350.57ms tree traversal. Its zero-byte lock was preserved through reviewed recovery with index hash/identity matching across the move. This turn progressed the isolated design; it did not retry the live command.

Existing local WSL Git2.43.0/Python3 were used without installation. Latest fixture04 has30rows:24original/candidate predicate comparisons match, two split indexes are rejected before diff, two injected index races are rejected, and two configured-filter counterexamples fail metadata confinement as expected. Successful cases preserve the owned fixture's complete bounded Gitmetadata snapshot and existing regular/dangling-symlink lock identity. Prelocking only the private copy also preserves its bytes and sentinel. These are local feasibility results, not staging-version acceptance.

The filter counterexamples are decisive: a private copied/prelocked index alone is not sufficient confinement. A synthetic configured filter can write the fixture's Gitmetadata. Both variants must remain unselected for product adoption until unsafe configurations/helpers are rejected before execution and remaining safety requirements are satisfied.

The existing diffHEAD predicate returns0 for staged/worktree cancellation and an unmerged index whose working file matches HEAD. That must not be described as proof of a clean index or absence of untracked files. Any stronger source contract needs explicit requirements and regression coverage.

Independent review identified a copied-byte/identity race and weak lock-presence checks. The fixture now binds bytes to an O_NOFOLLOW descriptor with pre/post identity, path and hash checks; it compares exact lock identity, including dangling symlinks. Further concurrency and source/config/worktree controls remain necessary.

The isolated process runner now streams bounded output and feeds stdin nonblockingly inside its deadline. All post-spawn ownership is cleanup-protected. Eight real local controls passed: normal exit, timeout, overflow, exit7, closed stdin, unread stdin, immediate exit and selector setup failure. No tested owned descendant remained running. Initial closed-stdin test setup accidentally left an inherited reader in the grandchild, producing a correct timeout; the fixture was corrected to DEVNULL and the intended broken-pipe control then passed. Work and cleanup budgets remain separate; this is not an arbitrary-helper escape proof.

No exactGit2.39.5 fixture was run. An outer wrapper still requires a sanitized existing interpreter, private script/import validation, an overall budget and explicit treatment of Git children in separate owned sessions. Killing only Python's process group cannot be assumed to kill those groups. No installation or application-repository Git is proposed as a shortcut.

No product source, GitHub branch, deployment, feature flag, supplier identity, database or native state changed this turn. Main/production and the fitted emulator are preserved. The complete mission remains ACTIVE, with Android networking/OTA/genuine searches, supplier403cause and other R01-R11 gates still open.

Independent R02 execution of the final local process harness passed8/8, exit0, with no running owned descendants and setup-failure root reaped. The current remote references were freshly reread: devb1/main71 unchanged; Renderweba7/worker2c remainLIVE on their existing deployment IDs. No branch or deployment mutation occurred. These facts do not clear exact-version/live-source/feature/native/provider acceptance gates.

Oversight-copy note: bounded confidentiality/source-excerpt redactions and reference aliases may apply. The local original remains authoritative; see [availability](../evidence/EVIDENCE-AVAILABILITY.md).
