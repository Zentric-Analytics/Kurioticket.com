# Admin Overview: metric integrity and observation limits

The Operations Snapshot uses database-backed aggregates. Do not substitute example counts or zero for unavailable data.

- **Total accounts:** all User records, including DELETED tombstones; this is not the number of usable customers.
- **Enabled accounts:** User records with status ACTIVE, including customer and staff roles.
- **Suspended accounts:** User records with status SUSPENDED.
- **Deleted accounts:** retained User records marked DELETED; permanently erased records cannot be counted.
- **Account role breakdown (backend):** ACTIVE records grouped by customer, admin, and support roles, plus pending-deletion accounts. These totals reconcile to the current account lifecycle snapshot, but the detailed breakdown is intentionally not repeated beneath Operations Snapshot.
- **Online Users (Overview):** `onlinePresence.total` counts distinct verified active accounts plus guest sessions seen in the last 90 seconds on desktop web, mobile web, Android and iOS. Guest sessions can represent the same person on different devices. The count is independent of the reporting period.
- **Historical registered accounts with observed journey activity (backend):** distinct verified registered account IDs with eligible, consented journey activity in the selected time window, using existing journey ownership and environment rules. This remains available for funnel analytics but is no longer duplicated as a second Active Users card in the Overview.
- **Human admin actions:** audited events with a non-null adminUserId within the selected time range, excluding unattributed system entries.
- **Recently observed visitors (5 min), API only:** distinct consented Visitor records whose lastSeenAt was updated by an authenticated/consented activity request in the preceding five minutes. The metric remains available from the backend, but is not displayed on Overview; the single Active users card uses a separate heartbeat-based count. It is not a live user count.
- **Support and deletion attention:** current workflow status counts, not historical events.
- **Journeys and funnel:** consented journey events within the selected range, not all searches and not confirmed bookings.
- **Operational searches:** SearchHistory records in the selected range and environment; they may include searches without a consented journey.
- **Provider operational health:** observed provider logs over the stated 24-hour window; configuration/readiness is separate from actual call health.
- **Recent admin activity:** AdminAuditLog entries, not customer browsing history. Entries distinguish attributable human and system events, show explicit UTC timestamps, and show an unavailable state when the read fails.

The Online Users card refreshes through an authenticated presence-only endpoint every 30 seconds while the Overview tab is visible. The Overview labels its deployment Staging or Production. The shared reporting period supplies the same inclusive start and exclusive end to Platform Search Activity and the historical Operations Snapshot metrics. Total accounts and Online Users use current state, and provider traffic uses its own 24-hour window. User rows have no environment field, so account totals depend on deployment database isolation. The API fails closed when it cannot load its database-backed summary.

## Operational presence

Website pages send a heartbeat every 30 seconds while visible and connected, including Admin dashboard routes for authenticated accounts. Android and iOS send while the app is active and focused. Verified active accounts of all roles (USER, SUPPORT, ADMIN), together with unauthenticated presence sessions, contribute to the same online metrics. Reading without interaction keeps presence current. After a tab closes or hides or the app backgrounds or disconnects, its last heartbeat can contribute for up to 90 seconds. Existing authentication expiry and logout still apply.

A deployment needs its existing configured database and valid server-side `AUTH_SECRET` (or `NEXTAUTH_SECRET`). No new Render environment variable or online-presence feature flag is necessary. The metric shows **Not configured** only if a required existing database or signing configuration is missing. With configuration in place, the snapshot exercises the actual heartbeat insert and renewal in a short transaction and removes the probe before it becomes visible, then reads the active count. It shows **Unavailable** on inconsistent public origins, a heartbeat handler failure observed by the current server in the last 90 seconds, probe failure, or aggregate failure and **0** when the probe succeeds and no eligible sessions remain. The database probe verifies the server-side write path. Check both public endpoints and any trusted ingress classifier during rollout to verify delivery from clients.

Native builds before PR #6823 cannot send presence. Builds with that PR still require recent touch activity until they receive this foreground update. Deliver it to Android and iOS through a compatible Expo update on the installed build's channel and runtime. If compatibility cannot be established, distribute new Preview builds (Android APK, iOS TestFlight) or new production store builds through their existing release pipelines. Preview targets `https://staging.kurioticket.com` and uses a fingerprint runtime. The checked-in Preview 0.3.0 build 4 and Production 0.3.0 Android build 5 and iOS build 4 source revisions predate the presence hook. Inspect the device’s installed update identity before treating any of those binaries as covered.

An environment- and transport-bound, signed, 30-minute credential identifies a source. The website and native clients keep this credential only in memory and never write a separate online-presence cookie or browser storage entry. Active same-origin browser tabs share their credential through an in-memory BroadcastChannel when available; a full navigation or reload can create a new anonymous source until the previous one expires after 90 seconds. The client must return the issued credential before a session is counted. Active clients renew it before expiry, preserving the source. One source can switch from guest to verified account on sign-in. Signed-in counts deduplicate across sources using canonical account sessions and recheck revocation, expiry, account status, verification and session version. Separate browser profiles or app restarts can create separate guest sessions. Browsers without reliable cross-tab coordination may briefly report two guest sources if tabs open simultaneously before a cookie exists. Native guest platform comes from the client transport declaration, canonical mobile session metadata takes precedence for accounts, and browser platform uses client hints with a device-type fallback.

