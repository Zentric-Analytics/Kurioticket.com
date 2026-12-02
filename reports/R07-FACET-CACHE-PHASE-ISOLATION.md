# R07: isolate bounded text reuse between hotel facet phases

## Confirmed local finding

The December 2 Android acceptance measured 8.335 seconds in synchronous option construction for 10,204 offers. That span remains an aggregate measurement; it does not identify an individual function or prove cache saturation on the physical runtime.

A separate, isolated synthetic probe of the unchanged d40 hotel option modules compared 10,204 otherwise repeated offers with either one neighbourhood or 10,204 distinct neighbourhoods. Locale-lowercase calls rose from 10 to 322,434. Common room/facility counts remained exact. Windows Node 24.18 timings were approximately 107/183 milliseconds in that instrumented invocation; these are neither Hermes measurements nor a projected device speedup. Evidence: `evidence/R07-OPTION-CARDINALITY-20261202.json`.

Both invocation-local helper maps admit up to 4,096 entries and 262,144 string code units. Area processing occurs before other facets. Distinct area text can exhaust both maps, leaving repeated text and masks in later phases uncached. Existing tests proved correct fallback and repeated-input reuse, but did not prove later-facet work reuse after early-facet saturation. A new regression failed on the unchanged implementation with 149,656 locale lowerings for 5,000 rows while preserving common facets.

## Correction and review

Isolated branch `fix/hotel-option-cache-isolation-20261202` starts at verified dev d40f8bd92758b902c176949e8af8098e9a2705f9. The implementation clears both existing helper Maps and their admission counters at fixed facet boundaries: facilities, property types, each room/bed group, each legacy group and each structured group. Accumulated facet options are separate and preserved. No new scheduling point, changed locale operation, altered matching, truncation, supplier call, identity, session behavior or rollout flag is introduced.

R01 independently reviewed the design; R02 independently reviewed the six-file implementation and ran 19 focused tests successfully. Neither identified a blocker. The first focused run passed 57 tests. The final regression covers 10,204 distinct areas, long labels, full common-facet counts, price/star preservation, filtering, synchronous/cooperative parity, and helper entry/character reset behavior.

The limits bound currently retained cache admission within a phase. They do not bound lifetime allocation, required facet output, engine heap, garbage-collection delay or runtime latency. High-cardinality work within one phase still falls back uncached. Clearing between phases may repeat a small amount of text work otherwise shared across phases; the repeated-input test observes 28 lowerings versus the earlier 26, independent of offer count.

## Earlier local checkpoint: validation and release boundary

Full native tests and type checking initially lacked the fresh worktree's root dependencies and generated Prisma client. Those initial runs are retained as prerequisite failures, not passing validation. Root locked dependency setup is in progress before rerunning. No dependency version or lockfile change is proposed.

At this earlier checkpoint, the correction was local and uncommitted. The later publication section below supersedes that lifecycle state. No mobile update, staging deployment, native build, supplier search, H1/cooperative enablement or production/main change has occurred. Actual installed-runtime compatibility and measured Android improvement remain required after protected CI and authorized compatible delivery. PR7096 remains separate and awaits exact-head CI during the GitHub service incident.

## Final local validation and reviewable publication — 2026-12-02T18:07:43.619795+00:00

After installing unchanged locked root/native dependencies and generating the local Prisma client without a database connection, full native tests passed 2,699/2,699; native TypeScript/path checks, secret verification and diff checks passed. Root ESLint excludes native files and is not counted as coverage. Corrected synthetic lowerings were 16,323 for distinct areas (versus 322,434) and 11 for repeated areas (versus 10). Single-invocation Windows timings are not device acceptance.

Draft [PR7097](https://github.com/Zentric-Analytics/Kurioticket.com/pull/7097), remote head a037a710da070cee1226ee6320e1a17fc6f2b05e, has exact local tree 23c77c9d4ea2aeed6e6d79f94320d4f23b9bb6e8 and parent d40f8bd92758b902c176949e8af8098e9a2705f9. Local commit ccab60df132b686e8acde00dc7b3d161bb14a838 differs only in commit metadata. Git-data publication avoids the previously established incomplete shared local ancestry; no force push, repair or history rewrite. Six changed files, 81 additions, 2 deletions. Exact-head CI has no observed runs during the active GitHub incident. No merge or deployment.

## Current integration candidate — 2026-12-02T18:35:56.610424+00:00

PR7097 is now ready for review. Normal GitHub update-branch with expected old head merged current dev6e714471 into the feature branch without rebasing/force. New headde9f13b1ec408e1ed483c7215902da3d9486159a/tree09b03d501c4ff2430e9d77f6d3d370904327dae2 has parentsa037a710 and6e714471. The six changed mobile blob identities remain identical to the locally tested candidate; CI on this combined head remains required. No merge/deployment/device improvement acceptance.

CI observation 2026-12-02T18:38:19.399150+00:00: five workflows succeeded. Backend46938062417 and required gates46938062129 were terminal cancelled; direct PR checks showed no replacement. One failed-job rerun each is now queued on the same head. No merge eligibility or successful rerun claimed; retain these handles.
