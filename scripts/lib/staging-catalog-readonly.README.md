# Staging read-only catalog CLI

This is an operator-invoked diagnostic, not an application endpoint or a migration command. It supports only the pinned staging service/database and the separately guarded disposable CI database. It accepts no URL, arbitrary SQL, repair or production override. Existing account authorization supplies Shell access; environment guards prevent target mistakes rather than authenticating an operator.

After all checks and protected deployment, verify packaging without opening a database connection:

```text
node scripts/staging-catalog-readonly.mjs --staging --check --expected-source <verified-full-deployed-SHA> --expected-tree <verified-full-deployed-tree> --expected-query <verified-extractor-SHA256>
```

Remove `--check` only after independently verifying the actual deployed source/tree, fresh expected artifact/query/migration correspondence, approved database binding and deployment/migration quiescence. The existing authorized staging Dashboard Shell is the intended execution context. Do not install dependencies, paste a replacement implementation, create keys/roles or change TLS/network/database settings to make it run.

The CLI preserves the application's database URL priority, encoded credentials and TLS parameters. All nonempty fallback aliases must agree exactly; ambiguity fails before a connection. The host and database-name digest must identify the approved staging resource, and URL query parameters cannot override host/port/database. Port5432 is explicit in the validated connection URI itself; a conflicting inherited PGPORT fails before connection. Stage/source/origin checks and private read-only verification of the protected HEAD/tree and working tree against HEAD precede dependency import and connection creation. This does not establish an empty staging index or absence of unrelated untracked files. The selected database identity and absence of unfinished migrations are checked again inside the read-only transaction.

One owned connection receives separate commands for READ ONLY, a2-second statement budget,500ms lock budget,10-second transaction lifetime and5-second idle-transaction lifetime. The static catalog SELECT returns complete opaque metadata with effective-budget attestation. Record/byte overflow, changed identity, pending migration, query failure, idle error or cleanup failure produces only a fixed failure code. Successful output is emitted only after rollback and disconnect, and success waits for bounded stdout write completion. The dedicated CLI process has a20-second watchdog; failure terminates only that process and its owned connection.

`--isolated` is restricted to the existing guarded PostgreSQL18 CI service, rejects inherited application URLs/Render context, and selects the fixed restored test database. CI invokes the same packaged entrypoint with its actual source/query fingerprints. No live credentials or source-identity spoofing are needed. Its synthetic lifetime tests never run on staging.

Retain complete stdout privately, preferably by redirecting into a freshly created owned0600 temporary file while preserving the exit status. Never accept truncated terminal scrollback, partial JSON or an error file. Any later chunked retrieval must verify unique ordered indexes, exact total byte length and SHA256 before parsing/comparison; missing or duplicated chunks reject the capture. Do not publish the manifest or upload it to an unrelated service. Digests suppress raw definitions but are not encryption or anonymity.

A successful `--check` proves packaging/guards only. A successful collection is not yet schema equality, global-role, customer-data, managed-PITR, capacity or production-readiness evidence. Compare with the exact independently authenticated expected artifact, retain explicit unsupported classes and known migration exceptions, and verify deployment/migration stability again after capture. Do not repeat a failed capture unchanged or increase budgets merely to obtain a match.
