# Private mobile software provenance — design gate

## Problem and evidence

Current native startup logs can identify the runtime and active update, but the profile footer deliberately omits Preview diagnostics. The physical iPhone owner reports version 0.3.0, build 6, November 23 release and staging API; those observations cannot identify the active OTA. Published Preview iOS runtime/artifact metadata is independently available from EAS, but publication does not prove device adoption. The Android emulator separately has a graphics-path ANR and cannot currently provide reliable UI acceptance.

## Proposed minimal channel

For the four existing native staging search entry points only, attach bounded first-party software metadata derived from the existing runtime diagnostics reader. Do not change public profile UI, supplier-facing User-Agent/IP/credentials, entitlements, transport deadlines or request payloads. Do not add a generated installation/device/user identifier. Artifact runtime/update identifiers are shared by every installation of that artifact.

A versioned marker permits the backend to recognize the additive report. Existing native platform and app-version declarations remain distinct from authorization. Optional fields: numeric native build, constrained runtime, active update UUID, known Preview/production channel, embedded/OTA launch category. Unknown fields remain absent. Never insert expected build numbers or assume that a published group UUID equals an installed update UUID. Do not include project credentials, account/visitor/session IDs, raw errors, private URLs or hardware models.

On staging only, parse and independently validate an allowlist. Emit one request-correlated private operational observation at admission; label it client-reported and untrusted for authorization. Do not forward it to suppliers, persist it into customer-facing history DTOs or render it publicly. It does not authorize sandbox access or authenticate an application binary. Missing reports from old clients must not reject or alter their searches.

## Validation before implementation/integration

- Parser rejects arbitrary text, malformed UUIDs, oversized values, invalid versions and unknown channels; failures cannot affect a search.
- Native module/metadata absence is harmless and remains unknown; existing binary compatibility and Hermes startup checks pass.
- Every platform/product transport contract retains payload, supplier identity and authorization behavior. Production emits no new report under the staging-only scope.
- Server observation contains no credential, session, visitor, device, account or search-criteria values; logs remain private. Header declarations are never authentication or permission inputs.
- Full native/backend/PG/build checks and independent privacy/security review pass.
- Worker publishes only a compatible Preview OTA; native fingerprints stay unchanged.
- A real authorized request reports an active update that is then reconciled with EAS artifact metadata. Device UI acceptance remains a separate observation.

## Alternatives and limits

Owner screenshots/release notes do not establish current OTA identity. A public diagnostic screen conflicts with existing product requirements. A new native binary is outside current authorization and unnecessary for this channel. New telemetry infrastructure or reuse of the Preview worker database is unnecessary. The existing startup console remains useful where a physical native console is available.

This design has not been implemented or approved by review yet. It cannot cure emulator graphics failures, supplier HTTP 403, or an incompatible old installed runtime that cannot adopt the new reporting code. Such cases remain explicit evidence gaps rather than a reason to invent software identity.

## Independent review conditions and pre-search bootstrap refinement

Independent architecture/privacy review found this feasible, conditional on a dedicated strict serializer, omission of unknown fields, independent exact staging gates, harmless readers/parsers/sinks and negative boundary tests. Do not spread the existing runtime diagnostic object: it contains project/API data and normalizes unknown embedded state to false. Do not describe an OTA-owned version fallback as installed binary metadata.

Pre-search software verification must not require a genuine supplier search. Extend only the existing /api/mobile/v1/config bootstrap request with the same bounded artifact report; do not create another request, telemetry service or customer-facing screen. At bootstrap, existing Expo Updates constants can report runtime/update/channel; absent native build metadata remains absent. Avoid asynchronous initialization or additional optional native bridge calls on the search/bootstrap critical path. Existing startup metadata may enrich later reports without inventing a build.

The backend bootstrap observation may use its own server-generated operational observation ID. Search observations must use the existing server-selected canonical request ID after admission; that ID can originate from a validated client UUID and is not an authentication capability. Do not fork the authoritative search/session identity just to log metadata. Every record is explicitly an untrusted client report, not proof of binary integrity, device ownership or UI results. Production/default/malformed server configuration cannot enable logging, regardless of client channel, host or headers.

Oversight-copy note: bounded confidentiality/source-excerpt redactions and reference aliases may apply. The local original remains authoritative; see [availability](../evidence/EVIDENCE-AVAILABILITY.md).
