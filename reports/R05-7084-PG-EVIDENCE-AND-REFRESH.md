# R05 actual PostgreSQL lifecycle evidence and refreshed7084

7084READY6aa/tree3f refreshedtoactualdeva7 preservingowner7083/7085.47admin+22QA/types/secrets/reviewPASS; fresh6CIrunning. Initial3bddallCI/PG16profiles+rollback+44browser/backend6372PASS21skipaccepted separately. ActualRenderweba7LIVE/workerstill2c. FullmissionACTIVE.

Initial source-bound job46831845692/143290598100 completedSUCCESS; officialcheckout98b4f3d/tree f6/parents5d+3bdd verified.16profiles andbothrealSQLfailure rollback cases passed;44browserchecks passed. Backend6393total/6372PASS/21DBskip/0fail. Two independent evidence reviews agree.

| Offers | Workload | Caller ms | Builder ms | Query calls ms | Entry ms | Finalization ms | Pool acquisition ms |
|---:|---|---:|---:|---:|---:|---:|---:|
| 2758 | insert | 472.73 | 22.01 | 446.01 | 0.83 | 1.80 | 0.097 |
| 2758 | conflict-update | 462.50 | 21.30 | 434.80 | 0.54 | 1.11 | 0.086 |
| 5000 | insert | 838.80 | 38.13 | 786.58 | 6.18 | 1.40 | 0.077 |
| 5000 | conflict-update | 821.56 | 38.62 | 778.36 | 0.46 | 1.87 | 0.082 |

Each cell is an independent median of three measured samples after one warmup; nested medians are not additive. Entry includes pool/BEGIN/runtime; finalization includes commit/runtime. Synthetic loopbackCI is not Render, device, supplier, capacity or total-response-budget acceptance. Builder~4.5–4.7% of caller time gives no basis to adopt memory-heavier eagerSQL preparation.

Follow SAME refreshedhead6aa workflows, hotel46834807355/job143300519700. Prior3bddgreen does not clear refreshed gates. No merge until all applicable fresh checks/reviews/head/base/rules pass. Actualwebnowa7from concurrentowner7085; no QA7084 deployment/native action.

Concurrentowner7083/7085 latestfourfiles preservedbyteexact. New actual Renderwebsourcea7LIVE; prior7082catalogartifact remainshistorical and cannot byitself prove current deployment correspondence. H1/cooperative/privateprobe controls not changed or freshly attested; same fitted emulator retained. Main/production untouched.

Oversight-copy note: bounded confidentiality/source-excerpt redactions and reference aliases may apply. The local original remains authoritative; see [availability](../evidence/EVIDENCE-AVAILABILITY.md).
