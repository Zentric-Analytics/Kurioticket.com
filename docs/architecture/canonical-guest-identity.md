# Canonical guest identity — foundation and rollout contract

Status: **integrated implementation candidate; verification and release approval pending**. Do not enable or merge before review and required checks. This replaces the identity architecture proposal, not the deployed consent behavior. It does not restore PR #7125's optional history workspace or choose its 90-day duration.

## Existing defect

The Admin directory presently unions eligible Analytics Visitors and anonymous operational sessions. The latter rotate after 30 minutes; the former require an Analytics grant and are retired after withdrawal. The existing reconciliation only works for a proved session cohort and an eligible Visitor. Neither is an independent durable guest identity. A consent choice is not an identity change.

## Target

One canonical GuestIdentity is the parent for a recognized anonymous browser or app installation. Operational sessions remain independently signed and retain their 30-minute expiry. SearchHistory and RedirectLog can carry an independently verified guest owner; a Visitor can be associated only while its own existing consent and ownership rules permit it. The new parent is not an account, another displayed guest row, or a permission to collect page views, journeys, or behavioral analytics. No automatic user/account merge. Previously consented or unconsented historical rows must not be assigned by inference or fingerprinting.

## Classification and retention decision

A persistent identifier is not Essential merely because the Admin needs a stable count. Before issuance, document the user-requested service purpose, necessity, lawful basis, disclosure, approved credential lifetime, association retention, reset/deletion, and platform-specific storage rules. If the purpose is not necessary, use an appropriate consent mechanism rather than labeling it Essential. An Analytics choice must not itself issue, rotate, or retire a service credential. See Nigeria NDPC GAID (2025), Article 19, and ICO storage/access technology guidance on strictly necessary services. These references do not determine the legal status of every deployment.

The foundation accepts an explicit trusted policy parameter, with no default durations. The credential uses a sliding inactivity window on eligible foreground web returns/navigation or admitted anonymous native operations. The independently approved profile retention window also rolls from the last eligible renewal. A single guarded write extends both deadlines, without shortening either on concurrent older requests. There is no fixed maximum profile age from creation: a still-valid scoped token can retain the same Guest ID and credential beyond its original deadlines. Once the credential or profile has expired or the token is revoked, renewal is refused; a later issuance creates a new identity. Profile retention must be at least the credential window so an inactive guest can lose recognition before the retained profile is removed. Read-only recognition, optional Analytics consent and background timers do not renew either deadline. These inactivity-based windows must be justified for the approved service purpose, with deletion, reset and policy-change procedures; they are not a permission for unlimited unrelated history retention. The server, not the client clock, decides whether a presented token has expired. A client without a usable token cannot reclaim a former profile. Synthetic test intervals are not policy. A cleared client credential ends recognition; it does not prove that an independently retained server record should be deleted immediately. No raw credential is stored in the database, recorded as metadata, or displayed in Admin.

### Selected inactivity windows (deployment still disabled)

The selected credential inactivity window is **30 days** (2,592,000 seconds), and the guest profile database retention window is **60 days** (5,184,000 seconds). Both are measured from the last eligible renewal, not creation. At 30 days without renewal recognition ends; at 60 days the old profile is eligible for cleanup, subject to the cleanup schedule. A still-valid credential on an eligible return advances both deadlines. Clearing client storage, expiration or reset cannot reclaim the former profile. The retention window applies to the canonical guest profile and its links, not all underlying operational or optional Analytics records.

Explicit staging server configuration for future authorized activation:

```dotenv
KT_CANONICAL_GUEST_CREDENTIAL_SECONDS=2592000
KT_CANONICAL_GUEST_RETENTION_SECONDS=5184000
KT_CANONICAL_GUEST_IDENTITY_APPROVED=false
```

These are the selected durations, not implicit runtime defaults or authorization to collect persistent identifiers. The service purpose, necessity/classification, disclosure, retention justification, reset/deletion rules, cleanup scheduling and verification must still be completed before enabling issuance. No production or staging environment has been modified by this change.

### Automatic retention cleanup (staging preparation)

A dedicated internal POST endpoint `/api/internal/cron/guest-identity-cleanup` runs the existing retention cleanup against the staging database only. A separate opt-in flag, exact configured staging origins and a dedicated bearer secret of at least 32 characters are required. It remains independent of issuance so cleanup can still operate if issuance is later paused. The cutoff is server time, never request data. Each run processes at most 10 batches of 100 eligible profiles and returns aggregate deleted count and a batch-limit flag; overlapping runs recheck the current deadline when deleting. Profile deletion detaches its links with ON DELETE SET NULL and does not delete underlying SearchHistory, RedirectLog or Visitor records, or change their own retention policies.

