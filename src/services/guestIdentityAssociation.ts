import type { Prisma } from "@/generated/prisma/client";

/** The caller must independently prove both credentials and hold the Visitor
 * lock followed by the retained canonical guest lock. Association is never
 * itself consent. A linked account or another guest's Visitor cannot move. */
export async function associateCanonicalGuestVisitor(tx: Prisma.TransactionClient, id: string, visitorId: string) {
  return (await tx.visitor.updateMany({
    where: { id: visitorId, consentStatus: "GRANTED", trackingDisabledAt: null,
      currentUserId: null, identityLinks: { none: {} },
      OR: [{ guestIdentityId: null }, { guestIdentityId: id }] },
    data: { guestIdentityId: id },
  })).count === 1;
}
