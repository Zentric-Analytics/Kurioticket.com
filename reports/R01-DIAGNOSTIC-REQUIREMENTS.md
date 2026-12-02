# R01 diagnostic requirements and privacy boundary

Design in progress; not yet implemented. Keep request behavior and supplier identity unchanged.

## Evidence to add

1. Native preparation: monotonic start/completion/duration for session retrieval and visitor headers, before the existing transport timer. Report completion/fallback category only; never actor, bearer, visitor token or storage contents. Preserve newer consent/account epoch checks introduced since the audit.
2. Server comparison: random per-process comparison epoch shared with HMAC fingerprints. Equal epochs permit comparison; differing epochs explicitly forbid comparing fingerprints. Do not export the salt, use unkeyed IP hashes, or introduce stable cross-process customer tracking.
3. Provenance: attested release commit where available; a separate optional operator-declared non-secret configuration revision. Missing revision must be reported as unavailable, not inferred from a variable name or a secret-derived hash. A source commit does not prove a credential revision.
4. Cache attribution: bounded stage labels for mandatory cohort/aliases, mandatory fallback rows, optional individual rows and cleanup, propagated through async diagnostic context. Queue, acquisition/transaction and encoding remain distinct; label unmeasured layers honestly.
5. Native derivation and interaction: aggregate phase timings, React commit boundary and press-to-navigation events with no selected offer IDs or payloads. A viewability callback is not a physical frame; a JS press handler cannot observe a touch that the native layer never delivered.
6. Transport/projection: explicitly identify fetch resolution as buffered native response completion; do not claim first byte or wire bytes. Preserve production final grant/revocation checks and report their timing separately from route serialization.

## Required tests

Allowlists reject unknown labels, raw payload/criteria/header/identity fields and arbitrary error text. Concurrent async contexts retain the correct search ID/stage. Sink or clock failures cannot fail a search. Cancellation/account switching does not leak optional activity or emit success for discarded work. Epochs differ across isolated process instances while same-process comparisons stay scoped. Instrumentation adds bounded events per phase/batch, never one event per offer. Representative120/1000/2758/5000 flights and3779/10204 hotels measure host overhead separately from native device evidence.

## Rollout

Use independently reviewed commits/PRs with unchanged API contracts and provider requests. Verify staging release and active compatible mobile update before device acceptance. Do not perform new rejected supplier trials just to populate diagnostics. R03 authorization evidence remains a separate prerequisite for genuine acceptance.
