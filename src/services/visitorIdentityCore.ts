import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { createVisitorToken, hashVisitorToken, isVisitorToken } from "@/lib/visitor-identity";
import { hasConsentedVisitorIdentity, isEligibleVisitorAccount, lockVisitorAccount, lockVisitorCredential } from "@/services/visitorActivityIdentity";

export type IdentityLinkSource = "SIGN_IN" | "SIGN_UP" | "ACCOUNT_API";
export type VisitorIdentityDatabase = Pick<PrismaClient, "$transaction" | "visitor">;

const identitySelect = {
  id: true,
  currentUserId: true,
  consentStatus: true,
  trackingDisabledAt: true,
  identityLinks: { select: { userId: true } },
  consentRecords: {
    orderBy: { recordedAt: "desc" },
    take: 1,
    select: { policyVersion: true },
  },
} as const;
type Identity = Prisma.VisitorGetPayload<{ select: typeof identitySelect }>;

export class VisitorGrantWithdrawnError extends Error {
  constructor() { super("The visitor credential has been withdrawn."); }
}

function hasConsent(visitor: Identity) {
  return visitor.consentStatus === "GRANTED" && visitor.trackingDisabledAt === null;
}

function contextWhere(userId: string | null): Prisma.VisitorWhereInput {
  return {
    currentUserId: userId,
    identityLinks: userId === null ? { none: {} } : { some: { userId }, none: { userId: { not: userId } } },
  };
}

async function createVisitor(tx: Prisma.TransactionClient, policyVersion?: string) {
  const token = createVisitorToken();
  const visitor = await tx.visitor.create({
    data: {
      tokenHash: hashVisitorToken(token),
      consentStatus: "GRANTED",
      consentRecords: { create: { purpose: "ANALYTICS", status: "GRANTED", policyVersion } },
    },
    select: { id: true },
  });
  return { id: visitor.id, token, created: true };
}

async function claimVisitor(tx: Prisma.TransactionClient, id: string, userId: string, source: IdentityLinkSource) {
  // Earlier writers could store authenticated activity before a durable link.
  // Lock the row before checking their committed evidence of another account.
  await tx.$queryRaw`SELECT "id" FROM "Visitor" WHERE "id" = ${id} FOR UPDATE`;
  const otherAccount = { userId: { not: userId } };
  const compatibleHistory = {
    searchHistory: { none: otherAccount },
    redirectLogs: { none: otherAccount },
    analyticsEvents: { none: otherAccount },
  };
  const claimed = await tx.visitor.updateMany({
    where: {
      id, consentStatus: "GRANTED", trackingDisabledAt: null,
      identityLinks: { none: otherAccount },
      OR: [
        { currentUserId: userId, identityLinks: { some: { userId } } },
        { currentUserId: null, ...compatibleHistory },
        { currentUserId: userId, ...compatibleHistory },
      ],
    },
    data: { currentUserId: userId, lastSeenAt: new Date() },
  });
  if (claimed.count !== 1) return false;
  await tx.visitorIdentityLink.upsert({
    where: { visitorId_userId: { visitorId: id, userId } },
    create: { visitorId: id, userId, source },
    update: {},
  });
  return true;
}

