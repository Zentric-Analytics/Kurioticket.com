# Feature Controls

The active registry contains six travel controls: `FLIGHT_SEARCH_ENABLED`, `HOTEL_SEARCH_ENABLED`, `CAR_SEARCH_ENABLED`, `DEALS_ENABLED`, `PRICE_ALERTS_ENABLED`, and `PRICE_ALERT_PROCESSING_ENABLED`.

`PRICE_ALERTS_ENABLED` blocks creation of both Automatic and Target alerts and blocks reactivation, while preserving view and delete access. `PRICE_ALERT_PROCESSING_ENABLED` causes the single processor for both strategies to return successfully before candidate reads, provider calls, notifications, email, or state mutation.

Staging **Settings → Feature controls → Result-bound Search Verification** uses the server-only `TRAVEL_RESULT_HANDOFF_V2_ENABLED` control. It defaults to off and applies to negotiated Desktop web, Mobile web and iOS requests. An enable request requires an available purpose-derived signing key. Disabling the control stops issuance and proofless account recovery after existing feature-control caches converge. Previously issued proofs retain their individual deadlines and all existing ownership and result checks. See the rollout and verification requirements in [Travel handoff provenance](./travel-handoff-provenance.md).

Production changes retain the existing authorization, reason, and immutable `AdminAuditLog` requirements.
