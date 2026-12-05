# Guest service profile and search-session separation

A necessary operational search session remains a signed, transport- and deployment-bound 30-minute credential for search and provider handoff continuity. Its ID is not a guest identity. Searches retain distinct records and package helper rows do not inflate counted searches.

A guest may explicitly request a private search and provider-handoff history, independently of Analytics. This creates a separate server-generated profile with a hashed credential, fixed 90-day expiry, and environment/platform binding. A web cookie is HttpOnly; native uses device-only SecureStore. There is no automatic issuance on entry, fingerprinting, IP matching, cross-device linkage or historical backfill. The user can refresh and reset the workspace. Only subsequent verified guest searches and handoffs are associated. Expiry or reset removes the association, not independently retained necessary records. Clearing browser/app credentials prevents future recognition; the inaccessible server workspace expires under its retention policy.

Optional Analytics consent still requires its existing credential and independent grant. A current eligible visitor can be linked to the requested workspace without creating an optional event; withdrawal removes that optional mapping, not the guest's requested workspace. Regrant does not revive retired analytics visitors. A registered user's operations never belong to a guest workspace.

Admin Guests counts retained guest identities once, not unique humans. Unlinked operational sessions remain separately inspectable. Verified session history is shown within each guest profile; searches and handoffs retain their original session and product. Unlinked historical records cannot be retroactively assigned. An eligible linked visitor remains a separate consented activity view reachable from the profile.

## Rollout
- Apply the additive Prisma migration and regenerate the client before running any enabled code.
- Feature flag KT_GUEST_SERVICE_PROFILE_ENABLED defaults off. Enable on staging only after CI and privacy/retention review, then exercise web, Android, iOS (updated native builds), consent rejection, grant, withdrawal, reset, login/logout, expiry, environment mismatch and counts.
- Schedule the existing deployment's maintenance infrastructure to run npm run guests:prune-expired daily with its DATABASE_URL, environment configuration and KT_GUEST_PROFILE_CLEANUP_ENV set to that same environment (staging or production). No cleanup runs against a different environment. Expired profiles are rejected immediately; bounded opportunistic cleanup also runs on workspace creation. Do not enable production until scheduled retention cleanup is verified.
- The explicit workspace request is separate from Analytics consent. It is not permission to silently assign every anonymous browser a long-lived identifier for administrative counting.