/** Dependency injection keeps lifecycle tests on the same transactional implementation. */
export function createVisitorIdentityService(getDatabase: () => VisitorIdentityDatabase | null) {
  function requiredDatabase() {
    const db = getDatabase();
    if (!db) throw new Error("Visitor identity storage unavailable.");
    return db;
  }

  async function registerAnalyticsVisitor(input: { token?: string | null; userId?: string | null; policyVersion?: string }) {
    const db = requiredDatabase();
    const userId = input.userId ?? null;
    return db.$transaction(async tx => {
      if (userId && !isEligibleVisitorAccount(await lockVisitorAccount(tx, userId))) {
        throw new Error("Visitor account is no longer eligible.");
      }
      if (isVisitorToken(input.token)) {
        const tokenHash = hashVisitorToken(input.token);
        await lockVisitorCredential(tx, tokenHash);
        const visitor = await tx.visitor.findUnique({ where: { tokenHash }, select: identitySelect });
        // A grant sent before withdrawal may acquire the credential lock later.
        if (visitor && !hasConsent(visitor)) throw new VisitorGrantWithdrawnError();
        if (visitor) {
          // Commit the verified account link with the grant so a successful
          // credential can be used immediately by all activity producers.
          const reused = userId
            ? await claimVisitor(tx, visitor.id, userId, "ACCOUNT_API")
            : (await tx.visitor.updateMany({
              where: { id: visitor.id, tokenHash, consentStatus: "GRANTED", trackingDisabledAt: null, ...contextWhere(null) },
              data: { lastSeenAt: new Date() },
            })).count === 1;
          // Repeated synchronisation is not a new grant. Record only an explicit policy change.
          if (reused) {
            if (input.policyVersion && input.policyVersion !== visitor.consentRecords[0]?.policyVersion) {
              await tx.visitorConsent.create({ data: { visitorId: visitor.id, purpose: "ANALYTICS", status: "GRANTED", policyVersion: input.policyVersion } });
            }
            return { id: visitor.id, token: input.token, created: false };
          }
        }
      }
      // Fresh grants and account switches use a server-generated credential.
      const visitor = await createVisitor(tx, input.policyVersion);
      if (userId && !(await claimVisitor(tx, visitor.id, userId, "ACCOUNT_API"))) throw new Error("Visitor identity changed.");
      return visitor;
    });
  }

  async function getAnalyticsVisitorStatus(token: string | null | undefined, userId: string | null = null) {
    if (!isVisitorToken(token)) return { analyticsTracking: "disabled" as const, linked: false };
    const visitor = await requiredDatabase().visitor.findUnique({ where: { tokenHash: hashVisitorToken(token) }, select: identitySelect });
    const enabled = hasConsentedVisitorIdentity(visitor, userId);
    return { analyticsTracking: enabled ? "enabled" as const : "disabled" as const, linked: enabled && userId !== null };
  }

  async function resolveConsentedVisitorId(token: string | null | undefined, userId: string | null = null) {
    if (!isVisitorToken(token)) return null;
    const db = getDatabase();
    if (!db) return null;
    try {
      const where = { tokenHash: hashVisitorToken(token), consentStatus: "GRANTED" as const, trackingDisabledAt: null, ...contextWhere(userId) };
      const visitor = await db.visitor.findFirst({ where, select: { id: true } });
      if (!visitor) return null;
      const updated = await db.visitor.updateMany({ where: { id: visitor.id, ...where }, data: { lastSeenAt: new Date() } });
      return updated.count === 1 ? visitor.id : null;
    } catch {
      // Analytics must not break a search or handoff, or log raw credentials/database payloads.
      return null;
    }
  }

  async function linkVisitorToUser(input: { token: string | null | undefined; userId: string; source: IdentityLinkSource }) {
    if (!isVisitorToken(input.token) || !input.userId) return null;
    return requiredDatabase().$transaction(async tx => {
      if (!isEligibleVisitorAccount(await lockVisitorAccount(tx, input.userId))) return null;
      const tokenHash = hashVisitorToken(input.token!);
      await lockVisitorCredential(tx, tokenHash);
      const visitor = await tx.visitor.findUnique({ where: { tokenHash }, select: identitySelect });
      if (!visitor || !hasConsent(visitor)) return null;
      return await claimVisitor(tx, visitor.id, input.userId, input.source) ? visitor.id : null;
    });
  }

  async function mergeAnalyticsVisitor(input: { token: string | null | undefined; userId: string; source: IdentityLinkSource }) {
    if (!isVisitorToken(input.token) || !input.userId) return null;
    return requiredDatabase().$transaction(async tx => {
      if (!isEligibleVisitorAccount(await lockVisitorAccount(tx, input.userId))) return null;
      const tokenHash = hashVisitorToken(input.token!);
      await lockVisitorCredential(tx, tokenHash);
      const visitor = await tx.visitor.findUnique({ where: { tokenHash }, select: identitySelect });
      if (!visitor || !hasConsent(visitor)) return null;
      if (await claimVisitor(tx, visitor.id, input.userId, input.source)) {
        return { id: visitor.id, token: input.token!, created: false };
      }
      // Carry the still-granted device choice to a fresh identity on an account switch.
      const target = await createVisitor(tx, visitor.consentRecords[0]?.policyVersion ?? undefined);
      if (!(await claimVisitor(tx, target.id, input.userId, input.source))) throw new Error("Visitor identity changed.");
      return target;
    });
  }

  async function withdrawAnalyticsConsent(token: string | null | undefined) {
    if (!isVisitorToken(token)) return true;
    return requiredDatabase().$transaction(async tx => {
      const tokenHash = hashVisitorToken(token);
      await lockVisitorCredential(tx, tokenHash);
      const visitor = await tx.visitor.findUnique({ where: { tokenHash }, select: identitySelect });
      if (!visitor || !hasConsent(visitor)) return true;
      await tx.visitor.update({
        where: { id: visitor.id },
        data: { consentStatus: "WITHDRAWN", trackingDisabledAt: new Date(), currentUserId: null, websitePresenceAt: null, websitePresenceEnvironment: null },
      });
      await tx.visitorIdentityLink.deleteMany({ where: { visitorId: visitor.id } });
      await tx.visitorConsent.create({ data: { visitorId: visitor.id, purpose: "ANALYTICS", status: "WITHDRAWN" } });
      return true;
    });
  }

  return { registerAnalyticsVisitor, getAnalyticsVisitorStatus, resolveConsentedVisitorId, linkVisitorToUser, mergeAnalyticsVisitor, withdrawAnalyticsConsent };
}
