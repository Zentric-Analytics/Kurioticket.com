# MF020 — managed scratch and writer checks

MF020: 32 untracked source/test files; Linux Node24/Git2.39.5 suite175total174PASS0FAIL1intentional platform skip. Creator-allocated private scratch, bounded known-layout removal, creator-spawned group registration and group/thread writer scan implemented. Managed context creates its child inside scratch and normal cleanup leaves root empty. Leader-exit/surviving-helper regression rejects premature cleanup. These are components, not complete forced-death actor acceptance. Full mission remains ACTIVE.

The new process check observes kernel parent/group/session/start identity for actual creator-spawned waiting children. Its bounded /proc scan examines each matching process and individual task; a vanished leader is insufficient. The scan is intended inside a supervised cleanup worker. It grants no signaling or removal authority.

Scratch removal checks root identity, private permissions and a bounded empty-or-one-context layout. Unexpected files are preserved. The eventual actor must independently establish exclusive cleanup ownership and no live writers before invoking removal. Normal finally cleanup is not evidence of forced-death cleanup.

Implement and fault-test two creator-tracked groups, explicit cleanup ownership transfer before source writes, responsive supervisor and bounded janitor, writer termination before removal, completion after cleanup, and creator fallback only after supervisor group termination. Then finish actual runtime/attributes/full-source task, protected delivery and R10/R11 live acceptance. No routine approval required.

Oversight-copy note: bounded confidentiality/source-excerpt redactions and reference aliases may apply. The local original remains authoritative; see [availability](../evidence/EVIDENCE-AVAILABILITY.md).
