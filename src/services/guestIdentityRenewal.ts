import type { Prisma } from "@/generated/prisma/client";
import type { GuestIdentityReference, GuestIdentityScope } from "./guestIdentityCore";

/** One guarded write: an expired/reset credential cannot be revived, even if
 * cleanup, reset or another renewal races this request. The existing absolute
 * retention boundary is never changed. Older concurrent requests cannot
 * shorten a valid credential. The token and canonical Guest ID stay the same. */
export async function renewActiveGuestCredential(
  db: Pick<Prisma.TransactionClient, "$queryRaw">,
  scope: GuestIdentityScope, credentialHash: string, now: Date, requestedExpiry: Date,
): Promise<GuestIdentityReference | null> {
  const rows = await db.$queryRaw<GuestIdentityReference[]>`
    UPDATE "GuestIdentity"
      SET "credentialExpiresAt" = LEAST("retainUntil", GREATEST("credentialExpiresAt", ${requestedExpiry})),
          "lastSeenAt" = GREATEST("lastSeenAt", ${now})
      WHERE "environment" = ${scope.environment} AND "transport" = ${scope.transport}
        AND "credentialHash" = ${credentialHash}
        AND "credentialExpiresAt" > ${now} AND "retainUntil" > ${now}
      RETURNING "id", "credentialExpiresAt"
  `;
  return rows[0] ?? null;
}
