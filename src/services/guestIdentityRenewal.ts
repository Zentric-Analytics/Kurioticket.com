import type { Prisma } from "@/generated/prisma/client";
import type { GuestIdentityRecord, GuestIdentityReference, GuestIdentityScope } from "./guestIdentityCore";

/** One guarded write: an expired/reset credential cannot be revived, even if
 * cleanup, reset or another renewal races this request. Both deadlines advance
 * together from eligible activity. Older concurrent requests cannot shorten
 * either deadline. The token and canonical Guest ID stay the same. */
export async function renewActiveGuestCredential(
  db: Pick<Prisma.TransactionClient, "$queryRaw">,
  scope: GuestIdentityScope, credentialHash: string, now: Date,
  deadlines: Pick<GuestIdentityRecord, "credentialExpiresAt" | "retainUntil">,
): Promise<GuestIdentityReference | null> {
  if (!Number.isFinite(+now) || !Number.isFinite(+deadlines.credentialExpiresAt)
    || !Number.isFinite(+deadlines.retainUntil) || +deadlines.credentialExpiresAt <= +now
    || +deadlines.retainUntil < +deadlines.credentialExpiresAt) throw new Error("Invalid guest renewal deadlines");
  const rows = await db.$queryRaw<GuestIdentityReference[]>`
    UPDATE "GuestIdentity"
      SET "credentialExpiresAt" = GREATEST("credentialExpiresAt", ${deadlines.credentialExpiresAt}),
          "retainUntil" = GREATEST("retainUntil", ${deadlines.retainUntil}),
          "lastSeenAt" = GREATEST("lastSeenAt", ${now})
      WHERE "environment" = ${scope.environment} AND "transport" = ${scope.transport}
        AND "credentialHash" = ${credentialHash}
        AND "credentialExpiresAt" > ${now} AND "retainUntil" > ${now}
      RETURNING "id", "credentialExpiresAt"
  `;
  return rows[0] ?? null;
}
