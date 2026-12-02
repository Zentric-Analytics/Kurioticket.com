# MF020 — exact binary runtime policy decision

The observed staging web executable supports a narrow internal profile for
`/usr/bin/git` SHA-256 `2540879925a6881e3877ff7e3330746ba3027b04edf16a3a12dccd1644c4f32d`:
system config `/etc/gitconfig`, system attributes `/etc/gitattributes`, and exec
path `/usr/lib/git-core`. R01 and R02 independently reviewed this inference.

The target descriptor hash matches the executable selectively extracted from
the official SHA-pinned Debian package. Its SHA-bound packaging rules select
prefix `/usr`; the upstream Makefile defaults that prefix to `/etc` for the two
system files. Git preserves absolute system paths. The exact binary contains
both complete NUL-terminated literals; packaging patches contain no relevant
path override. The exec path was queried independently in the actual runtime.
[Official package](https://packages.debian.org/bookworm/git),
[Makefile](https://github.com/git/git/blob/v2.39.5/Makefile),
[path resolution](https://github.com/git/git/blob/v2.39.5/exec-cmd.c).

This is vendor-build/source inference under official HTTPS provenance, not
ELF-string evidence alone, GPG verification, reproducible-build proof, direct
file-access tracing or shared-library attestation. Effective file contents and
presence still require capture and validation. Each execution must rehash the
executable and validate relevant original environment, including executable
selection through PATH, before accepting source.

The worker subsequently produced its own matching descriptor hash and exec
path; this separate observation is recorded in
`evidence/MF020-worker-runtime-fingerprint.json`. Web Node is24.14.1, worker Node
is24.14.0. A matching Git binary does not establish Node/runtime, caller delivery
or live R10/R11 acceptance. Original dated probe records retain their earlier
unverified-path flags; this is the separate combined-evidence decision.
