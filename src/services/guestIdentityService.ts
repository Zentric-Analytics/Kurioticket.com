import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { approvedGuestIdentityPolicy } from "@/lib/canonicalGuestIdentityPolicy";
import { canonicalGuestActor, readCanonicalGuestCredential } from "@/lib/canonicalGuestCredential";
import { getPublicEnvironment } from "@/lib/stagingSafety";
import { canonicalGuestIdPattern } from "./guestIdentityCore";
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
    SELECT "id" FROM "GuestIdentity" WHERE "id" = ${id}
      AND "environment" = ${getPublicEnvironment()}
      AND "credentialHash" IS NOT NULL AND "credentialExpiresAt" > ${now}
      AND "retainUntil" > ${now} FOR UPDATE
  `;
  return rows.length === 1 ? rows[0].id : undefined;
}
