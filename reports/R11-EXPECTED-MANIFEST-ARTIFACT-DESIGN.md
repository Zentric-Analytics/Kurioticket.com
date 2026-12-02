# R11 expected manifest artifact — proposed next unit

Current7075 validates the query and comparison in disposable CI, but retains only summary proof. A live comparison also needs the complete expected digest-only manifest with verifiable source correspondence. Do not run live collection or infer equivalence from summary digests.

Proposed CI-only output: fixed versioned JSON envelope containing source commit SHA, source Git tree SHA, extractor digest, sorted migration name/checksum inventory digest and the validated expected source manifest. Obtain actual checkout commit/tree with fixed read-only git argument arrays after existing CI target guards, and require checkout commit equals GITHUB_SHA. No environment dumps, application rows, raw schema names/definitions, credentials, sequence values or restored customer data. Only the existing fixed disposable source can produce the file; not a new live exporter.

Write a bounded file exclusively beneath the approved absolute RUNNER_TEMP at a fixed basename with exclusive creation. Upload only this file through the repository-standard pinned official upload-artifact action, with short explicit retention. No new tokens or permissions. Preserve query/manifest version and unsupported limitations. Digests suppress raw disclosure and are not anonymity/encryption guarantees.

Offline acceptance must independently verify official workflow run/source/artifact identity, exact file size/completeness, manifest fingerprint, engine major and migration inventory. The artifact self-report is insufficient. PR synthetic merge SHA and protected real merge SHA can differ: establish exact Git tree equality through the trusted GitHub API, retain both source identities and the equality proof, then bind the expected manifest to the actual target source. Never manufacture source equality, discard a source mismatch, or treat a matching payload alone as complete request/configuration equality.

Pure parsing rejects unknown keys, oversized/truncated/duplicate/inconsistent records and missing external correspondence evidence. Tests cover incorrect source/tree/query/migration bindings and forged artifact metadata. Existing actual PostgreSQL controls must still pass. File-output tests use only fresh owned temporary directories/exclusive files; no recursive deletion or overwrite.

Live use remains separately held until a bounded read-only collection path is accepted: connector/server timeout behavior, output completeness, quiescent deployment/migrations and target/source identity. Current comparator20,000-record cap bounds parsing/reporting, not server aggregation. No live schema/data repair, managed restore, role/network change or production action is proposed.

Oversight-copy note: bounded confidentiality/source-excerpt redactions and reference aliases may apply. The local original remains authoritative; see [availability](../evidence/EVIDENCE-AVAILABILITY.md).
