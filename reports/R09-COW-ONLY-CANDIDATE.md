# Copy-on-write-only integration candidate

Local branch `perf/search-policy-copy-on-write-20261201` starts from freshly verified remote dev `2c769947a85565156969be90b4f53537a04d8731`. Main remains `71a893bee24f53f2ab5c037f05e33f12f012becc`. Candidate `ca8cc7929fcce7edf47dbf71a2e51a6a9be27236`, tree `f79ef85da905297b0a7c35905fc092cefedc3777`, is committed locally and unpushed.

The runtime change is 28 added/5 removed lines inside the existing recursive final policy filter. It retains unchanged branches of the privately parsed JSON snapshot, cloning changed arrays/objects with own data properties. Response creation and serialization, final grant reads and revision checks, policy metadata/count changes, session decoration and history remain unchanged. No prepared API, provider, route or identity changes are included.

The broader prototype audit established that the opaque prepared token is not a drop-in replacement for mutable Response objects used by session decoration. Actual public flight and hotel projection functions are shallow and retain nested producer references; the ownership test demonstrates mutation propagation before snapshotting. Canonicalization therefore remains required. A claimed zero-copy ownership transfer would be unsupported. The separate prototype is preserved locally at `950c325c1e2cd59cfbfd8d8f8c3ca1de1e43dd41`; its remaining architecture work is not declared complete by this candidate.

The new source-pinned harness runs actual flight/hotel/car handlers, classifiers, diagnostic serialization, session decorator, hotel accounting and installed NextResponse. Forty-five paired original/candidate scenarios cover three synthetic platform labels and retained/revoked/missing-opt-in/producer-mutation/unavailable outcomes. Final full bytes, status/statusText, headers, cookie boundaries, provider records, final read counts and deferred history match. The hash-verified unmodified baseline fixture supports shallow CI checkouts. Provider/auth/session admission/schema/bot/storage seams remain mocked: this does not establish full server, supplier or native acceptance.

Validation: 76/76 focused tests across seven files, independent 27/27 policy/storage/publication tests, TypeScript, changed-file ESLint, diff check and prebuild conflict/migration timestamp checks passed. The standard local production build failed before compilation because Turbopack could not resolve Next through the shared dependency junction outside the new worktree root. This is a local validation limitation, not a source-build pass. A normal clean-install build and all required CI gates remain mandatory before integration; no application configuration was changed to hide this limitation.

Exact-candidate benchmark `R09-cow-only-exact-candidate-01.json` records 18 fresh sequential child cases with five samples after two warmups, rotating original/COW order, synthetic policy reads and full body consumption. All final body/metadata/history parity controls pass. At 10,205 synthetic offers:

| Mode | Original | COW |
|---|---:|---:|
| Live-only | 248.33 ms | 246.41 ms |
| Sandbox retained | 610.52 ms | 403.31 ms |
| Sandbox revoked | 415.68 ms | 316.98 ms |

This is local Node synthetic evidence only. Whole-child RSS is not per-request peak allocation or capacity proof. No Android, iOS, website, supplier/network or production latency improvement has been established. Existing array-member filtering is preserved; universal root/object redaction is not claimed.

Next: clear the clean-install build and broader regression/security gates, verify fresh baseline/protection and exact candidate tree, then use the authorized protected dev/staging workflow if all gates pass. Actual staging acceptance and the rest of R09 remain open. No remote PR, integration, deployment, mobile update, supplier request, provider identity or feature control changed. Main, production and the fitted signed-in emulator remain preserved. R10 operational CLI and R11 full catalog acceptance remain unperformed under the recorded normal Shell connectivity gate. Full mission ACTIVE.
