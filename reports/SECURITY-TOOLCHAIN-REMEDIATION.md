# Toolchain advisories — isolated correction in progress

Refreshed December1 audit differs from earlier historical zero results. The current dev mobile lock reports two affected packages (critical cross-spawn7.0.6; moderate glob14.0.4). The current dev root lock reports six affected package entries, including propagated dependency findings, from the same two direct advisory causes. These counts are not independent remote exploits.

Cross-spawn's advisory concerns Windows batch execution with untrusted arguments. Glob's advisory concerns excessive expansion of supplied ignore patterns. Tooling dependencies are present in the dependency graph, but installed metadata alone does not establish a remote customer-facing exploit or a bundled mobile runtime vulnerability. Linux Render cannot be assigned the Windows-specific command-execution impact. Root cross-spawn is also reachable through a non-dev-marked foreground-child graph, so it must not be dismissed solely as a dev dependency.

Candidate in the isolated native-toolchain-security worktree updates existing glob overrides to14.0.6 and cross-spawn to7.1.2 within consumers' existing7.x ranges. No Expo SDK, React Native or Metro version upgrade is intended. Root glob resolver consolidates existing duplicate trees and advances allowed minimatch/path-scurry-related transitives; independent review found no unrelated package version churn. Follow-up22cb017bab253fa3d6be8e59371e0e7e09871a64 uses parent-scoped glob selectors for archiver-utils/rimraf: qualified selectors caused reproducible npm10 lock-validation failure despite npm11 success. The committed graph is unchanged, npm10/npm11 resolution dryruns pass, and the actual unchanged Node20/npm10 migration CI job now passes. This intentionally covers future glob ranges under those two parents and must be revalidated on parent upgrades.

An initial7.1.0 candidate passed audit but failed an ordinary Expo wrapper invocation of PATH npm.cmd: the batch file received cwd in %~dp0 and could not locate npm's own files. The unchanged7.0.6 baseline passed. Upstream7.1.2 documents precisely this regression and fixes it;7.1.1 also addresses another batch-detection security issue. Version7.1.2 passes benign executable and batch argument checks including spaces, Unicode, embedded quotes and PATH npm --version. Failure evidence remains separate from corrected version-labelled evidence. No command-injection payload was run.

Candidate installed root and mobile audits now report zero. Native tests after integration of PR7051 pass2597/2597 and types pass. The first root candidate run passed6298 with one browser layout failure and21 database skips; this fresh worktree had not built the CSS fixture. The final7.1.2 production build and root rerun passed6299/6299 with21 database-dependent skips, including the previously failing layout assertion. Both final7.1.2 iOS and Android Hermes exports completed. Final version-labelled root execa and mobile Expo Windows smokes, archive inclusion/exclusion/content, owned-directory cleanup, lint smoke and secret scan pass. Independent review of exact commit238324dc038fb65011acbee472e90f851741b545 found no blockers. Draft PR7052 remains HOLD; CI and release authorization remain separate. No physical-device acceptance is claimed.

Both classifiers classify the four manifest/lock files as ANDROID_NATIVE+IOS_NATIVE+WEB, with no OTA candidates. This candidate must remain unmerged while the active worker can initiate native delivery without the separate required authorization. Do not relabel the change as OTA, change the worker, publish binaries or modify production. Complete exact-head tests/review and a concrete PR before asking for any remaining release decision.

Primary references:

- https://github.com/advisories/GHSA-ghv9-86vm-4v8m
- https://github.com/advisories/GHSA-qxr8-q827-836c
- https://github.com/moxystudio/node-cross-spawn/releases/tag/v7.1.1
- https://github.com/moxystudio/node-cross-spawn/releases/tag/v7.1.2



Oversight-copy note: bounded confidentiality/source-excerpt redactions and reference aliases may apply. The local original remains authoritative; see [availability](../evidence/EVIDENCE-AVAILABILITY.md).
