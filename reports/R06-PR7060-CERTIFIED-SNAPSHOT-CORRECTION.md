# Current authoritative checkpoint

PR7060 merged8d6c438 on reviewed fresh-basehead53666be; all applicable CI green. Worker WEB COMPLETE09:15:01.328965UTC; publiccommit/health/database verified. Root6329pass/21DBskip; native2600pass; buildpass. Final PostgreSQL synthetic10205-row upgrade493.981898ms and already-marked SeqScan5.064ms. These do not establish Render latency or scale capacity.

New8d6 Android hotel H1-disabled acceptance:10204 actual KAYAK sandbox offers, firststate17.597s/final37.025s, visible details/rates and Back preserved. Details server6066ms; duplicate cohort reads isolated locally, separate correction candidate under validation. See ANDROID-HOTEL-8D6-BASELINE.md and R06-DETAILS-COHORT-REUSE.md. H1 remains disabled. Earlier draft and pending-baseline statements below are historical and superseded.

---
# Certified hotel snapshot correction — PR7060

Current candidate b39cb610b1314e8556acc5b450585437ceac521b, baseb9fa032a9ce46d329f0831ecc3f5c459ff59c6c2. Draft; not merged or deployed. H1false.

MF010 reproduced loss of exactC after delayedAB replacedABC. MF011 identified individual-only serving after complete-cohort loss/expiry. The correction validates exact persisted JSON extension against a captured generation; manifest/lookup compare-and-publish is atomic. Logical failure cannot become individual-only success or trigger the infrastructure cooldown. Existing UUID individual rows are upgraded atomically, new compatible writes are marked, and marker stickiness/object validation prevents null/array/scalar downgrade. Internal markers never authorize ownership and are stripped from returned hotel criteria. Legacy unmarked data remains qualified compatibility behavior.

Successful snapshot responses require complete durable cohorts. This intentionally replaces incomplete degraded-mode success with explicit failure. Snapshot local-memory writes cannot shadow newer certified state. Marked criteria aliases cannot resurrect missing/expired snapshots; genuine unmarked legacy aliases retain their fallback. Old writers must drain. Rollback must retain strict readers through maximum cohort AND marked-individual expiresAt, including late optional writes; H1false alone is insufficient.

Two independent reviewers signed off exactb39 head. Localfocused34passed; types/lint/secrets passed. Runtime44 build and fullroot6321pass/21DBskip; finalb39 delta only isolates test criteria.

Actual PostgreSQL18 first CI run46607240066/job142503028116 passed all new cross-process initial/update/divergent/expiry races, cold sibling-rate recovery, sticky/malformed/null context and atomic-upgrade cases. The10205-row legacy upgrade took491.740ms; a repeated already-marked scan took5.779ms usingSeqScan. Those are isolatedCI timings, not Render capacity or customer latency. The later recovery-capture failure came from reusing its criteria alias for the new profile; b39 isolates the profile destination and preserves recovery assertions. Fresh run46608336495/job142506760342 has passed integration, capture and restore; navigation remains running at this checkpoint.

Staging read-only evidence: ProviderResultCache currently0rows, en_US.UTF8, onlyPK/cacheKey, unique(vertical,resultId), andexpiresAt indexes. No text-pattern prefix index. Empty-tableSeqScan does not establish scaled latency. PostgreSQL18 documents text_pattern_ops for locale-independent prefix matching; index assessment remains before performance/H1 claims: https://www.postgresql.org/docs/18/indexes-opclass.html . No schema migration was introduced.

Authorized dashboard inspection independently found the staging database Recovery page offering7-day PITR and enabled restore/export controls. No control was activated, no backup/export downloaded, and no settings changed. This is recovery availability evidence, not a successful managed restore drill. Synthetic full-schema82migration and cache dump/restore proofs remain separately scoped.

Production/main, supplier identity/contracts, worker mode and native publication were untouched. Same recovered fitted emulator and Preview app remain running.

## Final delivery checkpoint
PR7060 merged 8d6c438a299289510ad193c04f8bcec4eda0c9a4; reviewed head53666be4f2181a5b6911eef8ec343c764be75991 on fresh baseeb54b8b305384768c9a8f927daa1c97b33e438fa. All applicable CI green; root6329 pass/21DBskip, native2600 pass, build pass. Worker WEB COMPLETE2026-12-01T09:15:01.328965Z; public commit/health/database verified. Android actual downloaded Preview update01a230d9-747d-7945-ae04-0ca181c1e6ed runtime7cf9b5771cae58bd5eda70aedd0856616c7b6910 locally observed after ordinary foreground OTA reload, PID3548; no additional emulator restart. H1false; new hotel baseline pending. Flight/car unchanged403 retries remain stopped. Main/production untouched.



Oversight-copy note: bounded confidentiality/source-excerpt redactions and reference aliases may apply. The local original remains authoritative; see [availability](../evidence/EVIDENCE-AVAILABILITY.md).
