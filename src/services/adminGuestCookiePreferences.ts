import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { withOptionalDb } from "@/lib/prisma";
import { eligibleGuestVisitorWhere } from "@/lib/adminIdentityJourney";
import { canonicalGuestIdPattern, retainedCanonicalGuestWhere, legacyGuestOwnerWhere, retainedCanonicalGuestSql } from "@/lib/adminCanonicalGuest";
import { recordedAccountAnalyticsPreference, recordedOperationalAnalyticsPreference, unknownAnalyticsPreference, type AdminAnalyticsPreference } from "@/lib/adminCookiePreferences";
import { readAccountAnalyticsPreference } from "@/services/accountAnalyticsPreferenceService";
import type { PublicEnvironment } from "@/lib/stagingSafety";
import { guestOperationalIdPattern, guestSessionOwnersSql, operationalGuestRowSql, retiredGuestVisitorSql, type GuestSessionOwner } from "@/lib/adminGuestSessionOwnership";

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
      const visitor = await db.visitor.findFirst({ where: { ...eligibleGuestVisitorWhere(id), ...legacyGuestOwnerWhere(environment) }, select: { id: true } });
      return visitor ? { status: "accepted", scope: "visitor" } : unknownAnalyticsPreference;
    }
    const profile = source === "profile";
    if (profile) {
      if (!canonicalGuestIdPattern.test(id)) return unknownAnalyticsPreference;
      if (!await db.guestIdentity.findFirst({ where: { id, ...retainedCanonicalGuestWhere(environment) }, select: { id: true } })) return unknownAnalyticsPreference;
    } else if (!guestOperationalIdPattern.test(id)) return unknownAnalyticsPreference;
    const owner = (alias: "s" | "r", meta: Prisma.Sql) => {
      const row = alias === "s" ? Prisma.sql`s` : Prisma.sql`r`;
      return profile ? Prisma.sql`${row}."userId" IS NULL AND ${retainedCanonicalGuestSql(Prisma.sql`${row}."guestIdentityId"`, environment)} = ${id}`
        : Prisma.sql`${operationalGuestRowSql(meta, Prisma.sql`${row}."createdAt"`, Prisma.sql`${row}."userId"`, Prisma.sql`${row}."visitorId"`)}
          AND ${meta}->>'operationalSessionId' = ${id}
          AND ${retainedCanonicalGuestSql(Prisma.sql`${row}."guestIdentityId"`, environment)} IS NULL`;
    };
    const searchOwner = owner("s", Prisma.sql`s."query"`);
    const redirectOwner = owner("r", Prisma.sql`r."metadata"`);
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
        ${profile ? Prisma.sql`
          UNION ALL
          SELECT c."recordedAt", FALSE, FALSE, c."status" = 'WITHDRAWN', c."status" = 'GRANTED'
          FROM "VisitorConsent" c JOIN "Visitor" v ON v."id" = c."visitorId"
          WHERE c."purpose" = 'ANALYTICS' AND v."guestIdentityId" = ${id}
            AND v."currentUserId" IS NULL AND NOT EXISTS (SELECT 1 FROM "VisitorIdentityLink" l WHERE l."visitorId" = v."id")
            AND c."status" = v."consentStatus"
            AND (v."consentStatus" = 'WITHDRAWN' OR v."trackingDisabledAt" IS NULL)
        ` : Prisma.empty}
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
  if (canonicalGuestIdPattern.test(id) || !/^[a-z0-9_-]{6,80}$/i.test(id)) return null;
  return withOptionalDb<string | null>(async db => {
    const visitor = await db.visitor.findFirst({
      where: { ...eligibleGuestVisitorWhere(id), guestIdentity: { is: retainedCanonicalGuestWhere(environment) } },
      select: { guestIdentityId: true },
    });
    if (visitor?.guestIdentityId) return visitor.guestIdentityId;
    if (!guestOperationalIdPattern.test(id)) return null;
    const owners = await db.$queryRaw<GuestSessionOwner[]>(guestSessionOwnersSql(environment, { sessionId: id }));
    return owners.length === 1 && owners[0].id === id && owners[0].canonicalVisitorId !== id
      ? owners[0].canonicalVisitorId : null;
  }, null);
}