The Users Directory displays a separate four-card Online Users row: overall online presence, iOS, Android, and Website. Website is the union of desktop and mobile web presence, deduplicating verified signed-in accounts of all roles across both while counting anonymous presence credentials as sessions. It is not calculated by summing the two web counters. These live cards use the independent 90-second window and do not change with the directory's historical date filters. The underlying platform breakdown remains available in Platforms & Devices.\n\nThe store keeps the environment, a hash of the random source ID, platform, latest heartbeat and an optional canonical account session reference. The route does not record events, URLs, IP addresses, user-agent strings, search terms or device fingerprints. Presence has no link to the optional analytics visitor identifier. Admins read the aggregate through the existing authorization boundary. Revoked account sessions stop contributing, and deleting a canonical session cascades to its presence rows. Bounded sweeps on presence reads and writes remove rows after 15 minutes. During a prolonged shutdown, run `DELETE FROM "OnlinePresenceSession" WHERE "lastSeenAt" < CURRENT_TIMESTAMP - INTERVAL '15 minutes';` on each deployment database for physical cleanup. Logical expiration always follows the 90-second window.

Browser automation identified through WebDriver skips the heartbeat. A trusted ingress classifier can exclude verified traffic on both endpoints using `ONLINE_PRESENCE_INGRESS_SECRET` and `X-Kt-Verified-Automation`. The header contains the Unix timestamp in milliseconds, a dot, and a base64url HMAC-SHA256 over newline-separated `verified-automation-v1`, deployment environment, endpoint pathname and timestamp. Use a distinct key per environment, strip inbound copies of the header at ingress, and sign only verified bots or approved automation. The server allows 60 seconds of clock skew and ignores invalid proofs. User-agent strings alone do not identify bots. Automation that the browser or ingress cannot verify may contribute.

**Purpose and privacy review.** Kurioticket uses aggregate operational presence to understand live load and investigate service degradation. Service reliability and incident response are the documented operational purposes; the privacy owner must confirm the applicable lawful basis and disclosures before this automatic monitoring ships to production. The dedicated web credential is memory-only (no online-presence cookie or local/session storage), and the database retains only short-lived, minimal operational state. Cross-tab sharing is ephemeral and never persisted. This reduces device-storage concerns but does not eliminate the need for a privacy and retention review. Optional analytics choices and withdrawal continue to govern the existing visitor and journey pipelines.

## Previous Overview implementation

The sections below retain historical context. The consented website heartbeat and `websitePresence` API field remain available for existing consumers.

## Consented website presence (rolling 90 seconds)

The **Active users** card is based on explicit foreground website heartbeats, not the previous `Visitor.lastSeenAt` or customer account lifecycle counts. The website sends POST `/api/identity/presence` every 25 seconds while the public page is visible and the existing optional analytics consent has been confirmed. The endpoint checks a valid HttpOnly visitor cookie, a valid same-origin browser POST, the current consent record, and the authenticated account when applicable. It does not accept browser-supplied user IDs.

Each eligible visitor has a nullable last website-presence timestamp and its deployment environment. The Overview counts consented heartbeats less than 90 seconds old, deduplicates verified accounts across browser identities, and counts unlinked guest identities separately. Missing schema/storage produces **Unavailable**, never a fake zero. Staging and production are separated. A hidden or closed tab stops sending; expired timestamps cease contributing automatically. This metric **does not count people who declined analytics, offline tabs, native-app activity, or every person on the website**. It is an observed lower bound, not a guaranteed exact online count. Consent withdrawal clears the presence fields and the query excludes withdrawn consent immediately.

## Overview presentation and non-duplication

Operations Snapshot remains the single concise location for nine headline metrics. On desktop it uses three balanced rows of three; smaller widths use a two-column responsive grid. Detailed enabled-account role totals and the older five-minute observed-visitor count are **not repeated below the Snapshot**. They remain computed in the canonical service response for other administrative consumers and auditing; no statuses, user records, attribution rules, or data collection have been removed.

The single Active users card shows the live 90-second consenting website-presence estimate, including registered accounts and guest browser identities. Its explanation of consent, coverage, and independence from the reporting-range selector remains behind the keyboard-operable "How it's counted" disclosure. The historical journey account count remains in the backend analytics response and is no longer displayed as a duplicate card.

## Phase 2 — Provider operational integrity

Readiness means provider configuration permits requests; it never guarantees successful upstream responses or real booking availability. Operational health uses the last 24 hours of environment-scoped `ApiProviderLog` records, independently of the Overview reporting-range selector.

Each provider reports successful, degraded, failed and disabled calls. **Attempted calls** exclude disabled requests. Failure rate is failed/attempted, or unavailable when no calls were attempted. A ready provider is classified **FAILING** when there are failures but no successes, or when at least ten attempts have a failure rate of 75% or more; otherwise adverse calls classify it **DEGRADED**. A ready provider with only disabled calls has **NO_RECENT_ACTIVITY**, never HEALTHY. The separate flight/hotel/car service breakdown includes zero-traffic services and safe, aggregated failure categories (no raw provider responses). These read-only changes do not overwrite historic logs or attempt live provider retests.

The Operational Search Health section separately reports `PARTIAL` SearchHistory outcomes that returned at least one offer and those that returned no offers. Partial is an operational processing state, not a guarantee that usable inventory reached the customer. Both subcounts come from the same environment and reporting-range filter and must add up to all partial searches.

### Staging diagnosis observed October 27, 2026

