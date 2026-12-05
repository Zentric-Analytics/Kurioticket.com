import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { withOptionalDb } from "@/lib/prisma";
import { eligibleGuestVisitorWhere } from "@/lib/adminIdentityJourney";
import { recordedOperationalAnalyticsPreference, unknownAnalyticsPreference, type AdminAnalyticsPreference } from "@/lib/adminCookiePreferences";
import type { PublicEnvironment } from "@/lib/stagingSafety";

/** Read only after the Admin route has established the profile's authorization.
 * Do not link sessions to visitors, persist a new ID, infer refusal, or expose a credential.
 * Account profiles do not have one reliable cross-device cookie choice. */
export async function loadAdminGuestCookiePreferences(
  id: string, source: "visitor" | "operational" | "account", environment: PublicEnvironment,
): Promise<AdminAnalyticsPreference> {
  if (source === "account") return unknownAnalyticsPreference;
  return withOptionalDb<AdminAnalyticsPreference>(async db => {
    if (source === "visitor") {
      const visitor = await db.visitor.findFirst({ where: eligibleGuestVisitorWhere(id), select: { id: true } });
      return visitor ? { status: "accepted", scope: "visitor" } : unknownAnalyticsPreference;
    }
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)) return unknownAnalyticsPreference;
    // Observe the latest operation, including rows without refusal evidence. Do not
    // turn an old refusal into a current preference or infer one from a missing cookie.
    const [latest] = await db.$queryRaw<Array<{ at: Date; refused: boolean; undecided: boolean }>>(Prisma.sql`
      WITH observations AS (
        SELECT s."createdAt" AS "at", (s."query"->'analyticsRefusalObserved' = 'true'::jsonb) IS TRUE AS refused, (s."query"->'analyticsUndecidedObserved' = 'true'::jsonb) IS TRUE AS undecided
        FROM "SearchHistory" s
        WHERE s."userId" IS NULL AND s."visitorId" IS NULL
          AND s."query"->>'operationalSessionId' = ${id} AND s."query"->>'environment' = ${environment}
          AND COALESCE(s."query"->>'applicationSource', 'UNKNOWN') <> 'BOT'
        UNION ALL
        SELECT r."createdAt" AS "at", (r."metadata"->'analyticsRefusalObserved' = 'true'::jsonb) IS TRUE AS refused, (r."metadata"->'analyticsUndecidedObserved' = 'true'::jsonb) IS TRUE AS undecided
        FROM "RedirectLog" r
        WHERE r."userId" IS NULL AND r."visitorId" IS NULL
          AND r."metadata"->>'operationalSessionId' = ${id} AND r."metadata"->>'environment' = ${environment}
          AND COALESCE(r."metadata"->>'applicationSource', 'UNKNOWN') <> 'BOT'
      )
      SELECT "at", bool_and(refused) AS refused, bool_and(undecided) AS undecided FROM observations
      GROUP BY "at" ORDER BY "at" DESC LIMIT 1
    `);
    return recordedOperationalAnalyticsPreference(latest);
  }, unknownAnalyticsPreference);
}
