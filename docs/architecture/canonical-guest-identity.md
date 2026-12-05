# Canonical guest identity — foundation and rollout contract

Status: **incomplete draft; do not merge or enable**. This replaces the identity architecture proposal, not the deployed consent behavior. It does not restore PR #7125's optional history workspace or choose its 90-day duration.

## Existing defect

The Admin directory presently unions eligible Analytics Visitors and anonymous operational sessions. The latter rotate after 30 minutes; the former require an Analytics grant and are retired after withdrawal. The existing reconciliation only works for a proved session cohort and an eligible Visitor. Neither is an independent durable guest identity. A consent choice is not an identity change.

## Target

One canonical GuestIdentity is the parent for a recognized anonymous browser or app installation. Operational sessions remain independently signed and retain their 30-minute expiry. SearchHistory and RedirectLog can carry an independently verified guest owner; a Visitor can be associated only while its own existing consent and ownership rules permit it. The new parent is not an account, another displayed guest row, or a permission to collect page views, journeys, or behavioral analytics. No automatic user/account merge. Previously consented or unconsented historical rows must not be assigned by inference or fingerprinting.

## Classification and retention decision

A persistent identifier is not Essential merely because the Admin needs a stable count. Before issuance, document the user-requested service purpose, necessity, lawful basis, disclosure, approved credential lifetime, association retention, reset/deletion, and platform-specific storage rules. If the purpose is not necessary, use an appropriate consent mechanism rather than labeling it Essential. An Analytics choice must not itself issue, rotate, or retire a service credential. See Nigeria NDPC GAID (2025), Article 19, and ICO storage/access technology guidance on strictly necessary services. These references do not determine the legal status of every deployment.

The foundation accepts an explicit trusted policy parameter, with no default durations. Its expiry is absolute and not refreshed by recognition; any approved alternative expiry semantics must be implemented and tested explicitly. Synthetic test intervals are not policy. A cleared client credential ends recognition; it does not prove that an independently retained server record should be deleted immediately. No raw credential is stored in the database, recorded as metadata, or displayed in Admin.

## Implemented in this draft

- Nullable canonical guest-owner relations on SearchHistory, RedirectLog and Visitor; no backfill or existing writer changes.
- Scoped cryptographically generated credential, hashed storage, resolution, issuance/reuse and explicit retirement primitives. Missing approved policy, authenticated/unverified context, invalid/expired credentials, cross-environment/platform credentials and storage failure are distinguished.
- Isolated lifecycle tests. No existing runtime caller, HTTP endpoint, UI, cookie setting, native persistence, Analytics grant, or session lifecycle changes.

## Remaining implementation and release gates

1. Approve classification, exact issuance trigger and bounded retention. Implement scope-verified web HttpOnly and native device-only storage adapters with single-flight first issuance, explicit reset and no fallback fingerprint. Recheck anonymous context after asynchronous authentication; avoid duplicate profiles on ambiguous responses or concurrent tabs. Disable issuance unless approved configuration is present. Keep search functioning on attribution failure.
2. Bind verified canonical ownership in search and handoff writers, including deferred/exact handoff evidence; validate environment, account ownership, expiry, and provenance transactionally. Do not attach account records to an anonymous profile.
3. Link only eligible consented Visitor credentials to the existing canonical guest. Keep optional activity subject to the existing grant, withdrawal, revocation and account-switch checks; preserve the canonical operational owner on changes, never reactivate retired Analytics credentials, and do not retroactively collect unconsented history. Detach or suppress ineligible optional links.
4. Make the canonical guest the single Admin profile, not a new category. Update directory, detail, searches, activity, handoffs, counts, cookie preference display and navigation together. Do not count linked session/Visitor aliases as separate guests. Legacy unlinked records remain honestly identified as such; do not claim distinct-person counts.
5. Implement and schedule bounded environment-scoped credential retirement and association deletion at the approved retention boundaries; apply FK SET NULL without deleting necessary operational logs. Handle policy reductions and revocations. Review migration and retention performance on PostgreSQL.
6. Run regression and staging QA across guest entry, refusal, grant, withdrawal, regrant, session rotations, browser reload/clear, account transitions, concurrent first visit, old app builds, storage/network failure, provider handoff and all Admin readers. Verify updated native builds. Keep the cookie-prompt fix and existing cookie lifespans untouched.

Until these gates are complete, no runtime component is allowed to call the new issuance service and the existing Admin behavior is unchanged.