Proposed scheduling: every hour, UTC (`0 * * * *`), using an approved existing scheduler or a separately approved Render cron. The command for that scheduler is:

```sh
curl -fsS --max-time 120 -X POST \
  "https://staging.kurioticket.com/api/internal/cron/guest-identity-cleanup" \
  -H "Authorization: Bearer $KT_CANONICAL_GUEST_CLEANUP_SECRET"
```

Set the same dedicated secret securely in the staging web service and the scheduler. Enable `KT_CANONICAL_GUEST_CLEANUP_ENABLED=true` only after confirming the isolated staging database, reviewing the deletion scope and authorizing a scheduled cleanup. Monitor non-2xx responses and `batchLimitReached`; if batches repeatedly saturate, review backlog and schedule capacity. The 60-day eligibility boundary is enforced immediately for recognition and Admin reads; physical deletion occurs on subsequent successful cleanup runs. An hourly interval does not guarantee deletion exactly at the deadline. The endpoint is disabled by default; no scheduler has been provisioned, no secrets configured and no real records deleted by this PR. Do not create a paid Render service without separate approval.

## Implemented in this draft

- Nullable canonical guest-owner relations on SearchHistory, RedirectLog and Visitor, with no backfill.
- Scoped hashed credential lifecycle, atomic sliding credential and profile retention, and explicit expiry/retirement primitives. Clients coalesce duplicate requests briefly; the coalescing interval is not a retention policy.
- Separate, staged web and native issuance/reset routes, a web HttpOnly credential adapter and native device-only secure-storage transport. No new public UI or Analytics dependency. Clients are opt-in build flagged, and server issuance has a hard release gate.
- Request activity identity resolves an independently held canonical credential only after anonymous access is established and only for operational searches or handoffs; no optional observer uses it. The operational writers recheck the canonical owner in their transactions before assigning new records.
- Existing credential lifetimes, cookie preference implementation, Analytics gates and operational-session signature/expiry are unchanged.

- Verified optional Visitor association on anonymous consent grant and operational writes. An existing association cannot move to another guest. Withdrawal leaves the parent identity in place; an account claim detaches the Visitor from the anonymous parent. Native consent requests can present an existing credential without issuing one.
- Canonical Admin directory, population counts, main activity, cookie preference observations, access history, page history and journey readers. Direct operational records and independently eligible optional records resolve through the retained parent. Proven exact handoff origin takes precedence over the current credential. Unlinked historical records remain separate; no inferred backfill.
- A bounded environment-scoped retention cleanup function and PostgreSQL regression fixture covering multiple expired operational sessions, refusal, grant, withdrawal, regrant, alias suppression, access history, isolation and credential reset.

## Verification and release gates

1. Approve the user-facing service purpose, necessity/classification, issuance trigger and justification of the selected 30-day credential and 60-day profile inactivity windows; configure them explicitly, with no default lifetime. No change to the existing cookie prompts, optional Analytics lifetime or 30-minute operational sessions.
2. Verify first-search ordering, concurrent web tabs, visible return/navigation, native renewal using the held token, inactivity expiry, rolling retention beyond original creation deadlines, reset behavior, unsupported Web Locks/storage, native startup and updated app builds, and recovery from ambiguous responses. Legacy clients without a canonical credential retain their existing behavior.
3. Verify writer links across search products, progressive/duplicate requests, package continuations, deferred and exact handoff provenance, account transitions and all Admin navigation. The canonical profile is not a distinct-person count or authority to revive withdrawn Analytics. Existing single-Visitor management actions must not be broadened to multiple Visitors without authorization review.
4. Deploy the protected cleanup endpoint with issuance disabled, then configure and verify the approved hourly scheduler and dedicated secret. Confirm staging isolation, aggregate successful execution, capacity and the deletion recheck against renewal. Validate the migration, policy changes and FK SET NULL behavior on PostgreSQL.
5. Run repository checks, the new PostgreSQL regression fixture, browser/native acceptance and review before rollout. The six original isolated core tests passed earlier, but the new integration has not been executed locally: repository checkout is blocked by GitHub DNS in the execution environment.

The hard server release gate remains false. This candidate contains the canonical identity and core Admin/Analytics association code, not a live activation. Production and staging issuance must remain disabled until the above requirements are satisfied.
