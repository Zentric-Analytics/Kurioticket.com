# R05 flight SQL preparation assessment

At5000 offers callback CPU moves outside transaction callback, but total time and sampled heap rise. Reject eager complete-SQL retention. No runtime adoption/push/PR/deployment.

Verified current remote dev5d on this turn. Experiment local71d99/treea391 from that baseline. Actual source moves unchanged50-row SQL construction after admission and before the single transaction; statement/pool/transaction limits unchanged.

27 PASS, zero fail/skip; changed ESLint/diff check PASS. Independent source/evidence review agrees with rejection.

| Round | Offers | Strategy | Total ms | Callback ms | Sampled heap increase MB |
|---|---:|---|---:|---:|---:|
| 1 | 2758 | legacy | 22.30 | 22.19 | 28.65 |
| 1 | 2758 | prepared | 27.65 | 0.64 | 22.83 |
| 1 | 5000 | legacy | 39.49 | 39.35 | 29.08 |
| 1 | 5000 | prepared | 43.81 | 0.96 | 46.76 |
| 2 | 2758 | legacy | 24.93 | 24.80 | 24.90 |
| 2 | 2758 | prepared | 21.70 | 0.65 | 28.57 |
| 2 | 5000 | legacy | 39.77 | 39.67 | 29.07 |
| 2 | 5000 | prepared | 56.20 | 0.91 | 42.67 |

In-memory transaction adapter; heap boundary samples GC-sensitive, not true peak; no PostgreSQL pool/statement/commit/rollback, network/device/capacity/total-deadline proof.

Callback duration deliberately excludes acquisition and real database execution; it must not be reported as measured PostgreSQL connection occupancy. SQL text/bound values matched exactly in every scenario. The synthetic mutation test owns later-batch values before awaited statements. Serialization failure avoids transaction acquisition but preserves the existing shared failure cooldown; it is placed last in its test process.

Use existing disposable PostgreSQL18 CI fixture and exact target guard to measure preparation/pool acquisition/statements/commit separately before considering a smaller serialized-value variant. Preserve atomicity/batch50 and current deadlines.

No supplier call, feature control, native publication/build, staging deployment, main or production change. Existing fitted emulator retained.

Oversight-copy note: bounded confidentiality/source-excerpt redactions and reference aliases may apply. The local original remains authoritative; see [availability](../evidence/EVIDENCE-AVAILABILITY.md).
