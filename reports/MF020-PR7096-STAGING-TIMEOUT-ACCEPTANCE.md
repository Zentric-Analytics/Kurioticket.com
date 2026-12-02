# PR7096 staging diagnostic acceptance

PR7096 passed seven exact-head CI workflows and merged through strict dev protection at 6e7144710df0f74724f5b1adcee44383831df87d. The merged tree0553bf1785c075f80e5fb2d0f361e4be9bad1f16 matches the reviewed candidate. No bypass, main or production change.

Both existing staging services automatically deployed that source: worker dep-dc85ve6k1f9s739r6kr0 and web dep-dc8610e7bikc738i9ue0. The canonical release cycle reached COMPLETE at2026-12-02T18:25:00.95419633Z, followed by NO_CHANGE. Fresh runtime checks verified Node24.14.0(worker)/24.14.1(web), the fixed Git2.39.5 binary digest and exec path, stable regular single-link binary, equal real/effective IDs, no Git environment selection keys, HOME present and XDG unset. Web health returned healthy/database connected at18:25:11.855Z. H1, cooperative options and private probe remained false.

One actual committed --check per service reported the fixed source-guard category timeout: worker2217.346853ms and web2221.151883ms including startup/cleanup. Both exited1 with no signal/error code/stdout. Before/after index identity, metadata and SHA256 were equal, with no index lock. Source guards rejected before database client/pool creation. No full catalog capture or historical report ran. Safe category observability is accepted; clean-source/operator acceptance remains failed.

This establishes a supervised2000ms budget expiration, not the internal operation responsible. Coarse60second Render CPU/memory telemetry is not per-task timing and does not prove saturation, OOM or a causal scheduling delay. No unchanged retry or limit increase follows from these results.

Fresh expected artifact15633418056/run46930834376 passed official ZIP digest, single-member transport, strict parser and internal hashes. Its synthetic checkout and protected merge have the same tree; all84 immutable migration blobs reproduce the inventory digest. Independent R01 review is clear. Live database identity/quiescence/capture remain separate unmet gates.

Next bounded diagnostic design: closed-enum, versioned ASCII phase markers on the existing bounded task stdout, parsed only for the fixed trusted source-task module. Preserve raw-byte limits, freeze at terminal failure and expose only the latest observed phase through branded fixed CLI output. Buffered delivery and inherited stdout are explicit advisory limitations. R02 independent design review requires split/malformed/oversized/truncated/late-marker/generic-task isolation and unchanged cleanup tests before adoption. No such source change is implemented at this checkpoint; no deadline or security waiver is proposed.

Evidence retained locally: MF020-PR7096-PROTECTED-MERGE.json, MF020-PR7096-LIVE-NOCONNECT-TIMEOUT.json, MF020-PR7096-COARSE-RESOURCE-OBSERVATION.json and R11-7096-bbb2e30-artifact-proof.json. Raw/runtime-index details stay local. This report is the safe oversight summary.
