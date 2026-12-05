import { randomUUID } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { getOptionalPrisma } from "@/lib/prisma";
import { getPublicEnvironment } from "@/lib/stagingSafety";
import { guestServiceProfileEnabled, guestServiceProfileIdPattern, guestServiceProfileTtlSeconds,
  hashGuestServiceToken, newGuestServiceToken, readGuestServiceCredential } from "@/lib/guestServiceProfileCredential";

const safeProfile = { id: true, createdAt: true, expiresAt: true } as const;

export async function resolveGuestServiceProfileId(request: Request): Promise<string | undefined> {
  if (!guestServiceProfileEnabled()) return undefined;
  const credential = readGuestServiceCredential(request);
  if (!credential) return undefined;
  try {
    const db = getOptionalPrisma();
    const profile = await db?.guestServiceProfile.findFirst({
      where: { tokenHash: hashGuestServiceToken(credential.token), environment: getPublicEnvironment(),
        transport: credential.transport, expiresAt: { gt: new Date() } },
      select: { id: true },
    });
    return profile?.id;
  } catch {
    // The requested travel search must work even if the workspace is unavailable.
    return undefined;
  }
}

/** Only the independently verified profile can receive new necessary records.
 * Serialize writers against reset/expiry and never assign an account's operation
 * to a guest profile. The visitor lock is held by the calling writer. */
export async function recordGuestServiceProfile(
  tx: Prisma.TransactionClient, id: string | undefined, userId: string | null,
  visitorId: string | null, now: Date,
) {
  if (!id || userId || !guestServiceProfileEnabled() || !guestServiceProfileIdPattern.test(id)) return undefined;
  const updated = await tx.guestServiceProfile.updateMany({
    where: { id, environment: getPublicEnvironment(), expiresAt: { gt: now } },
    data: { lastSeenAt: now },
  });
  if (updated.count !== 1) return undefined;
  if (visitorId) {
    // A profile can display its currently verified optional Visitor. Do not
    // merge two different Visitors or attach an account-linked Visitor.
    const current = await tx.visitor.findUnique({
      where: { guestServiceProfileId: id },
      select: { id: true, consentStatus: true, trackingDisabledAt: true, currentUserId: true, identityLinks: { select: { userId: true }, take: 1 } },
    });
    if (!current || current.id === visitorId) {
      await tx.visitor.updateMany({
        where: { id: visitorId, consentStatus: "GRANTED", trackingDisabledAt: null,
          currentUserId: null, identityLinks: { none: {} }, OR: [{ guestServiceProfileId: null }, { guestServiceProfileId: id }] },
        data: { guestServiceProfileId: id },
      });
    }
  }
  return id;
}

type Transport = "web" | "ios" | "android";

/** Purge a bounded batch for this deployment. Expired credentials are already
 * rejected by every reader/writer, even before physical cleanup. */
export async function pruneExpiredGuestServiceProfiles(now = new Date()) {
  const db = getOptionalPrisma();
  if (!db) throw new Error("Guest service unavailable");
  const where = { environment: getPublicEnvironment(), expiresAt: { lte: now } };
  const expired = await db.guestServiceProfile.findMany({ where, orderBy: { expiresAt: "asc" }, take: 100, select: { id: true } });
  if (!expired.length) return 0;
  return (await db.guestServiceProfile.deleteMany({ where: { ...where, id: { in: expired.map(p => p.id) } } })).count;
}

export async function createGuestServiceProfile(request: Request, transport: Transport) {
  const db = getOptionalPrisma();
  if (!db) throw new Error("Guest service unavailable");
  const credential = readGuestServiceCredential(request);
  const now = new Date();
  await pruneExpiredGuestServiceProfiles(now);
  const current = credential && await db.guestServiceProfile.findFirst({
    where: { tokenHash: hashGuestServiceToken(credential.token), environment: getPublicEnvironment(), transport, expiresAt: { gt: now } },
    select: safeProfile,
  });
  if (current && credential) return { profile: current, token: credential.token };
  const token = newGuestServiceToken();
  const profile = await db.guestServiceProfile.create({ data: {
    id: "gp_" + randomUUID(), tokenHash: hashGuestServiceToken(token), environment: getPublicEnvironment(), transport,
    createdAt: now, lastSeenAt: now, expiresAt: new Date(+now + guestServiceProfileTtlSeconds * 1000),
  }, select: safeProfile });
  return { profile, token };
}

export async function readGuestServiceProfile(request: Request) {
  const credential = readGuestServiceCredential(request);
  if (!credential) return null;
  const db = getOptionalPrisma();
  if (!db) throw new Error("Guest service unavailable");
  return db.guestServiceProfile.findFirst({
    where: { tokenHash: hashGuestServiceToken(credential.token), transport: credential.transport,
      environment: getPublicEnvironment(), expiresAt: { gt: new Date() } },
    select: { ...safeProfile,
      searches: { where: { userId: null, countAsSearch: true, query: { path: ["environment"], equals: getPublicEnvironment() } }, orderBy: { createdAt: "desc" }, take: 20,
        select: { id: true, type: true, origin: true, destination: true, status: true, createdAt: true } },
      handoffs: { where: { userId: null, metadata: { path: ["environment"], equals: getPublicEnvironment() } }, orderBy: { createdAt: "desc" }, take: 20,
        select: { id: true, type: true, provider: true, route: true, createdAt: true } },
    },
  });
}

export async function deleteGuestServiceProfile(request: Request) {
  const credential = readGuestServiceCredential(request);
  if (!credential) return;
  const db = getOptionalPrisma();
  if (!db) throw new Error("Guest service unavailable");
  // FK SET NULL severs the workspace association, while necessary operation logs
  // keep their existing independent retention policy.
  await db.guestServiceProfile.deleteMany({ where: {
    tokenHash: hashGuestServiceToken(credential.token), transport: credential.transport,
    environment: getPublicEnvironment(),
  } });
}
