# Remaining trusted search admission design

Verified configuration: both BOT_TRUST_RENDER_WORKSPACE_INGRESS and BOT_REQUIRE_EDGE are unset on the staging web service; no linked environment groups or inline start-command overrides were displayed. H1 remains false. No setting was changed.

Code findings: ordinary flight/hotel search and Android progressive hotel admission use getClientIp, which selects the first caller forwarding-header token. Ordinary car search has no corresponding admission check although a car-search storage partition is registered. Recognized crawler requests have separate database-backed reservation and must preserve their quotas, identity and audit lifecycle. The provider-facing address helper is a separate contract; this work must not change it or supplier identity.

An IP-shaped value, matching Host, Rndr-Id or CF-Ray does not authenticate ingress. Existing trustedBotIngress supports authenticated edge assertions, then an explicitly enabled staging Render workspace trust boundary. The latter explicitly includes private workspace/region workloads capable of asserting arbitrary headers. The observed unset flag is not operator acceptance of those workloads.

Options requiring evaluation:

1. Reuse a verified existing authenticated edge assertion for ordinary search admission. Requires evidence of the actual edge deployment and strip/overwrite behavior. No new service or credential is authorized merely by this design.
2. Use the existing Render workspace boundary only after its actual private callers and controls are inventoried and the boundary accepted. Do not silently enable the flag based on the public proxy's behavior alone.
3. Use a server-owned product-wide safety budget without claiming client identity. This bounds supplier dispatch despite forged headers but creates collective availability coupling; thresholds require measured authorized capacity and explicit documentation. It is not equivalent to per-customer admission.

Client UUIDs, OTA metadata, unauthenticated cookies and forwarded addresses cannot become authentication or trusted quota partitions. A future correction should centralize product admission, cover the missing ordinary car path, preserve crawler reservation, reject before supplier dispatch, return bounded no-store 429/Retry-After responses, and isolate products from each other's capacity. Multi-instance quotas need explicit shared-state design; current process-local controls do not provide them.

Acceptance must use isolated route/provider stubs for forged-header rotation, missing/invalid assertions, product isolation, malformed requests, exact reset/retry behavior and zero dispatch on denial. No live supplier flood or unapproved ingress flag is needed. Successful customer traffic and old native request compatibility must be checked separately.

This is a design checkpoint, not an implemented security correction or proof that staging ingress is trusted. The bounded-memory correction in PR7046 remains valid independently.


## Workspace ingress inventory — 2026-12-01 continuation

Read-only Render service inventory in the previously confirmed workspace returned five unsuspended Oregon resources: Kurioticket-web-staging(web), kurioticket-preview-release-worker(background worker), HR Email Outbox - Staging(cron), Zentricanalytics.com-Staging(web), and Kurioticket.com-staging(cron). No preview service appeared in the includePreviews inventory. This includes another application and an HR task, so the network boundary cannot be treated as Kurioticket-only from service names or ownership. Inventory is not a proof of individual caller authorization, code safety, SSRF absence, temporary shell absence or header overwrite behavior. It does not identify actual requests made by those resources.

Current source docs/bot-security.md104–106 explicitly requires operator acceptance of every workspace/region service, preview, shell and forwarding path before enabling BOT_TRUST_RENDER_WORKSPACE_INGRESS. No setting was enabled and no broader trust accepted. Remaining evidence is actual edge deployment/strip-overwrite provenance or complete workload/caller controls and accepted boundary. Supplier-facing identity remains separate. Any interim product-wide safety budget must state collective coupling and measured thresholds rather than falsely authenticating forged forwarded-IP partitions. Ordinary car admission and shared-state capacity remain unresolved.
