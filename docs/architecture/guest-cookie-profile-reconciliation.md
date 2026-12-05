# Guest profiles and consent-scoped operational history

The Admin directory displays one Guest classification. The underlying analytics visitor credential and the short-lived operational search credential remain distinct. A guest profile is not a permanent identifier for a person who has not consented.

## Consent display

Essential is always active. Performance and Marketing are not available. Accepted Analytics requires a currently eligible, unlinked Visitor. Browser refusal is observed through the existing denial marker on necessary requests; updated native clients can report an explicit refusal or undecided choice on requested operations. Missing evidence, legacy clients and unknown choices are not refusal. A retired analytics credential is shown as withdrawn, not as an active grant. Operational observations are dated, not an assertion of the current device's choice. Registered profiles cannot claim an account-wide consent choice across devices.

## Reconciliation

The session cohort uses environment-scoped SearchHistory and RedirectLog records. An operational session is represented under a currently consented Visitor only where the recorded signed-session expiry evidence is valid at the time of the operations, there is exactly one visitor ID, no account-owned or conflicting record, and the Visitor remains eligible. No optional events are replayed, no new permanent identifier or mapping is stored, and no guest is merged by IP, location, device or timestamps alone. Separate or ambiguous records remain separate. Consent before any operation containing both credentials cannot be inferred from old records.

After withdrawal the Visitor is not an eligible optional identity. Independently recorded operational session IDs can still expose necessary search/handoff evidence under operational scope, including valid recorded session evidence from retired unlinked visitors. Legacy records without the necessary evidence remain available only through appropriate operational reporting; the retired visitor ID is not a fallback session ID.

The directory counts recorded identities and sessions, not distinct people. Cookie lifetimes and the existing consent gate remain unchanged. No migration or retroactive attribution is introduced.

## Verification before release

- PostgreSQL: before grant, grant with verified same session, conflicting ownership, environment isolation, withdrawal, repeated grant, account switch, expiry and missing evidence.
- Desktop/mobile web and installed iOS/Android: explicit refusal, accepted, undecided, withdrawal, legacy clients, search and provider handoff continuity, unchanged optional tracking boundary.
- Admin browser QA: identical Guest labels, read-only cookie status, preserved navigation, access and history, no misleading unique-person metrics.
- Performance: confirm directory and scoped history reads on representative data.
- This source change does not certify the deployed runtime; native observation requires updated app builds and historic records are not backfilled.
