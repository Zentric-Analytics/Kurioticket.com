import "server-only";
import { getOptionalPrisma } from "@/lib/prisma";
import { createGuestIdentityCore } from "./guestIdentityCore";

function requiredDatabase() {
  const db = getOptionalPrisma();
  if (!db) throw new Error("Guest identity storage unavailable");
  return db;
}

/** No request handler or Analytics lifecycle calls this service yet. */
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
