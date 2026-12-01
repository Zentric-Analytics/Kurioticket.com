# Search diagnostic provenance and preparation stages

Search diagnostics distinguish session and visitor-header preparation from transport time. Preparation failures remain failures in diagnostics even when the caller intentionally falls back. Diagnostic callbacks and clocks cannot change returned values or exceptions. Invalid or backwards clock samples omit timing rather than fabricate a duration.

Cache events label cohort publication, snapshot lookup, individual rows and cleanup where known. `required` describes the measured gate; these labels do not defer writes or change persistence ordering.

Provider diagnostic logs include a random process epoch and process ID. A valid Render source SHA is included when available. An optional UUID in `TRAVEL_DIAGNOSTIC_CONFIG_REVISION` is an operator declaration only. Missing or invalid declarations are unavailable; credentials remain unattested. Never derive revision identifiers from credentials or publish secrets. This change does not require an environment update.

Car fingerprints are comparable only within the same comparison scope. Factory instances have independent random salts and scopes. A matching fingerprint across different scopes proves nothing; process restarts require fresh comparison evidence.

These events do not establish physical-device software identity, supplier entitlement, credential equality, confirmed bookings or full end-to-end performance. Pool acquisition, rendering, interaction and actual-device acceptance need separate measurements. Existing privacy filters and diagnostic access controls remain required.

## Pool acquisition follow-up

Pool acquisition events measure the interval until pg hands a client to its caller. That interval can include queueing, DNS/TLS and new connection establishment; it is not isolated SQL execution time or proof of a queue bottleneck. Only waiting/total/idle connection counts and timing are recorded. SQL, connection strings, server addresses, errors and credentials are excluded. Existing request/cache-stage context is captured before acquisition so completion retains that correlation.

The diagnostic pool preserves Promise and callback APIs, caller-owned client release, original errors, and unchanged pool configuration. The adapter factory creates a fresh pool on each Prisma connection lifecycle and disposes each owned pool. A single disposable external pool cannot be reused as the factory baseline: the installed adapter clears it on dispose and would otherwise reconnect using an ordinary pool. No connection cap, timeout, TLS option or database parameter is tuned by this instrumentation.

## Cancellation during native search preparation

Cancelling a flight, hotel, car or progressive-hotel search stops that request's wait for session or visitor-header preparation. Shared storage work is not aborted or rewritten. A late storage completion/rejection cannot resume the cancelled request, emit another terminal event or start a fetch. Abort listeners are removed after settlement. Existing ordinary storage-failure fallbacks and non-search request behavior remain unchanged.

Preparation completion marked failed followed by a cancelled/superseded/UI-deadline terminal event represents the cancelled wait; it does not establish a storage fault. This correction does not make storage faster or unify transport/UI deadlines, and cannot explain a supplier HTTP403. No timeout, provider identity, authorization or consent behavior changes.
