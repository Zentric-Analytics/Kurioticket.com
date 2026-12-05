import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { withOptionalDb } from "@/lib/prisma";
import { eligibleGuestVisitorWhere } from "@/lib/adminIdentityJourney";
import { recordedAccountAnalyticsPreference, recordedOperationalAnalyticsPreference, unknownAnalyticsPreference, type AdminAnalyticsPreference } from "@/lib/adminCookiePreferences";
import { readAccountAnalyticsPreference } from "@/services/accountAnalyticsPreferenceService";
import type { PublicEnvironment } from "@/lib/stagingSafety";
import { guestOperationalIdPattern, guestSessionOwnersSql, operationalGuestRowSql, type GuestSessionOwner } from "@/lib/adminGuestSessionOwnership";

/** Read only after the Admin route has established the profile's authorization.
 * Do not link sessions to visitors, persist a new ID, infer refusal, or expose a credential.
 * Account profiles read the account-wide preference, never guess from a device. */
export async function loadAdminGuestCookiePreferences(
  id: string, source: "visitor" | "operational" | "account", environment: PublicEnvironment,
): Promise<AdminAnalyticsPreference> {
  if (source === "account") {
    try { return recordedAccountAnalyticsPreference(await readAccountAnalyticsPreference(id)); }
    catch { return unknownAnalyticsPreference; }
  }
  return withOptionalDb<AdminAnalyticsPreference>(async db => {
    if (source === "visitor") {
      const visitor = await db.visitor.findFirst({ where: eligibleGuestVisitorWhere(id), select: { id: true } });
      return visitor ? { status: "accepted", scope: "visitor" } : unknownAnalyticsPreference;
    }
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)) return unknownAnalyticsPreference;
    // Show the latest actual recorded decision, not an inferred current choice.
    // An unobserved later operation is not an explicit consent change.
    const [latest] = await db.$queryRaw<Array<{ at: Date; refused: boolean; undecided: boolean; retired: boolean; accepted: boolean }>>(Prisma.sql`
      WITH observations AS (
        SELECT s."createdAt" AS "at", (s."query"->'analyticsRefusalObserved' = 'true'::jsonb) IS TRUE AS refused, (s."query"->'analyticsUndecidedObserved' = 'true'::jsonb) IS TRUE AS undecided, s."visitorId" IS NOT NULL AS retired, FALSE AS accepted
        FROM "SearchHistory" s
        WHERE ${operationalGuestRowSql(Prisma.sql`s."query"`, Prisma.sql`s."createdAt"`, Prisma.sql`s."userId"`, Prisma.sql`s."visitorId"`)}
          AND s."query"->>'operationalSessionId' = ${id} AND s."query"->>'environment' = ${environment}
          AND COALESCE(s."query"->>'applicationSource', 'UNKNOWN') <> 'BOT'
        UNION ALL
        SELECT r."createdAt" AS "at", (r."metadata"->'analyticsRefusalObserved' = 'true'::jsonb) IS TRUE AS refused, (r."metadata"->'analyticsUndecidedObserved' = 'true'::jsonb) IS TRUE AS undecided, r."visitorId" IS NOT NULL AS retired, FALSE AS accepted
        FROM "RedirectLog" r
        WHERE ${operationalGuestRowSql(Prisma.sql`r."metadata"`, Prisma.sql`r."createdAt"`, Prisma.sql`r."userId"`, Prisma.sql`r."visitorId"`)}
          AND r."metadata"->>'operationalSessionId' = ${id} AND r."metadata"->>'environment' = ${environment}
          AND COALESCE(r."metadata"->>'applicationSource', 'UNKNOWN') <> 'BOT'
        UNION ALL
        SELECT o."observedAt" AS "at", o."choice" = 'declined' AS refused,
          FALSE AS undecided, o."choice" = 'withdrawn' AS retired, o."choice" = 'accepted' AS accepted
        FROM "GuestAnalyticsObservation" o
        WHERE o."sessionId" = ${id} AND o."environment" = ${environment}
          AND (EXISTS (
            SELECT 1 FROM "SearchHistory" s WHERE s."id" = o."searchHistoryId"
              AND s."query"->>'operationalSessionId' = o."sessionId" AND s."query"->>'environment' = o."environment"
              AND ${operationalGuestRowSql(Prisma.sql`s."query"`, Prisma.sql`s."createdAt"`, Prisma.sql`s."userId"`, Prisma.sql`s."visitorId"`)}
          ) OR EXISTS (
            SELECT 1 FROM "RedirectLog" r WHERE r."id" = o."redirectLogId"
              AND r."metadata"->>'operationalSessionId' = o."sessionId" AND r."metadata"->>'environment' = o."environment"
              AND ${operationalGuestRowSql(Prisma.sql`r."metadata"`, Prisma.sql`r."createdAt"`, Prisma.sql`r."userId"`, Prisma.sql`r."visitorId"`)}
          ))
      )
      SELECT "at", bool_and(refused) AS refused, bool_and(undecided) AS undecided, bool_and(retired) AS retired, bool_and(accepted) AS accepted
      FROM observations WHERE refused OR undecided OR retired OR accepted
      GROUP BY "at" ORDER BY "at" DESC LIMIT 1
    `);
    return recordedOperationalAnalyticsPreference(latest);
  }, unknownAnalyticsPreference);
}

/** Canonical navigation only for an already recorded and unambiguous session.
 * No owner guess, cookie mutation, historical grant, or new persistent mapping. */
export async function loadAdminGuestCanonicalVisitor(id: string, environment: PublicEnvironment): Promise<string | null> {
  if (!guestOperationalIdPattern.test(id)) return null;
  return withOptionalDb<string | null>(async db => {
    const owners = await db.$queryRaw<GuestSessionOwner[]>(guestSessionOwnersSql(environment, { sessionId: id }));
    return owners.length === 1 && owners[0].id === id && owners[0].canonicalVisitorId !== id
      ? owners[0].canonicalVisitorId : null;
  }, null);
}
