# Staging resource observation — December 1 UTC

Read-only Render metrics, five-minute resolution, approximately 04:27–05:27 UTC. This quiet window includes deployment-related instance changes and no new genuine supplier acceptance searches. It is not a concurrency or capacity test, and average samples can hide short spikes.

Web samples: 0.00125–0.00378 CPU units against a 1 CPU limit; approximately 271–386 MiB memory against 2 GiB. Database samples: 0.00723–0.00912 CPU units against a 0.1 CPU limit (7.2–9.1% of the allocated CPU); approximately 111–142 MiB against 256 MiB, with 1–2 active connections. No database pressure is established by these samples. Web active-connection metrics were empty because that metric is not applicable; absence is not zero connections.

The tiny database allocation remains a scalability limitation requiring representative isolated concurrency, acquisition/SQL timing, temporary-file rates, and recovery evidence. Do not infer production sizing, absence of transient stalls, or a supplier403 cause from quiet-period averages. No scaling or tuning was performed.

Recovery follow-up superseding the initial baseline's unknowns: the authorized dashboard showed a seven-day PITR window and enabled restore/export controls, with no existing logical export displayed. No live restore/export or paid instance was created. PR7049's synthetic cache dump/restore verifies that specific isolated cache dataset only, not managed PITR or full-schema recovery. PR7048 has since added pool-acquisition instrumentation; current source is no longer the earlier uninstrumented baseline.

The database external network ACL displays 0.0.0.0/0. Authentication/TLS remain required; this is exposure scope, not evidence of unauthorized access. Inventory legitimate external clients before any restriction. No ACL or credential setting was changed.

Evidence: R11-resource-metrics-0.json, R11-resource-metrics-1.json, R11-managed-recovery-availability.json.

Network inventory follow-up: a read-only pg_stat_activity sample showed only local/background and private/loopback connections, with2idle/1active private sessions. No external-address session was observed in this instantaneous sample. This does not identify every legitimate client or justify an ACL restriction; infrequent maintenance, CI and recovery clients still need inventory. No addresses, accounts, credentials or ACLs were exposed/changed.
