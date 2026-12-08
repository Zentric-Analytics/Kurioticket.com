import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { getOptionalPrisma } from "@/lib/prisma";
import { getPublicEnvironment } from "@/lib/stagingSafety";
import { drainReadySavedActivity } from "@/services/savedActivityCorrelationService";
import { savedSearchResultPublicationVertical } from "@/services/savedSearchResultPublication";

const intervalMs = 30_000;

export async function pruneSavedActivityEvidence(tx: Prisma.TransactionClient, now: Date) {
  const environment = getPublicEnvironment();
  await tx.$executeRaw`SET LOCAL statement_timeout = '750ms'`;
  await tx.$executeRaw`
    DELETE FROM "SavedActivityPending" p USING (
      SELECT p."auditId" FROM "SavedActivityPending" p
      JOIN "Visitor" v ON v."id" = p."visitorId"
      JOIN "User" u ON u."id" = p."userId"
      JOIN "AccountSession" s ON s."id" = p."accountSessionId"
      WHERE p."environment" = ${environment} AND (
        p."expiresAt" <= ${now}
        OR v."consentStatus" <> 'GRANTED' OR v."trackingDisabledAt" IS NOT NULL
        OR v."currentUserId" IS DISTINCT FROM p."userId"
        OR u."analyticsConsentChoice" = 'declined' OR u."analyticsConsentRevision" <> p."consentRevision"
        OR u."status" <> 'ACTIVE' OR u."emailVerified" IS NULL
        OR s."userId" <> p."userId" OR s."expiresAt" <= ${now} OR s."revokedAt" IS NOT NULL
        OR s."sessionVersion" <> u."sessionVersion"
      )
      ORDER BY p."expiresAt" LIMIT 200 FOR UPDATE OF p SKIP LOCKED
    ) expired
    WHERE p."auditId" = expired."auditId"
  `;
  await tx.$executeRaw`
    DELETE FROM "SavedMutationCommand" c USING (
      SELECT "userId", "environment", "key" FROM "SavedMutationCommand"
      WHERE "environment" = ${environment} AND "expiresAt" <= ${now}
      ORDER BY "expiresAt" LIMIT 200 FOR UPDATE SKIP LOCKED
    ) expired
    WHERE c."userId" = expired."userId" AND c."environment" = expired."environment" AND c."key" = expired."key"
  `;
  await tx.$executeRaw`
    DELETE FROM "ProviderResultCache" cache USING (
      SELECT "cacheKey" FROM "ProviderResultCache"
      WHERE "vertical" = ${savedSearchResultPublicationVertical} AND "expiresAt" <= ${now}
      ORDER BY "expiresAt" LIMIT 200 FOR UPDATE SKIP LOCKED
    ) expired
    WHERE cache."cacheKey" = expired."cacheKey"
  `;
}

export async function maintainSavedActivity(db: PrismaClient, now = new Date()) {
  await db.$transaction(tx => pruneSavedActivityEvidence(tx, now), { maxWait: 250, timeout: 2_000 }).catch(() => undefined);
  // A completion handler can be interrupted after publishing SEARCH_COMPLETED.
  // Retry only queued candidates which already have that exact completed search.
  await drainReadySavedActivity(db, now).catch(() => undefined);
}

export function startSavedActivityMaintenance() {
  if (process.env.RENDER !== "true" || process.env.NODE_ENV !== "production" ||
    process.env.NEXT_PHASE === "phase-production-build") return;
  const timer = setTimeout(function tick() {
    const db = getOptionalPrisma();
    void (db ? maintainSavedActivity(db) : Promise.resolve()).catch(() => undefined).finally(() => timer.refresh());
  }, intervalMs);
  timer.unref();
}
