# Bounded catalog collection: next implementation unit

The expected artifact retention prerequisite is operationally accepted at protected dev cc7f78. Full live collection is not accepted. A small read-only settings query against the staging application database reports PostgreSQL180006, transaction_read_only=on, statement_timeout=0 and lock_timeout=0. No persistent settings, schema or application rows were changed.

The proposed next unit establishes execution and output bounds in the existing disposable PostgreSQL18 CI service before trying any live capability check. The catalog itself remains one SELECT and one statement snapshot. Preceding budget commands would run separately in the connector's existing read-only transaction:

[Oversight redaction: Replace executable SQL fence with prose describing read-only transaction and bounded execution settings. Detailed contemporaneous evidence remains in the local authoritative record.]

This is a proposed capability attestation, not an executed live batch. Send no BEGIN/COMMIT, read-write setting, role change or persistent configuration. Do not weaken a connector guard if it rejects batches. Its documented wrapper/new-connection behavior must remain intact. A successful capability call would establish support only; the full catalog call must establish its own budgets in its own connection and return the effective values beside the manifest.

PostgreSQL documents that SET LOCAL lasts only through the transaction and that statement timeout applies separately to simple-query commands. Connector protocol support and result-envelope handling still require evidence. Setting a timeout with set_config inside the catalog SELECT is insufficient to establish a budget before that statement begins. Sources: [SET](https://www.postgresql.org/docs/18/sql-set.html), [client connection defaults](https://www.postgresql.org/docs/18/runtime-config-client.html).

Implementation requirements:

- Preserve the read-only transaction and fixed disposable CI targets.
- Prove statement cancellation and lock timeout in isolated PostgreSQL; no sleeps, lock contention or load probes on live staging.
- Prove read-only state, transaction-local setting restoration, command ordering and predictable final-result handling. Reject partial or unexpected multiple results.
- Add bounded record materialization and explicit overflow detection before returning large catalog JSON. Never accept a truncated subset as complete. A parser's record cap alone does not bound server work.
- Apply an explicit byte cap to the complete transport envelope and reject oversize results. Retain the reviewed opaque metadata scope and limitations.
- Include effective read-only/time-budget values in the actual catalog response, not merely in an earlier connection's settings check.
- Preserve exact expected artifact/source/tree/query/migration correspondence; obtain a fresh artifact if the query fingerprint changes.
- Verify deployment/migration quiescence and target identity before and after eventual collection. Preserve known migration exceptions; no repair.

Independent design review supports this sequence conditionally. It does not approve an untested collector or imply that the connector accepts batches. If safe semantics cannot be established, collection remains held and independent mission work continues. No implementation or live capability batch has started for this unit.

Oversight-copy note: bounded confidentiality/source-excerpt redactions and reference aliases may apply. The local original remains authoritative; see [availability](../evidence/EVIDENCE-AVAILABILITY.md).
