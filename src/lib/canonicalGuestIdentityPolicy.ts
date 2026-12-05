import { getPublicEnvironment } from "./stagingSafety";
import type { GuestIdentityPolicy } from "@/services/guestIdentityCore";

/** No implicit retention. Both durations must be explicitly approved and set
 * on the server. The initial implementation is staging-only. */
// Keep the new transport dormant even if an environment variable is set
// prematurely. Release requires the same-guest Admin projection, consent
// association, retention cleanup, and end-to-end acceptance to be completed.
const canonicalGuestIdentityReleaseReady: boolean = false;

export function approvedGuestIdentityPolicy(env: NodeJS.ProcessEnv = process.env): GuestIdentityPolicy | null {
  if (!canonicalGuestIdentityReleaseReady || getPublicEnvironment() !== "staging" || env.KT_CANONICAL_GUEST_IDENTITY_APPROVED !== "true") return null;
  const seconds = (value: string | undefined) => value && /^[1-9][0-9]*$/.test(value) ? Number(value) : NaN;
  // Both durations roll from eligible renewal activity, not profile creation.
  // Selected windows: 30 days (2592000s) and 60 days (5184000s).
  // Retention must be at least the credential window. Neither has a default.
  const credentialLifetimeSeconds = seconds(env.KT_CANONICAL_GUEST_CREDENTIAL_SECONDS);
  const profileRetentionSeconds = seconds(env.KT_CANONICAL_GUEST_RETENTION_SECONDS);
  // The upper credential bound is a browser interoperability limit, not a
  // chosen retention policy. No duration is supplied by default.
  if (!Number.isSafeInteger(credentialLifetimeSeconds) || credentialLifetimeSeconds > 400 * 86400
    || !Number.isSafeInteger(profileRetentionSeconds) || profileRetentionSeconds < credentialLifetimeSeconds
    || !Number.isFinite(Date.now() + profileRetentionSeconds * 1000)
    || !Number.isFinite(+new Date(Date.now() + profileRetentionSeconds * 1000))) return null;
  return { credentialLifetimeSeconds, profileRetentionSeconds };
}