In the inspected rolling 24-hour staging logs, KAYAK sandbox reported 111 authorization-related FAILED calls (110 flight, 1 hotel) and 1 successful flight call. The service returns sanitized `unauthorized` for 401/403 provider responses. **Root cause not yet confirmed:** credentials, provider authorization/entitlements, gateway policy, and account permissions require verification with the provider. Do not change keys or silently bypass these errors; never publish raw credentials or upstream responses. Duffel separately recorded 111 successful flight calls in that observation window. These figures are historical observations, not hardcoded dashboard values.

## Phase 3 — Provider handoff coverage and consent integrity

The Handoff Correlation area reports both environment-scoped provider redirects and their **separately validated** consented journey coverage. `operationalHandoffs.total` includes every explicitly environment-tagged redirect in the selected date window, including records without a visitor ID. `inConsentedJourneys` and `outsideConsentedJourneys` reconcile to that total. Eligible handoffs are validated against the existing journey consent, current-account eligibility, source ownership and environment predicates; `exactSearchLinks` requires an explicit verified search. A legacy handoff outside that set is never guessed into a funnel. `withoutVisitorIdentity` means no visitor attribution was stored, not necessarily that someone declined consent. Untagged legacy records remain outside an environment-specific total. The field definitions and time-window caveats are in `docs/admin-journey-data.md`.

This is a read-only reporting improvement: it creates no synthetic events, changes no visitor consent or database records, and does not claim a provider handoff is a completed booking.

## Phase 4 — Dashboard interpretation and status clarity

No metric backend calculation or section layout changed. Account and workflow counts represent **current database state**; consented active website identities represent the **rolling 90-second window**; recorded journeys and human-attributed audit rows use the **selected reporting range**; provider calls use their separate **24-hour window**. The provider attention count now includes NOT_READY, as well as DEGRADED and FAILING, so an integration blocked from running is not silently treated as healthy. NO_RECENT_ACTIVITY stays distinct, and a zero attention count is not proof of successful traffic.

Platform configuration alone is not verified authentication, email delivery, or provider authorization. Missing recent success/failure timestamps are labelled "None recorded in window" rather than "Unavailable", and no attempted-call timing is "No timing recorded", not zero. Search SUCCESS means processing finished even if it returned no offers; PARTIAL can also have zero results. Observed journey stages can arrive out of order and must not be interpreted as linear conversion rates, bookings or revenue.

## Default Overview reporting window — October 27, 2026

The Operations Snapshot picker now defaults to **Last 24 hours** on `/admin` or when an unsupported range is supplied. A deliberate seven-day or 30-day selection remains available through `/admin?range=7d` or `/admin?range=30d`. Each recognized window explicitly passes matching UTC `from` and `to` bounds into the canonical Overview service, rather than relying on a different implicit backend default. Direct calls to the Overview API without time parameters also default to the rolling 24-hour period. Refreshing preserves explicitly selected ranges.

The selected window applies to historical journeys, search outcomes, redirect attribution and human audit actions. It **does not** change current account/support/deletion statuses, the separate 90-second consented Active Website Users heartbeat, or provider logs' 24-hour observation window. No historical data is changed or synthesized.

## Final Overview accuracy and readability polish (October 27, 2026)
Provider failure rates now display one decimal place and extremely small nonzero failures as `<0.1%`. Disabled calls remain excluded from the attempted denominator. The Overview and Providers screens share formatting. Contributed consented events remain distinct from all operational searches. Recent Admin Activity is explicitly the latest six audit records regardless of selected range. Compactness and typography are improved while keeping diagnostics visible. No recorded data or reporting windows change.


## Compact Overview presentation (October 27, 2026)

The Overview is an **operational summary and navigation surface**, not an exhaustive report. It now presents four primary metrics (total accounts, consented active website identities, operational searches and eligible customer journeys), three actionable attention counts, four consented visitor-action counts, four operational search outcomes, three outbound-handoff counts, three per-provider call health figures, three per-workload counts, four technical readiness/configuration indicators, and the three most recent audit actions. Each summary links to the existing dedicated admin page.

This is **presentation-only**. The authenticated, environment-scoped canonical Overview reads, underlying database models, reconciliations, date windows, consent checks, failure rates, and provider classifications have not been changed. All operational search rows are deliberately separate from consented journey events; outbound redirects do not prove bookings. Configured credentials are not proof of successful email delivery, provider authorization or end-to-end sign-in. Active website users still uses the independent 90-second presence window. Provider health continues to use its independent 24-hour observation window. The selected period continues to apply to historical searches, journeys, redirects, and audit action totals. Recent Admin Activity continues to show the newest actions across all dates, now limited to three on the Overview.

Full provider service breakdowns, failure reasons, call timings and last-error/success timestamps remain available at `/admin/providers`; full customer-journey rows at `/admin/journeys`; search operations at `/admin/searches/activity`; outbound redirects at `/admin/redirects`; support queues at `/admin/support`; deletion workflows at `/admin/account-deletions`; platform configuration at `/admin/system`; audit records at `/admin/logs`. The new Overview cards and sections include direct navigation shortcuts to these actual routes. No backend data or records have been removed or inferred. A failed overview read continues to show an unavailable state, not fabricated numbers.


### Proposed staging-only guest access preview (not approved for activation)

GUEST_FIRST_ACCESS_PREVIEW is disabled by default and always disabled in production.
The nullable migration does not backfill existing records. Do not enable collection
on customer traffic until the privacy owner confirms operational necessity, lawful
basis, disclosures and retention; use isolated synthetic QA first.

