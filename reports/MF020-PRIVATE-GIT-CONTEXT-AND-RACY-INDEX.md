# MF020 — private Git context and racy-index evidence

Previous goal turn was progress: bounded supervisors and filter-confinement counterexamples changed the next action. This turn developed a more confined context and exposed additional false-clean risks before any product adoption.

The local fixture uses existing WSL Git2.43.0/Python3, fresh owned0700 /tmp repositories and sanitized Git environment. No application-repository Git, staging operation, installation, supplier or DB request was performed.

The latestv12 artifact contains107mixedrows:57fullyprivate-context rows, including20direct baseline-parity comparisons, one independently specified late-worktree change, and36unsupported/concurrent/failure rejections. Other rows retain older private-index variants and two deliberate filter-confinement failures. These are not107normalclean checks.

The stronger context pins its own HEAD, validated comparison settings, index, common directory and refs. It has private objects with an explicit read-alternate into the fixture objectstore; no remotes/promisors or executable helpers are copied. Its private index is prelocked to prevent optional refresh. Ordinary origin/fetch/branch metadata is explicitly excluded from the comparison context; executable/partialclone/include settings remain rejected rather than ignoring arbitrary remote sections.

Independent review found two important object-view risks. Gitlink entries could enter another repository, so they are rejected. Original replacementrefs could cause baseline1 but an empty-private-ref context0; both loose and packed false-clean witnesses were reproduced, followed by default precomparison rejection. Grafts/shallow/common/worktree layouts, malformed packedrefs, unsupported index state and metadata links are also rejected. Three missing-required-object cases fail locally with no fetch configured. Late original helperconfig injection is inert in the private context, then rejected by the postcomparison metadata check.

A later run exposed a timing-sensitive symlink parity failure. Investigation identified a real, separately reproduced index-timestamp risk; the exact cause of that first sporadic failure was not independently pinned. Git's racy-stat checks depend on index mtime. A deterministic ownedfixture produced baseline1, fresh-copy0(falseclean), timestamp-preservingcopy1(correct). The fixture now preserves baseline-restoration mtime and uses the validated opened-descriptor timestamp for the privatecopy, with explicit nanosecond readback equality. Filesystem precision loss fails closed. Node Date-based copying cannot be assumed equivalent.

R01 independently ran the107rowv11 fixture exit0 on Git2.43 and reproduced racy/replacement negatives plus expected rejections. Both reviewers required explicit timestampreadback; v12 adds it and bounded incremental traversal/file reads, then completed the entire local fixture. R01 then source-reviewed thev12delta and found the requested FDtimestamp/readback/bounded-read gaps resolved, with no newdelta blocker; this was not another test rerun or product approval. The process supervisor is unchanged from the prior independently passing8-control suite; those controls were not rerun merely for this fixture change.

Representative local4234entry result (single latestsample): original wholeGit 318.11ms; private comparator 232.88ms; private entirecaller 318.51ms. This does not establish a total performance improvement. The17.3MB fixture repeats content and represents entry count, not realistic object diversity, RenderI/O, scalability or native/search latency. Per-Git2s limits also do not prove an overall metadata-work deadline.

Remaining before a product candidate: scalable coherent snapshots, real effective global/system/environment/attribute policy, safe Node timestamp handling, exactGit2.39.5 and an independently reviewed overall supervisor that handles separate owned Git sessions. No live guard/preflight/catalog retry or workaround is selected. The recovered diagnostic lock remains preserved as previously recorded. Main/production/mobile/feature/provider boundaries remain intact; the full R01-R11 mission remains ACTIVE.

Primary reference: [Git racy-stat design](https://git-scm.com/docs/racy-git). Immutable source/evidence hashes: evidence/private-context-v12-source-proof.json.

Fresh end-of-turn authenticated refs/deploy reads found devb1/main71/weba7LIVE/worker2cLIVE unchanged. No livefeature/native/providerattestation is inferred.

Oversight-copy note: bounded confidentiality/source-excerpt redactions and reference aliases may apply. The local original remains authoritative; see [availability](../evidence/EVIDENCE-AVAILABILITY.md).
