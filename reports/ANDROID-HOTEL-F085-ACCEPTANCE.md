# Android hotel acceptance — staging f085fa3

PR #7061 merged as f085fa3bdd4b95ca0895e95af898cd41f4d54749 after all applicable CI and two independent reviews. Worker classified WEB and completed at 09:54:02.388034 UTC on December 1, 2026. Normal browser configuration identified the served commit; health and database connectivity succeeded. PowerShell separately received a Cloudflare challenge; no bypass or security setting change was used.

The same preserved, fitted emulator runs Preview APK build53/version0.3.0 with active downloaded update01a230d9-747d-7945-ae04-0ca181c1e6ed/runtime7cf9b5771cae58bd5eda70aedd0856616c7b6910. Local logs and private staging software observation agree. This does not identify an owner's physical device. No additional emulator restart, reset, reinstall, native build or OTA publication occurred.

## Search and navigation
New York city; December25–29,2026;2adults,0children,1room. After legitimate destination reselection, native request27ced644-f11d-4864-9aa5-2a3c4e5ea8aa correlated with canonical server2b1d2279-8000-4cdc-ab1d-d23af9e62aef. Nine supplier initial/poll/metadata/page responses were HTTP200. Android displayed3782 initial and10204 final offers.

[Oversight redaction: Generalize property and room labels; preserve timing and navigation outcomes. Detailed contemporaneous evidence remains in the local authoritative record.]

| Measurement | Prior8d6 baseline | Currentf085 |
|---|---:|---:|
| First native state publication |17.597s|17.176s|
| First viewport callback |24.605s|24.983s|
| Final native state publication |37.025s|43.953s|
| Initial server response |16.122s|15.808s|
| Continuation server response |18.433s|18.071s|
| Same hotel's server details response |6.066s|1.484s|
| Details transport bytes |6948|6948|
| Continuation session preparation |approximately0.003s|7.779s|

The details observation supports retaining request-local reuse. This is one before/after observation, not an SLO or controlled performance guarantee. Criteria/property and response byte size matched, but runtime load and execution timing were not controlled.

The final inventory delay increased despite slightly lower server request durations. Native diagnostics isolate7.779s inside continuation session preparation before transport timing. That interval overlaps the state-to-viewport interval; it is not established as keychain execution time, render time or network time separately. The code path calls readSession/readStoredSession/SecureStore and revision checks. Preserve expiry, revocation and account isolation while investigating; do not bypass session reads speculatively.

## Preserved-location recovery failure
Applying an unchanged edit at09:54 correctly produced no new request. A new homepage submission at09:55 returnedHTTP422 inapproximately952ms, canonical88d5803b-03ed-4080-ae28-fd5f29e7f7c6. No supplier phase occurred. The retained signed location was selected around09:21, beyond its15-minute lifetime. UI displayed generic temporary unavailability instead of actionable reselection guidance. Normal autocomplete reselection of the same city retained dates/occupancy and restored supplier200 responses. No token values are retained in these artifacts.

This is a local expired-selection recovery problem, not an unexplained supplier403. No unchanged denial retry was conducted. Record asMF013 for explicit, secure recovery behavior.

## Remaining limitations and decision
RetainPR7061 andPR7060. H1 remainsfalse; independent conditional-activation gate reviews requested. Android flight/car unchanged403 experiments remain stopped; flight identity remains reverted. Main/production, credentials and unrelated development were untouched.

[Oversight redaction: Remove individual monetary/breakdown values; preserve unresolved pricing qualification. Detailed contemporaneous evidence remains in the local authoritative record.]

Evidence: android-hotel-f085-native-events.json, android-hotel-f085-server-lifecycle.json, android-hotel-f085-supplier-responses.json, android-f085-pre-supplier-422.json; source and CI reportR06-DETAILS-COHORT-REUSE.md.


Oversight-copy note: bounded confidentiality/source-excerpt redactions and reference aliases may apply. The local original remains authoritative; see [availability](../evidence/EVIDENCE-AVAILABILITY.md).