The preview observes first access only after the guest returns a verified presence
credential. It stores coarse device information and trusted-edge country only in the
existing short-lived presence row (90-second live window, 15-minute cleanup).
It creates no new cookie, raw IP, city, raw user agent, fingerprint, optional
page history or persistent visitor ID. The existing writer is the fallback
if preview storage fails. A new live interval or intervening account resets first seen.

The Admin live View Activity key is a domain-separated HMAC of the existing
hashed source and environment; it is not a credential and requires Admin
authorization plus an exact current observation. It never joins operational
search or Analytics visitor IDs. Historical guest first-access association and
retention require a separate reviewed design. This preview does not implement
that association and is not a substitute for the requested historical activity view.

Staging retention sweeps also clear preview fields on account-owned rows, stale observations and when the preview is disabled. Physical cleanup is best effort; logical visibility is restricted to exact current guest observations. The preview needs database-backed expiry and transition testing before activation.


### Read-only staging live guest navigation

The live View Activity action can use the existing verified guest roster even
when GUEST_FIRST_ACCESS_PREVIEW is disabled. It does not start a new collection,
set a cookie, or change counts or historical readers. Its domain-separated HMAC
is computed from the existing hashed source and environment; it is not persisted
or usable as a presence credential. Admin authorization and a fresh verified
anonymous roster match are required on every page load. A signed-in, expired
or unverified row cannot resolve. The same memory credential can regain the same
navigation key if it becomes active again; this is not a durable visitor identity.
When optional preview details are absent, first access is explicitly "Not recorded"
and location/device details are unavailable. Production keeps its existing behavior.
No historical search or visitor association is implemented by this read-only view.


Guest activity navigation disables link prefetch and checks both the roster
snapshot and the selected heartbeat against the live window at render time.
Ambiguous references fail closed. The page labels the verification timestamp;
an open page is a snapshot, not a continuous online-status guarantee.

### Historical guest access continuity: proposal for privacy and engineering review

This proposal is not authorization to retain additional customer history.
Do not implement or activate the historical association until the privacy owner
approves the purpose, lawful basis, exact fields, retention, disclosure and
deletion treatment. Retain the present operational search and consent boundaries.

Proposed evidence requirements for a guest who later makes a qualifying search:

- Reuse an existing memory-only presence credential on the real search request
  through a reviewed same-origin or native transport. Never place that credential
  in a URL, new cookie, analytics event, persistent storage or an Admin response.
- Independently verify its signature, expiry, transport and environment. Require
  a current anonymous presence row with an exact source match, a recorded first
  access and a verified heartbeat within the existing 90-second window.
- Obtain the existing operational guest identity only from the server-admitted
  search flow; never trust a client-supplied historical ID. Recheck ownership
  and the live observation atomically before admitting any association. Exclude
  authenticated, linked, expired, bot and conflicting identities. No IP, device
  similarity, destination, time proximity or user-agent matching.
- If historical retention is approved, attach only explicitly approved access
  fields to the already-qualified operational history, with bounded retention
  and deletion enforcement. Do not persist the presence credential, source
  hash or live navigation reference in that history. Do not backfill old rows.
- Existing consented page/journey evidence remains subject to the existing
  consent and ownership checks, including withdrawal. Do not merge the optional
  Analytics visitor and operational identities merely because a request has both.

A full browser reload, lost memory credential, older native build or expired
session can prevent an exact association. In that case display only the
independently recorded history and mark first access unavailable; do not guess
or create a persistent cross-session identifier to fill gaps.

Required acceptance cases (isolated synthetic database and all four clients):
arrival without a search; declined/granted/withdrawn consent; verified first
search and repeated searches; unrelated simultaneous guests; expired or forged
credentials; sign-in/out; missing memory credential; environment mismatch;
recording and deletion failures; correct chronology, pagination, and exact
identity-scoped navigation. No new optional page, filter or interaction writes
may occur under rejected consent. No provider availability or result accounting
changes are in scope. The approval and database/client integration remain open.

**Current scope decision (2026-11-26):** Historical guest first-access continuity is explicitly deferred. No permanent guest identity on initial access, historical association, backfill, or new long-term guest retention is authorized by this change. The short-lived live-access/location preview remains staging-only, disabled by default, and subject to a separately verified trusted ingress and privacy-owner approval before activation. The read-only live guest navigation can operate without enabling the optional preview.

### Independent live guest country and Directory Activity (2026-11-26)
The temporary country-only staging trial is independent of `GUEST_FIRST_ACCESS_PREVIEW` and is disabled unless `GUEST_LIVE_COUNTRY_ENABLED=true`. Historical first-access continuity remains deferred; leave the first-access preview disabled. The existing verified, returned presence credential is the only guest source. No permanent ID, analytics event, cookie, search association, city, IP address, raw user-agent or historical backfill is created by this feature.

Only the authenticated bot-security edge assertion can supply the current ISO country code. `RENDER=true`, ordinary Cloudflare headers, selected market, device locale, travel destination and existing visitor records are not sufficient. Confirm the edge strips inbound assertions and country headers and sets both from its own trusted observation, including website and native endpoints. The new nullable fields are scoped to the exact accepted heartbeat; subsequent unknown observations clear country, authenticated transitions clear guest metadata, 90-second visibility and bounded 15-minute cleanup remain unchanged. The reader never uses the legacy preview country. Migration or country storage failure must not hide verified presence.

The Admin link is now `/admin/users/live-guest/[reference]/activity`, selects Users Directory, has a Users breadcrumb, and shows only the latest verified access using the shared Activity list. The legacy Online Users route redirects after admin authentication. No history filters, historical search counts or permanent customer ID are invented. Invalid, expired and wrong-environment references fail closed.

