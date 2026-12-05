import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { withOptionalDb } from "@/lib/prisma";
import { eligibleGuestVisitorWhere } from "@/lib/adminIdentityJourney";
import { recordedAccountAnalyticsPreference, recordedOperationalAnalyticsPreference, unknownAnalyticsPreference, type AdminAnalyticsPreference } from "@/lib/adminCookiePreferences";
import { readAccountAnalyticsPreference } from "@/services/accountAnalyticsPreferenceService";
import type { PublicEnvironment } from "@/lib/stagingSafety";
import { guestOperationalIdPattern, guestSessionOwnersSql, operationalGuestRowSql, retiredGuestVisitorSql, guestSessionEvidenceSql, type GuestSessionOwner } from "@/lib/adminGuestSessionOwnership";

/** Read only after the Admin route has established the profile's authorization.
 * Do not link sessions to visitors, persist a new ID, infer refusal, or expose a credential.
 * Account profiles read the account-wide preference, never guess from a device. */
export async function loadAdminGuestCookiePreferences(
  id: string, source: "visitor" | "operational" | "account" | "profile", environment: PublicEnvironment,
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
    const profile = source === "profile";
    if (profile) {
      if (!id.startsWith("gp_") || !guestOperationalIdPattern.test(id.slice(3))) return unknownAnalyticsPreference;
      const owner = await db.guestServiceProfile.findFirst({
        where: { id, environment, expiresAt: { gt: new Date() } }, select: { id: true },
      });
      if (!owner) return unknownAnalyticsPreference;
      const visitor = await db.visitor.findFirst({ where: { guestServiceProfileId: id, consentStatus: "GRANTED",
        trackingDisabledAt: null, currentUserId: null, identityLinks: { none: {} } }, select: { id: true } });
      if (visitor) return { status: "accepted", scope: "visitor" };
    } else if (!guestOperationalIdPattern.test(id)) return unknownAnalyticsPreference;
    const searchOwner = profile ? Prisma.sql`s."guestServiceProfileId" = ${id} AND s."userId" IS NULL`
      : Prisma.sql`${operationalGuestRowSql(Prisma.sql`s."query"`, Prisma.sql`s."createdAt"`, Prisma.sql`s."userId"`, Prisma.sql`s."visitorId"`)} AND s."query"->>'operationalSessionId' = ${id}`;
    const redirectOwner = profile ? Prisma.sql`r."guestServiceProfileId" = ${id} AND r."userId" IS NULL`
      : Prisma.sql`${operationalGuestRowSql(Prisma.sql`r."metadata"`, Prisma.sql`r."createdAt"`, Prisma.sql`r."userId"`, Prisma.sql`r."visitorId"`)} AND r."metadata"->>'operationalSessionId' = ${id}`;
    // Show the latest actual recorded decision, not an inferred current choice.
    // An unobserved later operation is not an explicit consent change.
    const [latest] = await db.$queryRaw<Array<{ at: Date; refused: boolean; undecided: boolean; retired: boolean; accepted: boolean }>>(Prisma.sql`
      WITH observations AS (
        SELECT s."createdAt" AS "at", (s."query"->'analyticsRefusalObserved' = 'true'::jsonb) IS TRUE AS refused, (s."query"->'analyticsUndecidedObserved' = 'true'::jsonb) IS TRUE AS undecided, (${retiredGuestVisitorSql(Prisma.sql`s."visitorId"`)}) AS retired, FALSE AS accepted
        FROM "SearchHistory" s
        WHERE ${searchOwner} AND s."query"->>'environment' = ${environment}
          AND COALESCE(s."query"->>'applicationSource', 'UNKNOWN') <> 'BOT'
        UNION ALL
        SELECT r."createdAt" AS "at", (r."metadata"->'analyticsRefusalObserved' = 'true'::jsonb) IS TRUE AS refused, (r."metadata"->'analyticsUndecidedObserved' = 'true'::jsonb) IS TRUE AS undecided, (${retiredGuestVisitorSql(Prisma.sql`r."visitorId"`)}) AS retired, FALSE AS accepted
        FROM "RedirectLog" r
        WHERE ${redirectOwner} AND r."metadata"->>'environment' = ${environment}
          AND COALESCE(r."metadata"->>'applicationSource', 'UNKNOWN') <> 'BOT'
        UNION ALL
        SELECT o."observedAt" AS "at", o."choice" = 'declined' AS refused,
          FALSE AS undecided, o."choice" = 'withdrawn' AS retired, o."choice" = 'accepted' AS accepted
        FROM "GuestAnalyticsObservation" o
        WHERE ${profile ? Prisma.sql`TRUE` : Prisma.sql`o."sessionId" = ${id}`} AND o."environment" = ${environment}
          AND (EXISTS (
            SELECT 1 FROM "SearchHistory" s WHERE s."id" = o."searchHistoryId"
              AND s."query"->>'operationalSessionId' = o."sessionId" AND s."query"->>'environment' = o."environment"
              AND ${searchOwner}
          ) OR EXISTS (
            SELECT 1 FROM "RedirectLog" r WHERE r."id" = o."redirectLogId"
              AND r."metadata"->>'operationalSessionId' = o."sessionId" AND r."metadata"->>'environment' = o."environment"
              AND ${redirectOwner}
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
    if (process.env.KT_GUEST_SERVICE_PROFILE_ENABLED === "true") {
      const [owner] = await db.$queryRaw<Array<{ id: string | null }>>(Prisma.sql`
        SELECT MIN(p."id") AS "id" FROM (
          SELECT s."guestServiceProfileId", s."userId", ${guestSessionEvidenceSql(Prisma.sql`s."query"`, Prisma.sql`s."createdAt"`)} AS proved
          FROM "SearchHistory" s WHERE s."query"->>'environment' = ${environment} AND s."query"->>'operationalSessionId' = ${id}
          UNION ALL
          SELECT r."guestServiceProfileId", r."userId", ${guestSessionEvidenceSql(Prisma.sql`r."metadata"`, Prisma.sql`r."createdAt"`)} AS proved
          FROM "RedirectLog" r WHERE r."metadata"->>'environment' = ${environment} AND r."metadata"->>'operationalSessionId' = ${id}
        ) a LEFT JOIN "GuestServiceProfile" p ON p."id" = a."guestServiceProfileId" AND p."environment" = ${environment} AND p."expiresAt" > CURRENT_TIMESTAMP
        HAVING COUNT(*) > 0 AND BOOL_AND(a."userId" IS NULL AND a.proved AND p."id" IS NOT NULL) AND COUNT(DISTINCT p."id") = 1
      `);
      if (owner?.id) return owner.id;
    }
    const owners = await db.$queryRaw<GuestSessionOwner[]>(guestSessionOwnersSql(environment, { sessionId: id }));
    return owners.length === 1 && owners[0].id === id && owners[0].canonicalVisitorId !== id
      ? owners[0].canonicalVisitorId : null;
  }, null);
}
