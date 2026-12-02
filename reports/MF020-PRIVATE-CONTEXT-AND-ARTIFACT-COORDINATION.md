# MF020 — private comparison context and artifact coordination gate

The actual Node private context is implemented on the isolated source-guard branch. Twenty-eight source/test files remain untracked, with no caller adoption, commit, push or deployment.

It binds a held ELF Git executable to an independently supplied expected SHA256, rejects unsupported executable permissions, copies and revalidates index bytes, preserves conservative racy timestamps, and precreates an owned private index lock. It pins private HEAD to captured loose or packed source refs and rejects replacements and HEAD gitlinks even when staged out of the current index. Private config contains finite supported settings and a private attribute file. Object/worktree reads use held source-directory anchors; no source index is opened for writing.

Only fixed head/tree/tree-entry/comparison operations are exposed, capped at 16 commands. The comparator retains its existing 2-second/64-KiB bounds. New HEAD tree enumeration uses a separate bounded 1-MiB/10,000-entry metadata contract to validate HEAD types and support future attribute coverage; this does not increase comparator output limits. Successful stderr is inspected: recognized Git 2.39 EOL conversion warnings produce redacted condition/count metrics; unknown diagnostics fail closed. Quiet comparisons require empty stdout. The versioned warning text is defined in [Git 2.39.5 conversion handling](https://raw.githubusercontent.com/git/git/v2.39.5/convert.c).

Normal/error cleanup first validates the known partial or complete private layout: 12 entries, fixed names, ownership/modes, single-link files and at most 4 MiB. Unexpected contents are preserved and the attempt rejects. This is not forced-death artifact coordination.

Final Linux Node 24.14.1/private Debian Git 2.39.5 suite: 163 tests, 162 passed, zero failed, one intentional non-Linux skip. Real comparisons cover clean/dirty files, staged changes and cancellation, modes, symlinks, deletion, intent-to-add, unmerged, EOL and binary cases. An assembled racy witness returns original1/unsafe-fresh-index0/correct-context1. Packed replacements, wrong HEAD/binary/config, stderr/stdout anomalies, partial construction and unexpected artifacts reject. Source metadata/index preservation and normal cleanup passed. These outcomes prove the workingtree-vs-HEAD predicate in supported fixtures, not clean-index or untracked-file absence.

R01/R02 source reviews found no blocker in the limited context and requested the now-added racy, stderr and quiet-output controls. Final small permission/stdout additions are covered by tests. Complete runtime-policy, external/worktree attribute integration, one whole-task deadline and operational acceptance remain open.

## Forced-death design to implement next

The existing generic runner puts supervisor and task in one group and self-kills that group. It therefore cannot clean private files after its own termination. The source-specific coordinator will instead have the creator create and track two detached groups: responsive supervisor and task worker. The supervisor can terminate the task group while remaining alive to verify writer termination and remove only the known private layout. No daemon, service repurposing or paid infrastructure is proposed.

| Phase | Cleanup owner | Required invariant |
| --- | --- | --- |
| Allocate root | Creator | Fresh private empty root; identity recorded; no source bytes written |
| Start waiting worker | Creator | Actual newly created PID/group/start identity; task input withheld |
| Supervisor prepared | Creator | Supervisor validates actual worker/group and scratch-root identity |
| Grant ownership | Transfer | Creator stops independent deletion before granting; no task release |
| Registered | Supervisor | Ownership acknowledgment received; only now release source task input |
| Run/drain | Supervisor | Bounded task/data streams; creator validates worker exit and result framing |
| Terminate writers | Supervisor | TERM then KILL only the recorded task group; verify no live writers |
| Verify/remove artifacts | Supervisor | Known bounded layout and identity; unexpected contents preserved |
| Complete | Supervisor | Cleanup verified before bound completion control; creator independently verifies |
| Supervisor failure | Creator after supervisor exit | Stop task group, verify writers gone, then identity-checked fallback cleanup |

Cancellation/death at every transition must fail closed. Supervisor and creator deletion must never race. Zombies are not live writers; uninterruptible I/O requires bounded failure rather than a success claim. A creator-death window before registration can leave an empty directory; simultaneous creator/supervisor loss remains an explicit limitation. No sensitive task writes are allowed in that window.

R02 reviewed this direction as sound, subject to the state machine, exclusive cleanup ownership, writer checks, bounded layout and fault injection at every transition. It is design review, not implementation acceptance. Full mission remains active; main, production, providers, features and emulator remain protected.
