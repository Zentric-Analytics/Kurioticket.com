# Search diagnostic provenance and preparation stages

Search diagnostics distinguish session and visitor-header preparation from transport time. Preparation failures remain failures in diagnostics even when the caller intentionally falls back. Diagnostic callbacks and clocks cannot change returned values or exceptions. Invalid or backwards clock samples omit timing rather than fabricate a duration.

Cache events label cohort publication, snapshot lookup, individual rows and cleanup where known. `required` describes the measured gate; these labels do not defer writes or change persistence ordering.

Provider diagnostic logs include a random process epoch and process ID. A valid Render source SHA is included when available. An optional UUID in `TRAVEL_DIAGNOSTIC_CONFIG_REVISION` is an operator declaration only. Missing or invalid declarations are unavailable; credentials remain unattested. Never derive revision identifiers from credentials or publish secrets. This change does not require an environment update.

Car fingerprints are comparable only within the same comparison scope. Factory instances have independent random salts and scopes. A matching fingerprint across different scopes proves nothing; process restarts require fresh comparison evidence.

These events do not establish physical-device software identity, supplier entitlement, credential equality, confirmed bookings or full end-to-end performance. Pool acquisition, rendering, interaction and actual-device acceptance need separate measurements. Existing privacy filters and diagnostic access controls remain required.