Rollout: validate additive migration and all PR checks, confirm privacy-owner approval for temporary country-only observation and authenticated edge coverage, deploy to staging through normal approval, then set only the country flag. Verify consent-declined/no-search website and native sessions return a country where the trusted edge provides one. Leave unavailable on untrusted/missing evidence. Disable the flag to stop reads/writes and clear retained country through existing cleanup. Do not enable production or historical continuity as part of this change.

### Shared Activity workspace follow-up
Live guest references now enter the same `[kind]/[id]/activity` and `activity/all` routes as recorded identities, via a reserved live-guest branch before historical validation. The same presentational workspace renders the identity header, six metrics and recent activity for all identity types. A temporary unlinked session displays unavailable historical metrics and never claims zero historical activity or a permanent ID. Its full view shows the latest verified access, with historical categories unavailable until independently authorized ownership exists. No first-access or historical association, country flags, storage or consent behavior changes are included. Every live view rechecks admin authorization, staging environment and roster freshness.

### Guest country consistency (2026-11-26)
The recorded operational search's existing `query.searchNetwork.countryCode` is projected through the same scoped access-history SQL and validated projection used by Activity and Device & Access. It is an estimate at that recorded search's time, not current presence. Missing and invalid country codes remain unavailable; no backfill, lookup on historical IPs, raw IP projection or cross-record association is performed. Consented page descriptions and device/browser consent boundaries are unchanged.

