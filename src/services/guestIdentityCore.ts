import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { PublicEnvironment } from "@/lib/stagingSafety";

/**
 * Server-side canonical guest identity lifecycle. Issuance remains deployment-gated.
 * The caller must independently verify anonymous service access and supply
 * an approved purpose-specific retention policy. Neither Analytics permission
 * nor an operational search-session ID can authorize this identity.
 */
export type GuestIdentityScope = {
  environment: PublicEnvironment;
  transport: "web" | "ios" | "android";
};
export type GuestIdentityActor =
  | { kind: "guest"; scope: GuestIdentityScope }
  | { kind: "account" | "unverified" };
export type GuestIdentityPolicy = {
  /** Sliding inactivity window; not a search-session or Analytics lifetime. */
  credentialLifetimeSeconds: number;
  /** Profile retention measured from the last eligible renewal, not creation. */
  profileRetentionSeconds: number;
};
export type GuestIdentityRecord = {
  id: string;
  credentialHash: string;
  environment: PublicEnvironment;
  transport: GuestIdentityScope["transport"];
  createdAt: Date;
  credentialExpiresAt: Date;
  retainUntil: Date;
};
export type GuestIdentityReference = Pick<GuestIdentityRecord, "id" | "credentialExpiresAt">;
export type GuestIdentityStore = {
  findActive(scope: GuestIdentityScope, hash: string, now: Date): Promise<GuestIdentityReference | null>;
  /** Atomically renew both deadlines for a still-active scoped credential. */
  renewActive(scope: GuestIdentityScope, hash: string, now: Date, deadlines: Pick<GuestIdentityRecord, "credentialExpiresAt" | "retainUntil">): Promise<GuestIdentityReference | null>;
  insert(record: GuestIdentityRecord): Promise<void>;
  retire(scope: GuestIdentityScope, hash: string): Promise<void>;
};
const credentialPattern = /^[A-Za-z0-9_-]{43}$/;
export const canonicalGuestIdPattern = /^g_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export function guestCredentialHash(value: string | null | undefined): string | null {
  if (!value || !credentialPattern.test(value)) return null;
  return createHash("sha256").update("canonical-guest-identity:v1:").update(value).digest("hex");
}

function approvedExpiry(policy: GuestIdentityPolicy | null, now: Date) {
  if (!policy || !Number.isFinite(+now)) return null;
  const { credentialLifetimeSeconds, profileRetentionSeconds } = policy;
  if (!Number.isSafeInteger(credentialLifetimeSeconds) || !Number.isSafeInteger(profileRetentionSeconds)
      || credentialLifetimeSeconds <= 0 || profileRetentionSeconds < credentialLifetimeSeconds) return null;
  const credentialExpiresAt = new Date(+now + credentialLifetimeSeconds * 1000);
  const retainUntil = new Date(+now + profileRetentionSeconds * 1000);
  if (!Number.isFinite(+credentialExpiresAt) || !Number.isFinite(+retainUntil)) return null;
  return { credentialExpiresAt, retainUntil };
}

export function createGuestIdentityCore(store: GuestIdentityStore) {
  async function resolve(actor: GuestIdentityActor, credential: string | null, policy: GuestIdentityPolicy | null, now: Date): Promise<GuestIdentityReference | null> {
    if (actor.kind !== "guest" || !approvedExpiry(policy, now)) return null;
    const hash = guestCredentialHash(credential);
    if (!hash) return null;
    const record = await store.findActive(actor.scope, hash, now);
    if (!record || !canonicalGuestIdPattern.test(record.id) || !Number.isFinite(+record.credentialExpiresAt)
        || +record.credentialExpiresAt <= +now) return null;
    return record;
  }

  async function issueOrReuse(actor: GuestIdentityActor, credential: string | null, policy: GuestIdentityPolicy | null, now: Date) {
    const expiry = approvedExpiry(policy, now);
    if (actor.kind !== "guest" || !expiry) return null;
    // A storage failure is not a missing identity. Propagate it rather than
    // inventing another profile. A future service boundary must fail open for
    // the actual search while leaving attribution unknown.
    const hash = guestCredentialHash(credential);
    // Renewal is deliberately separate from read-only recognition. A consent
    // association or an operational history lookup cannot extend retention.
    if (hash) {
      const existing = await store.renewActive(actor.scope, hash, now, expiry);
      if (existing) {
        if (!canonicalGuestIdPattern.test(existing.id) || !Number.isFinite(+existing.credentialExpiresAt)
            || +existing.credentialExpiresAt <= +now) throw new Error("Invalid renewed guest identity");
        return { ...existing, credential: credential!, created: false as const };
      }
    }
    const token = randomBytes(32).toString("base64url");
    const record: GuestIdentityRecord = {
      id: "g_" + randomUUID(), credentialHash: guestCredentialHash(token)!,
      ...actor.scope, createdAt: now, ...expiry,
    };
    await store.insert(record);
    return { id: record.id, credentialExpiresAt: record.credentialExpiresAt, credential: token, created: true as const };
  }

  // This operation is for explicit guest-identity reset, not Analytics
  // withdrawal. Retiring recognition is independent of retained operations.
  async function retire(actor: GuestIdentityActor, credential: string | null) {
    if (actor.kind !== "guest") return;
    const hash = guestCredentialHash(credential);
    if (hash) await store.retire(actor.scope, hash);
  }
  return { resolve, issueOrReuse, retire };
}
