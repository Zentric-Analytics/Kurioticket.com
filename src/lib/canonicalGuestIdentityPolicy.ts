import { getPublicEnvironment } from "./stagingSafety";
import type { GuestIdentityPolicy } from "@/services/guestIdentityCore";

/** No implicit retention. Both durations must be explicitly approved and set
 * on the server. The initial implementation is staging-only. */
export function approvedGuestIdentityPolicy(env: NodeJS.ProcessEnv = process.env): GuestIdentityPolicy | null {
  if (getPublicEnvironment() !== "staging" || env.KT_CANONICAL_GUEST_IDENTITY_APPROVED !== "true") return null;
  const seconds = (value: string | undefined) => value && /^[1-9][0-9]*$/.test(value) ? Number(value) : NaN;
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
