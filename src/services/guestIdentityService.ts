import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { approvedGuestIdentityPolicy } from "@/lib/canonicalGuestIdentityPolicy";
import { canonicalGuestActor, readCanonicalGuestCredential } from "@/lib/canonicalGuestCredential";
import { getPublicEnvironment } from "@/lib/stagingSafety";
import { canonicalGuestIdPattern } from "./guestIdentityCore";
import { lockConsentedVisitor } from "./visitorActivityIdentity";
import { getOptionalPrisma } from "@/lib/prisma";
import { createGuestIdentityCore } from "./guestIdentityCore";

function requiredDatabase() {
  const db = getOptionalPrisma();
  if (!db) throw new Error("Guest identity storage unavailable");
  return db;
}

/** Separate from account authentication, operational-session proof and Analytics consent. */
export const canonicalGuestIdentity = createGuestIdentityCore({
  findActive: (scope, credentialHash, now) => requiredDatabase().guestIdentity.findFirst({
    where: { ...scope, credentialHash, credentialExpiresAt: { gt: now }, retainUntil: { gt: now } },
    select: { id: true, credentialExpiresAt: true },
  }),
  async insert(record) { await requiredDatabase().guestIdentity.create({ data: record }); },
  async retire(scope, credentialHash) {
    await requiredDatabase().guestIdentity.updateMany({
      where: { ...scope, credentialHash },
      data: { credentialHash: null },
    });
  },
});


/** Request callers must already have established anonymous access. Never
 * create an identity in the operational writer or use an ID from client JSON. */
export async function resolveCanonicalGuestOperation(request: Request, anonymous: boolean): Promise<string | undefined> {
  const policy = approvedGuestIdentityPolicy();
  if (!policy) return undefined;
  const actor = canonicalGuestActor(request, anonymous);
  if (actor.kind !== "guest") return undefined;
  const credential = readCanonicalGuestCredential(request, actor.scope);
  if (!credential) return undefined;
  try {
    return (await canonicalGuestIdentity.resolve(actor, credential, policy, new Date()))?.id;
  } catch { return undefined; }
}

/** Revalidate the independently verified owner in the operational transaction.
 * Lock the profile against retirement/cleanup. Never modify Visitor consent
 * or treat the canonical owner as authentication or handoff authorization. */
export async function lockCanonicalGuestOwner(
  tx: Prisma.TransactionClient, id: string | undefined, userId: string | null, now: Date,
): Promise<string | undefined> {
  if (!id || userId || !approvedGuestIdentityPolicy() || !canonicalGuestIdPattern.test(id)) return undefined;
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    UPDATE "GuestIdentity" SET "lastSeenAt" = GREATEST("lastSeenAt", ${now}) WHERE "id" = ${id}
      AND "environment" = ${getPublicEnvironment()}
      AND "credentialHash" IS NOT NULL AND "credentialExpiresAt" > ${now}
      AND "retainUntil" > ${now} RETURNING "id"
  `;
  return rows.length === 1 ? rows[0].id : undefined;
}


/** Both identities have been independently proved. The caller already holds
 * the consented Visitor lock and the canonical owner lock, in that order.
 * Never reassign an already associated Visitor to a different guest. */
export async function associateCanonicalGuestVisitor(tx: Prisma.TransactionClient, id: string, visitorId: string) {
  await tx.visitor.updateMany({
    where: { id: visitorId, consentStatus: "GRANTED", trackingDisabledAt: null,
      currentUserId: null, identityLinks: { none: {} },
      OR: [{ guestIdentityId: null }, { guestIdentityId: id }] },
    data: { guestIdentityId: id },
  });
}

/** Called on an explicitly successful anonymous Analytics grant. No new guest
 * credential is minted by the consent operation. A failed optional association
 * cannot undo a successful consent response or show the consent banner again. */
export async function associateGrantedGuestVisitor(request: Request, visitorId: string) {
  const id = await resolveCanonicalGuestOperation(request, true);
  if (!id) return;
  try {
    await requiredDatabase().$transaction(async tx => {
      if (!await lockConsentedVisitor(tx, visitorId, null)) return;
      const owner = await lockCanonicalGuestOwner(tx, id, null, new Date());
      if (owner) await associateCanonicalGuestVisitor(tx, owner, visitorId);
    });
  } catch { /* The next verified operation may associate the same Visitor. */ }
}

/** Bounded, environment-local cleanup. Expired recognition stops even before
 * physical deletion; retained necessary operation logs survive FK SET NULL. */
export async function pruneCanonicalGuestIdentities(now = new Date()) {
  if (!Number.isFinite(+now)) throw new Error("Invalid cleanup time");
  const db = requiredDatabase();
  const environment = getPublicEnvironment();
  const expired = await db.guestIdentity.findMany({
    where: { environment, retainUntil: { lte: now } },
    orderBy: [{ retainUntil: "asc" }, { id: "asc" }], take: 100, select: { id: true },
  });
  return expired.length ? (await db.guestIdentity.deleteMany({
    where: { environment, id: { in: expired.map(row => row.id) }, retainUntil: { lte: now } },
  })).count : 0;
}
