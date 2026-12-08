import type { Prisma, User } from "@/generated/prisma/client";

export type LockedVisitorAccount = Pick<User, "id" | "email" | "role" | "status" | "emailVerified"> & { analyticsConsentChoice?: string | null };

/** Keep account -> visitor ordering across claims, activity writes and retirement. */
export async function lockVisitorAccount(tx: Prisma.TransactionClient, userId: string): Promise<LockedVisitorAccount | null> {
  // NO KEY UPDATE serialises lifecycle changes while permitting an older
  // in-flight activity transaction to finish its account foreign-key check.
  const accounts = await tx.$queryRaw<LockedVisitorAccount[]>`
    SELECT "id", "email", "role", "status", "emailVerified", "analyticsConsentChoice"
    FROM "User" WHERE "id" = ${userId} FOR NO KEY UPDATE
  `;
  return accounts[0] ?? null;
}

export function isEligibleVisitorAccount(account: LockedVisitorAccount | null) {
  return Boolean(account && account.status === "ACTIVE" && account.emailVerified !== null);
}

/** A recorded account refusal overrides every device credential. Until an existing
 * account makes its first account-wide decision, previously verified individual
 * grants retain their original scope; they never imply an account-wide grant. */
export function accountAllowsVisitorAnalytics(account: LockedVisitorAccount | null) {
  return isEligibleVisitorAccount(account) && account?.analyticsConsentChoice !== "declined";
}

/** Only the one-way hash, never its browser/native credential, enters SQL. */
export async function lockVisitorCredential(tx: Prisma.TransactionClient, tokenHash: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('visitor-identity'), hashtext(${tokenHash}))`;
}

/** Hold these locks until the consented activity has been written in this transaction. */
export async function lockConsentedVisitor(
  tx: Prisma.TransactionClient, visitorId: string, userId: string | null,
  options?: { requireExclusiveLink: boolean },
): Promise<boolean> {
  if (userId && !accountAllowsVisitorAnalytics(await lockVisitorAccount(tx, userId))) return false;

  await tx.$queryRaw`SELECT "id" FROM "Visitor" WHERE "id" = ${visitorId} FOR UPDATE`;
  const visitor = await tx.visitor.findUnique({
    where: { id: visitorId },
    select: { currentUserId: true, consentStatus: true, trackingDisabledAt: true, identityLinks: { select: { userId: true } } },
  });
  return Boolean(visitor
    && visitor.consentStatus === "GRANTED" && visitor.trackingDisabledAt === null
    && (!visitor.currentUserId || visitor.currentUserId === userId)
    && visitor.identityLinks.every(link => link.userId === userId)
    && (!options?.requireExclusiveLink || userId === null
      || (visitor.currentUserId === userId && visitor.identityLinks.length > 0)));
}

/** Read only after the account and Visitor locks. A later login, link or grant
 * cannot authorize an optional observation for an older account mutation. */
export async function readRegisteredActivityWitness(
  tx: Prisma.TransactionClient, actor: { userId: string; visitorId: string; accountSessionId: string },
  occurredAt: Date, clock: () => Date,
) {
  const sessions = await tx.$queryRaw<Array<{ client: "WEB" | "MOBILE"; expiresAt: Date; consentRevision: number }>>`
    SELECT session."client"::text AS client, session."expiresAt", account."analyticsConsentRevision" AS "consentRevision"
    FROM "AccountSession" AS session JOIN "User" AS account ON account."id" = session."userId"
    WHERE session."id" = ${actor.accountSessionId} AND session."userId" = ${actor.userId}
      AND session."revokedAt" IS NULL AND session."expiresAt" > clock_timestamp()
      AND session."createdAt" <= ${occurredAt} AND session."sessionVersion" = account."sessionVersion"
      AND (session."assuranceLevel" != 'PRIMARY' OR NOT EXISTS (
        SELECT 1 FROM "UserSecuritySettings" AS security
        WHERE security."userId" = session."userId" AND security."twoFactorEnabled"
      ))
    FOR SHARE OF session
  `;
  const session = sessions[0];
  if (!session || session.expiresAt <= clock()) return null;
  const link = await tx.visitorIdentityLink.findUnique({ where: { visitorId_userId: { visitorId: actor.visitorId, userId: actor.userId } }, select: { linkedAt: true } });
  if (!link || link.linkedAt > occurredAt) return null;
  const grant = await tx.visitorConsent.findFirst({ where: { visitorId: actor.visitorId, purpose: "ANALYTICS" },
    orderBy: [{ recordedAt: "desc" }, { id: "desc" }], select: { id: true, status: true, recordedAt: true } });
  if (!grant || grant.status !== "GRANTED" || grant.recordedAt > occurredAt) return null;
  return { ...session, consentGrantId: grant.id };
}
