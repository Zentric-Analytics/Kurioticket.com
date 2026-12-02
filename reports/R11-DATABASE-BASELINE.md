# Staging database baseline and recovery gaps

Read-only aggregate snapshot November30/December1UTC: PostgreSQL18.6, plan0.1CPU/256MiB,5GiB disk, high availability disabled. Database size630,421,183bytes;2backends at sample; max_connections103, shared_buffers64MB, work_mem64kB, statement_timeout0. Lifetime statistics show0deadlocks,12867temp files/1,085,604,203temp bytes,222rollbacks. Stats reset time is unknown. These are accumulated counters, not rates, causal search measurements or production capacity proof.

Largest retained relation sizes: FlightResultCache452,870,144bytes; SearchHistory52,895,744; ApiProviderLog37,011,456; ProviderResultCache22,364,160. Table live/dead counts are planner estimates, not exact inventory counts. Allocated table bytes need not imply current live inventory or reclaimable disk. No VACUUM, destructive cleanup, parameter change or live load was performed.

Source constructs PrismaPg from only connectionString. The installed adapter instantiates a pg.Pool from that configuration; no explicit application-level acquisition instrumentation is currently configured. Effective connection-string overrides remain unverified and must not be exposed. No pool-size adjustment is justified by this snapshot.

Recovery evidence remains incomplete: Render metadata does not expose a completed backup/restore exercise. No local docker/psql/pg_dump/pg_restore command was available on PATH during this check. Existing CI uses isolated PostgreSQL18 and verifies cache/journey behavior; that is not a staging recovery drill. A future isolated synthetic dump/restore test must verify complete cohorts, exact variants, ownership/expiry and migration state before any staging migration. Restore tests must never target a live database.

Current platform reference verified: https://render.com/docs/postgresql-backups.md. The current document describes continuous PITR on paid databases, a workspace-dependent window and recovery into a new instance; it supersedes the bundled skill's generic daily-snapshot wording. Actual staging window/available export remain unverified. No paid recovery instance, export download, credential access or live restore was initiated. A synthetic CI dump/restore can test application data recovery without claiming that the live managed backup path is accepted.

Oversight-copy note: bounded confidentiality/source-excerpt redactions and reference aliases may apply. The local original remains authoritative; see [availability](../evidence/EVIDENCE-AVAILABILITY.md).
