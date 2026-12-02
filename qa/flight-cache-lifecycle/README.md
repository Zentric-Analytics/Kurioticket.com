# Isolated flight cache lifecycle measurements

This CI-only assessment leaves application source, batches, deadlines, supplier identity and mobile delivery unchanged. It runs against the existing exact disposable PostgreSQL18 loopback target after the migrated-schema restore step. The guard rejects ordinary local, staging, production and redirected connection strings.

The harness selects the current backend and SQL-builder declarations with the TypeScript AST, wraps the actual synchronous builder, and uses actual Prisma SQL, write admission and PostgreSQL transactions. A unit control compares complete SQL and bound values against the directly imported application builder. The extracted backend is write-only; independent cache reads use the unmodified application backend.

Two synthetic cohort sizes (2,758 and5,000), inserts and conflict updates, one reported warmup and three measured repetitions per case. Every persisted business field and expiry is verified; independent reader instances check endpoint records and criteria. Later SQL errors must roll back earlier insert and conflict-update statements. The existing failure cooldown is preserved and excluded from timings.

Timing interpretation:

- `callerMs`: context setup, admission, transaction and return; not the complete search or HTTP response.
- `transactionEntryMs`: transaction invocation until callback entry, including acquisition, BEGIN and runtime overhead. It is not pure pool wait.
- `poolAcquireMs`: real diagnostic-pool acquisition observations. These are nested in entry time and must not be added to it.
- `callbackMs`: actual callback execution, including SQL construction and awaited statements.
- `buildMs` and `sqlRequestMs`: nested callback spans, not additional caller time.
- `finalizationMs`: callback exit until transaction settlement, including commit/rollback and runtime completion. It is not pure commit-command timing.

The final profile event is evidence only when the whole CI step succeeds, including scoped fixture cleanup and disconnect. Failures at any phase produce a failing result with allowlisted codes; no raw errors or database values are reported. Boundary timings have instrumentation overhead and do not establish Render, device, network, capacity or total-response deadlines. No performance threshold or production optimization is selected by this harness.

Local controls, with existing generated Prisma client:

```sh
node --test qa/flight-cache-lifecycle/writer.test.mjs qa/flight-cache-lifecycle/fixture-lifecycle.test.mjs scripts/flight-cache-batch-target.test.mjs
```

The real database command is wired into the existing guarded CI job. Do not point it at another database.
