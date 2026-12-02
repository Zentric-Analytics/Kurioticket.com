# MF020 — original-environment input planning

The isolated branch now includes a pure POSIX planner and real Git conformance tests. Twenty-six source/test files are untracked. Existing operator callers remain unchanged; no commit, push, PR or deployment occurred.

The planner separates ordered system/global config files from system/default-global attributes, preserves explicit overrides and original cwd for canonical relative paths, and distinguishes missing from empty HOME. Empty XDG falls back to HOME, while a global-config override does not disable default attributes. Git's pinned path implementation supports these distinctions. [Git 2.39.5 path handling](https://raw.githubusercontent.com/git/git/v2.39.5/path.c).

Unknown inherited Git identity/configuration overrides reject. Text and 0/1 disable flags are supported; other integer forms are explicitly outside this subset. Runtime system paths and exec path must come from an independently attested internal policy; this function does not verify the executable or authorize operator overrides. Local config and worktree attributes remain explicit requirements. [Git 2.39.5 boolean/config handling](https://raw.githubusercontent.com/git/git/v2.39.5/config.c).

Real Git 2.39.5 origins match the selected external config files, including relative HOME/XDG/system paths and literal tilde. Captured-byte stdin parsing preserves source-layer/local override precedence. An actual symlink followed by dot-dot reads a different config from the blindly normalized path; the planner rejects that case instead of silently selecting another file. Initial Windows pure tests exposed use of host path utilities; explicit POSIX utilities corrected that issue before Linux conformance testing.

Final Linux Node 24.14.1/private Debian Git 2.39.5 suite: 143 tests, 142 passed, zero failed, one intentional non-Linux skip. R01/R02 source reviews found no blocker in the limited planner. Neither review attests Render paths, full loader/environment confinement, worktree-attribute completeness or comparator acceptance.

Implementation continues with the exclusive private Git comparison context. Selected executable binding, source index copying/timestamp, fixed config/attributes and source-preserving commands require full differential and cleanup proof. Actual runtime policy, full task/callers, protected delivery and R10/R11 live acceptance remain unfinished. Main, production, providers, feature controls and fitted emulator were untouched. The full mission remains active; recording this milestone does not terminate it.
