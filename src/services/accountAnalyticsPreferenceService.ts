import "server-only";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { getOptionalPrisma } from "@/lib/prisma";
import type { AccountAnalyticsChoice, AccountAnalyticsPreference } from "@/lib/accountAnalyticsPreference";
import { isEligibleVisitorAccount, lockVisitorAccount, lockVisitorCredential } from "@/services/visitorActivityIdentity";

const selection = { id: true, analyticsConsentChoice: true, analyticsConsentRevision: true,
  analyticsConsentUpdatedAt: true, analyticsConsentEverGranted: true } as const;
type Row = Prisma.UserGetPayload<{ select: typeof selection }>;
type Database = Pick<PrismaClient, "user" | "$transaction">;
function snapshot(row: Row): AccountAnalyticsPreference {
  const choice = row.analyticsConsentChoice;
  if (choice !== null && choice !== "granted" && choice !== "declined") throw new Error("Invalid account consent state");
  return { accountId: row.id, choice, revision: row.analyticsConsentRevision,
    updatedAt: row.analyticsConsentUpdatedAt?.toISOString() ?? null, everGranted: row.analyticsConsentEverGranted };
}

export function createAccountAnalyticsPreferenceService(getDatabase: () => Database | null) {
  const database = () => {
    const db = getDatabase();
    if (!db) throw new Error("Account consent storage unavailable");
    return db;
  };
  async function readAccountAnalyticsPreference(userId: string) {
    const row = await database().user.findUnique({ where: { id: userId }, select: selection });
    return row ? snapshot(row) : null;
  }

  /** The same account lock is used by Visitor claims and optional activity
   * writers. A withdrawal and revocation of current credentials commit together.
   * Never repurpose historical account or guest activity to infer consent. */
  async function setAccountAnalyticsPreference(userId: string, expectedRevision: number, choice: AccountAnalyticsChoice) {
    return database().$transaction(async tx => {
      if (!isEligibleVisitorAccount(await lockVisitorAccount(tx, userId))) return { status: "not_found" as const };
      const row = await tx.user.findUnique({ where: { id: userId }, select: selection });
      if (!row) return { status: "not_found" as const };
      const current = snapshot(row);
      if (current.revision !== expectedRevision) return { status: "conflict" as const, preference: current };
      if (current.choice === choice) return { status: "ok" as const, preference: current };
      const now = new Date();
      if (choice === "declined") {
        const visitors = await tx.visitor.findMany({
          where: { OR: [{ currentUserId: userId }, { identityLinks: { some: { userId } } }],
            consentStatus: "GRANTED", trackingDisabledAt: null },
          select: { id: true, tokenHash: true }, orderBy: { id: "asc" },
        });
        for (const candidate of visitors) {
          await lockVisitorCredential(tx, candidate.tokenHash);
          await tx.$queryRaw`SELECT "id" FROM "Visitor" WHERE "id" = ${candidate.id} FOR UPDATE`;
          const visitor = await tx.visitor.findUnique({ where: { id: candidate.id }, select: {
            currentUserId: true, consentStatus: true, trackingDisabledAt: true, identityLinks: { select: { userId: true } },
          } });
          if (!visitor || visitor.consentStatus !== "GRANTED" || visitor.trackingDisabledAt ||
              (visitor.currentUserId && visitor.currentUserId !== userId) ||
              visitor.identityLinks.some(link => link.userId !== userId) ||
              (visitor.currentUserId !== userId && !visitor.identityLinks.some(link => link.userId === userId))) continue;
          await tx.visitor.update({ where: { id: candidate.id }, data: {
            consentStatus: "WITHDRAWN", trackingDisabledAt: now, currentUserId: null,
            websitePresenceAt: null, websitePresenceEnvironment: null,
          } });
          await tx.visitorIdentityLink.deleteMany({ where: { visitorId: candidate.id } });
          await tx.visitorConsent.create({ data: { visitorId: candidate.id, purpose: "ANALYTICS", status: "WITHDRAWN", recordedAt: now } });
        }
      }
      const updated = await tx.user.update({ where: { id: userId }, data: {
        analyticsConsentChoice: choice, analyticsConsentRevision: { increment: 1 },
        analyticsConsentUpdatedAt: now, analyticsConsentEverGranted: current.everGranted || choice === "granted",
      }, select: selection });
      return { status: "ok" as const, preference: snapshot(updated) };
    });
  }
  return { readAccountAnalyticsPreference, setAccountAnalyticsPreference };
}
export const { readAccountAnalyticsPreference, setAccountAnalyticsPreference } =
  createAccountAnalyticsPreferenceService(getOptionalPrisma);