Live guest country remains independent of historical access. The resolver accepts the authenticated edge country first; when only an authenticated public client IP is available it may use the existing IPinfo Lite integration, strictly by that IP, never the origin server's `/me` result. A bounded 1.2-second lookup, eight concurrent slots and 90-second process-local HMAC-keyed cache of country results prevent unbounded heartbeat overhead. Only country and the accepted heartbeat time are persisted. For Render's public Cloudflare ingress, the separate `GUEST_LIVE_RENDER_INGRESS_VERIFIED=true` opt-in is permitted ONLY after confirming the presence endpoints cannot receive untrusted private-network requests that spoof CF-Connecting-IP (Render public ingress guidance: https://render.com/articles/host-pocketbase-on-render). Do not treat the RENDER environment variable or host alone as evidence. If that prerequisite cannot be established, use the authenticated edge instead. Both paths require the existing staging-only `GUEST_LIVE_COUNTRY_ENABLED=true`, privacy approval, and a working country source. Keep `GUEST_FIRST_ACCESS_PREVIEW` off. No deployment or activation is included.


### Dated guest locations across Users
Users Directory, recorded Activity/All Activity, and Device & Access directory/history use the same eligible, environment-scoped guest access observations. The **last recorded location** is the newest actual country-bearing observation (within the device filters where applicable), shown with its observation time. A newer handoff without country does not erase that summary or acquire a fabricated country. The historical location is not linked to a temporary live presence reference, and it is not used as a live fallback. No new collection, migration, identity association or production activation is included.

The online roster reads the country and accepted heartbeat in one database snapshot. Optional resolver errors cannot interrupt valid presence; negative lookups retry on the next regular heartbeat. Staging logs include only bounded status categories and platform (no IPs, country values, IDs, headers, or credentials): disabled, render_ingress_not_verified, no_trusted_public_ip, ipinfo_unconfigured, lookup_unavailable, heartbeat_country, heartbeat_country_unavailable, roster_country_read_failed, and other resolver outcomes. Validate the deployment's actual trusted ingress and privacy approval before setting either live-country flag. Do not turn on the Render ingress assertion merely because registered locations are available. The deployment is not accepted until four-platform live country evidence and matching activity/access displays are verified; no historical location should be passed off as live.

### Guest location and device follow-up (2026-11-26)

The deployed staging release `c724e06efb7792eda124d4bc80409ca70380dd93`
contained the earlier location changes and both required migrations. Runtime
diagnostics still reported `disabled` for guest heartbeats. This is a deployment
configuration failure: merging the country resolver does not set
`GUEST_LIVE_COUNTRY_ENABLED=true` in the running service. Before accepting a
release, verify an enabled resolver outcome and a country attached to a fresh
accepted heartbeat, as well as the common online roster and activity display.

Next.js can expose an internal bind address such as `localhost:10000` or
`0.0.0.0:10000` in a route's Request URL behind Render's reverse proxy. The
verified Render fallback accepts those known internal addresses only with valid
canonical public configuration and the existing verified-ingress opt-in. It
continues to reject unrelated public origins, arbitrary forwarded host hints,
untrusted country headers, nonpublic client IPs and worker subrequests.

Device & Access History previously projected null device/browser/OS fields for
every operational search or provider handoff. Existing staging search and
handoff writes now save a bounded description of that same request after its
application source and operational session are validated. Only coarse device,
browser family/major version, OS and observed platform are included; there is no
raw user-agent, hardware identifier, new cookie or new identity. Optional page
analytics remains subject to consent. The current-country feature does not
enable the deferred first-access preview.

History reads the observation from the exact record and identity. A legacy
native record's existing IOS/ANDROID source can identify its app and OS; native
apps display `Native app` in the browser position. A legacy WEB record without
device evidence remains unavailable. Desktop/mobile filters use recorded web
platform evidence and do not infer it from the current admin's device. This
change does not backfill old observations or copy descriptions between guests.

## Compact Overview donut summaries

Platform Search Activity, Search Performance and Provider Handoffs use fixed-size 116px donut charts in their existing sections. The total is shown in the center and existing component counts are shown alongside it. The shared Overview reporting window and source reads remain unchanged. Unverified platform activity is counted separately from Bots and shown as its own neutral segment when present; the existing investigation link remains. Provider Handoffs uses only Flights, Hotels and Cars in its ring; consented-journey and without-identity counts are supplementary metrics, not additional slices. Empty totals have a neutral ring, inconsistent breakdowns show an explicit unavailable breakdown rather than a fabricated full ring, and unavailable source data retains its existing unavailable state. All existing drill-downs and unrelated sections remain in place.

### Combined top Overview cards

The top row combines the platform and performance breakdowns into one Search Activity card with a single period-scoped View details header. Its independent source totals and per-platform investigation links remain unchanged, including the Total link and conditional Unverified evidence. Provider Handoffs moves beside it and shows the recorded total and Flights, Hotels and Cars only; the consented and without-identity counts are omitted from this card, not from underlying analytics or records. The desktop row uses a two-to-one width ratio, with responsive stacking and the same 116px rings. The shared date window, range-loading state and independent unavailable states are retained. Visitor Activity, Attention Required, accounts, workloads, System Health and Recent Admin Activity remain in their existing positions and are not redesigned in this phase.

### Smaller top Overview charts

All three top-row donuts now use an 88px chart box (previously 116px), 12px ring strokes, and a compact center total. Keep the existing legend font sizes, exact values, colors, links and independent source totals; reduce only the legend row spacing, chart gaps and top-card padding. The two-to-one desktop layout and responsive wrapping remain unchanged. No change to noncompact sections, collection or reporting logic. Actual rendered height depends on content and viewport; no fixed height or clipping is imposed.

### Unified clickable Search Activity card

The top row is one compact full-width Search Activity card containing By Platform, By Performance and Provider Handoffs (three 88px donuts). A single general details link opens the period-scoped Search records view. Each donut ring, including zero-count rings, has its own keyboard-accessible link; platform legends and conditional Unverified drill-down retain their individual links. The two search rings use the existing scoped search investigation URL. The handoffs ring opens Provider Handoffs directly under Search Activity and passes the exact `from` and `to` instants. A single reporting-range loading boundary covers all three charts. Independent unavailable states and canonical totals are retained. No change to the remaining Overview sections, backend or tracking behavior.

### Retain Visitor Activity

Keep the existing Visitor Activity card in its original Operations Snapshot position, with all four canonical consented journey-event counts, the Journeys destination, and its reporting-range loading boundary intact. The unified compact Search Activity card remains at the top. No changes to journey tracking, storage, metric definitions or other Overview sections.

### Visitor Activity and combined Workload donuts

Visitor Activity and Workload share a desktop row: Visitor Activity occupies one third and Workload two thirds, with responsive stacking. All three use the existing 88px accessible donut component. Visitor Activity retains the four consented action-event counts, the date-range loading boundary, and a full View details link to Journeys alongside its clickable donut. Its center is the sum of the displayed events, not a unique visitor, journey, or conversion count. The combined Workload has one general View details link to Support, with individually clickable Support and Account Deletion donuts. Support shows Open, Waiting on team and Waiting on user only (Active tickets); Account Deletion shows Pending, Ready for review and Completed only (Total shown, excluding cancelled requests). Their totals sum the displayed status counts; their current-state scope remains independent of the reporting date. All remaining sections, canonical reads, collection and backend logic are unchanged.

### Donut interaction appearance

All six linked Overview donuts retain native link navigation and the pointer cursor, without a hover background, rectangular border or shadow. Keyboard focus is indicated by a circular outline only when focus-visible. The By Platform region remains semantically labelled but no longer adds a redundant focusable container around its existing links. Sizes, values, legend links, destinations and the reporting window are unchanged.

### Separation inside combined chart cards

Search Activity and Workload use whitespace alone to separate adjacent chart groups: a 32px horizontal grid gap and a 12px vertical gap when groups stack. There are no internal divider lines, and the existing column breakpoints and responsive wrapping are preserved. The enclosing cards, header links, chart diameter, click behavior, metric typography, data and other Overview sections remain unchanged. No fixed heights are imposed; content can wrap at narrower viewports.

### Vertically stacked Search Activity donuts

The full-width Search Activity card now stacks By Platform, By Performance and Provider Handoffs from the left. Each preserves its existing 88px ring and clickable destination. The three charts opt into a wrapping inline legend below the ring (label = value), while the shared donut component defaults to its existing side legend for Visitor Activity and Workload. At the existing desktop breakpoint the chart content occupies at most half the card width; the remaining right side is intentionally empty for a future graph. Narrower screens use available width. One subtle slate divider precedes Provider Handoffs; no divider separates the two search breakdowns. The general View details link, exact values, colors, independent unavailable states, unverified-source investigation and reporting window remain unchanged. No graphs, placeholders, collection changes or changes to other Overview sections are introduced.

### Compact cumulative trends beside Search Activity donuts

The three stacked Search Activity rows preserve the existing 88px donuts, horizontal legends, date filter and one handoff divider. Each row pairs its donut with a compact, color-matched smooth cumulative line graph on desktop and stacks the graph underneath on smaller screens. Each category has a separate line, soft gradient area, observed-boundary markers and exact category names and cumulative values on hover; a screen-reader table supplies the same values. Endpoint labels and their leader lines are removed because the donut legend already identifies the categories. The plot uses the freed width without changing its height. The accessibility table and its caption are clipped together inside a visually hidden non-table wrapper so the caption cannot escape into adjacent graph rows. The curves interpolate between actual bucket endpoints, not observed intermediate counts. The graph uses the exact selected half-open reporting window and deployment environment, elapsed-hour buckets for short windows (including repeated clock-change hours), viewer-local calendar-day buckets for longer windows, and actual partial end boundaries. Search trends count only SearchHistory rows with countAsSearch=true, partitioned by canonical source and outcome; handoff trends count RedirectLog rows by product independently of consent. Unverified is never classified as Bots. The read is admin-only, aggregate-only, bounded and timed out. It leaves existing source reads, tracking, schema and unrelated pages unchanged. Independent reads must reconcile each final series value and the full total with the adjacent donut; failures or disagreements show Trend unavailable, not fabricated zeroes. No category bar charts or duplicated numeric endpoint labels remain.

### Provider Handoffs details link

Provider Handoffs has its own compact, right-aligned View details link in its subsection header, below the existing divider. It uses the identical handoffReturnHref with the exact reporting from/to boundaries as the clickable handoff donut, rather than the general Search Activity records destination. The link remains available for zero counts and unavailable summaries. Its wrapping header avoids overlapping the graph on narrow screens. The two search rows, trend and donut components, data sources, date filter and other Overview sections are unchanged. Only the new navigation destination is registered in the existing activity coverage review policy; live collection policy is unchanged.

### Search Activity chart presentation refinements

The three existing donut/trend pairs use the same desktop 35/65 grid tracks (after the existing column gap) instead of equal-width columns; narrower viewports still stack each pair. The graph headings are Platform trend, Performance trend and Handoff trend, while accessible names retain the explicit cumulative-count descriptions. The widest formatted numeric tick across the three breakdowns establishes one shared axis gutter so the plot starts and ends align across rows, including when category maxima differ. Reconciled categories with a final zero count are omitted only from the colored plot paths, fills and markers. Their exact counts remain in the donut legend, hover data, accessible summary and screen-reader table; an entirely zero trend retains its neutral grid and time axis. No changes to the reporting window, independent axis scales, positive-series markers, source data, cumulative calculations, donut sizes, divider, details links or other Overview sections.

### Shared Search Activity trend and Overview navigation refinement

By Platform and By Performance retain their independent clickable 88px donuts and share one cumulative graph with a common time axis and numeric scale. Each category has a distinct color, including teal Successful instead of Android green, and all active search lines are solid. Both canonical partitions must reconcile independently and agree at each recorded bucket boundary; the chart describes the search total once, never the sum of the two donuts. When either breakdown is unavailable or inconsistent, show a combined-trend unavailable state while retaining any available donuts and the independently reconciled handoff chart. Provider Handoffs remains below the existing divider with its own graph. Zero-count categories remain in legends, tooltips and accessible tables. All existing Overview section details links use a right-facing blue chevron and a compact bottom-right footer; the account snapshot cards remain fully clickable with a matching footer, and Attention Required retains its separate row destinations with right-facing chevrons. Side legends for Visitor Activity and Workload use intrinsic-width vertically aligned label and value columns without equals signs; the Search Activity inline legend remains unchanged. No changes to data collection, storage, reporting windows, permissions, drill-down destinations or unrelated pages.

### Compact Overview trend presentation

Both Overview trend rows use 32/68 desktop tracks and a 16px column gap (previously 35/65 and 32px), retaining the original left-aligned horizontal legends below all three 88px donuts and the same stacked mobile arrangement. Only the final marker of each nonzero series is visible; the smooth paths, gradient fills, stroke colors, heights, zero-series handling and exact hover regions are unchanged. The horizontal time axis now chooses a regular stride of actual recorded bucket boundaries and adapts its label density to the plot container width, always preserving the first and exact final timestamp. Wide plots can show six labels, including a partial final hour when spacing permits; narrower plots omit crowded interior labels. Both chart axes remain aligned. No data, counting, reporting range, navigation or unrelated-page changes.

### Support-only legend alignment correction

Restore the original pre-#7068 full-width side legend (flex basis 8rem, available-width expansion, right-aligned counts) as the default for Visitor Activity and Account Deletion. Support alone opts into a flexible side legend capped at 180px, placing its common value column between the previous far-right position and the too-tight intrinsic-width position. The cap approximates the requested screenshot position at its displayed scale and can shrink or wrap at narrower widths. Search Activity and Provider Handoffs retain their horizontal legends below the rings; all chart geometry, counts, labels, colors, links, section spacing, and bottom-right details footers remain unchanged.

### Full-width Search Activity and Provider Handoffs footer dividers

Both bottom-right View details footers now have a subtle one-pixel top border in #CBD5E1. Their responsive negative horizontal margins cancel the parent card's 6px/8px padding, while matching horizontal footer padding preserves the link alignment. The old inset divider after the Search Activity link is removed; each divider is above its own link, spanning the card's inner border edges. No changes to chart geometry, counts, links, date handling, other Overview sections or shared components.

### Restore original details link positions

Restore both compact bottom-right View details wrappers to their exact pre-#7083 layout, removing the additional footer borders and padding. The Search Activity link is above the single divider between Search Activity and Provider Handoffs. Keep that divider visible at one pixel in #CBD5E1, with responsive negative horizontal margins matching the card's 6px/8px padding so it reaches both inner card edges. Provider Handoffs retains its original bottom-right link without an extra divider. All other markup, chart geometry, counts, and navigation destinations remain unchanged.

### Full-width Search Activity and Handoff graphs, with footer legends

Remove the three duplicate donuts in the unified Search Activity card only. Display the total search count once when both canonical breakdowns agree, or separate labelled totals when they do not; keep available breakdowns and unavailable states independent. Show the existing two cumulative line graphs at full width, with compact 96px and 48px plot areas respectively. Move the color-coded platform, performance and product counts into the left side of their corresponding footer; keep the blue View details link right-aligned on the same row when space permits, wrapping safely on narrow screens. Preserve clickable graph destinations, platform-filter links, the unverified-search warning and its link, and the full-width divider. Workload and all other Overview sections remain unchanged.

All Overview cumulative graphs now reconcile the entire selected window before determining their visible start. For nonzero data, omit only leading idle buckets, starting at the real boundary immediately preceding the first positive observation. Keep exact timestamps, internal and trailing idle intervals, final partial bucket and all counts; the full reporting-window table remains accessible. A successfully reconciled all-zero series shows No recorded activity rather than a long flat plot; unavailable or mismatched series remain unavailable. This is a shared presentation rule for future Overview graphs, not a change to collection, query windows, date filters, consent or underlying counts.

### Full-width graph height adjustment

Increase only the two full-width plot heights: Search Activity from 96px to 144px and Provider Handoffs from 48px to 96px. The plot width, footer legends, totals, timestamps, initial-idle trimming, accessible table, navigation, divider and all other sections remain unchanged. Non-full-width graph heights are unchanged. Update the zero-activity regression assertion to check the existing accessible category headings and zero-value table rather than removed hover regions; the empty-state behavior is unchanged.

### Distinguishable coincident lines and refined Search Activity layout

The shared cumulative chart retains solid strokes on distinct portions of each positive series. When multiple series have identical counts at both endpoints of one or more contiguous buckets, they share exactly the same interpolated path. The last-painted color remains the solid base, and the other colors occupy disjoint, normalized dash slots on that run only. This works across platform, performance, handoff and future Overview series, including partial and three-or-more-way coincidences. Series that merely end at the same count are not treated as coincident unless they actually share a segment; their exact endpoint uses one multicolor ring. The original implementation omitted individual leading zero-only strokes; the common-start correction below supersedes that behavior. No numerical or temporal offsets, new observations or altered totals are introduced.

Refine the unified Search Activity card without reintroducing donuts: visible By Platform and By Performance labels group the corresponding color-coded metrics in the existing wrapping footer; both section headers use the same typography, with stronger total numerals and modest, consistent graph spacing and card insets. The full-width divider cancels the revised 8px/12px horizontal padding. Preserve the approved 144px/96px full-width plotting heights, exact timestamps, graph destinations, existing details positions, unverified warning, independent available/unavailable states, other sections, data sources, collection, authorization and filters. The layout remains responsive; browser visual verification is required for the final appearance.

### Restore continuous active lines from the common chart start

Trim initial idle time once, across all reconciled categories in a graph. Every category with a positive final count follows the complete common visible time axis, including any category-specific zero-only intervals before its first event. Coincident zero-valued segments between active categories receive the same disjoint color-slot treatment as positive overlaps. Categories with an entirely zero series remain legend/hover/table-only. Preserve the shared final markers, exact timestamps, values, complete accessible data, empty and unavailable states, approved plot heights, legend layout, links and all other Overview behavior. No data collection or query changes.

### Line-specific compact Overview tooltips

Replace the native time-column title that listed every category with one small client-side pointer layer in the shared cumulative graph. Select the closest visible stroke using the same cubic geometry as the plotted line; show only that category, or all truly coincident categories at the selected position. No tooltip is shown over blank plot space or for a category with no plotted activity. Snap the displayed timestamp and integer values to the nearest actual recorded boundary, with the existing reporting time zone and a clear cumulative-through-boundary label. Interpolation is used solely for hit testing, not to create observations. Use a compact white card, matched color dots, bold counts, subtle border and shadow, and flip/clamp the non-interactive portal to the viewport. Clear it on pointer exit/cancel, pointer down, Escape, scroll, resize or window blur. Touch taps and clicks retain existing graph navigation. Keep the full accessible data table and exact chart paths, zero-state behavior, legend metrics, totals, filters, authorization and all other sections. No tracking or query changes. Interactive desktop/mobile visual verification remains necessary.

#### Tooltip review corrections

Use adaptive screen-space cubic subdivision with bounding-box pruning and a 0.01 CSS pixel chord approximation tolerance, including exact x-aligned candidates. This avoids misses on steep partial buckets and preserves crossing equality while displaying only real boundary counts. Constrain tooltip width and height before measurement and positioning. Overflowing tooltips can be scrolled without navigation or closing on their own scroll events; normal tooltips remain pointer-transparent, and outside scroll, Escape, resize, blur and pointer cancellation dismiss them. The tooltip click suppression is explicitly excluded from employee activity tracking.

### Off-white Overview workspace with compact edge gutters

Keep the outer Overview card removed. Apply the approved #FAFAFA background directly to the existing workspace shell only while the Overview controls are visible, including the blank right-hand area and remaining viewport height. Use 8px workspace padding below 640px and 12px from 640px upward; retain full available workspace width without a maximum-width cap, outer margins, border, rounded corners or shadow. Individual cards remain white with their existing internal padding and spacing. The global Admin Search view, database-outage view and other Admin routes retain their previous backgrounds and insets. Preserve both half-width desktop graphs, mobile stacking, axes, legends, reporting controls, lower Overview sections, links and all data behavior.
