import type { Prisma } from "@/generated/prisma/client";
import { formatNetworkLocation, readNetworkLocationObservation, type NetworkLocationObservation } from "./networkLocationObservation";
import { onlinePresenceWindowSeconds } from "./onlinePresence";
import type { OnlinePresenceHeartbeat } from "./onlinePresenceRoute";
import type { PublicEnvironment } from "./stagingSafety";

/** Geography beyond the independent country trial requires its own approval. */
export function fineLiveGuestLocationEnabled(environment: PublicEnvironment): boolean {
  return environment === "staging" && process.env.GUEST_LIVE_FINE_LOCATION_ENABLED === "true";
}

/** An equal-time guest-to-account transition must never borrow the guest tuple. */
export function readPresenceNetworkLocation(value: unknown, scope: "registered" | "guest", lastSeenAt: Date) {
  if (!value || typeof value !== "object" || Array.isArray(value) || !(lastSeenAt instanceof Date)) return null;
  const stored = value as Record<string, unknown>;
  if (stored.scope !== scope) return null;
  const location = readNetworkLocationObservation(stored.location);
  return location && Date.parse(location.observedAt) === +lastSeenAt ? location : null;
}

/** Publish after the accepted heartbeat. The live tuple belongs to the exact
 * current heartbeat, while account history is monotonic on its own clock. */
export async function writePresenceNetworkLocation(
  db: Pick<Prisma.TransactionClient, "$queryRaw">,
  { environment, sourceId, platform, accountSessionId, now }: OnlinePresenceHeartbeat,
  observation: NetworkLocationObservation,
  writtenAt = new Date(),
) {
  const location = readNetworkLocationObservation(observation);
  const label = formatNetworkLocation(location);
  if (!location || !label || Date.parse(location.observedAt) !== +now || !Number.isFinite(+writtenAt) || +now > +writtenAt ||
    (!accountSessionId && !fineLiveGuestLocationEnabled(environment))) return null;
  const scopedLocation = JSON.stringify({ scope: accountSessionId ? "registered" : "guest", location });
  const previousCutoff = new Date(+writtenAt - onlinePresenceWindowSeconds * 1000);
  const [result] = await db.$queryRaw<Array<{ history: boolean; live: boolean }>>`
    WITH eligible_account AS MATERIALIZED (
      SELECT s."id"
      FROM "AccountSession" s
      JOIN "User" u ON u."id" = s."userId"
      LEFT JOIN "UserSecuritySettings" security ON security."userId" = u."id"
      WHERE s."id" = ${accountSessionId} AND s."createdAt" <= ${now}
        AND s."revokedAt" IS NULL AND s."expiresAt" > ${writtenAt}
        AND s."sessionVersion" = u."sessionVersion"
        AND u."status" = 'ACTIVE' AND u."role" IN ('USER', 'SUPPORT', 'ADMIN')
        AND u."emailVerified" IS NOT NULL
        AND (NOT COALESCE(security."twoFactorEnabled", false) OR s."assuranceLevel" <> 'PRIMARY')
      FOR NO KEY UPDATE OF s
    ), history_update AS (
      UPDATE "AccountSession" s
      SET "networkLocation" = CAST(${JSON.stringify(location)} AS jsonb), "networkLocationObservedAt" = ${now},
        "locationLabel" = ${label}
      WHERE s."id" IN (SELECT "id" FROM eligible_account)
        AND s."revokedAt" IS NULL AND s."expiresAt" > ${writtenAt}
        AND (s."networkLocationObservedAt" IS NULL OR s."networkLocationObservedAt" < ${now})
        AND EXISTS (
          SELECT 1 FROM "OnlinePresenceSession" p
          WHERE p."environment" = ${environment} AND p."sourceId" = ${sourceId}
            AND p."accountSessionId" = s."id" AND p."platform" = ${platform} AND p."lastSeenAt" >= ${now}
        )
      RETURNING s."id"
    ), live_update AS (
      UPDATE "OnlinePresenceSession" p
      SET "networkLocation" = CAST(${scopedLocation} AS jsonb), "networkLocationObservedAt" = ${now}
      WHERE p."environment" = ${environment} AND p."sourceId" = ${sourceId}
        AND p."platform" = ${platform} AND p."accountSessionId" IS NOT DISTINCT FROM CAST(${accountSessionId} AS text)
        AND p."lastSeenAt" = ${now} AND p."lastSeenAt" > ${previousCutoff}
        AND (p."accountSessionId" IS NULL OR EXISTS (SELECT 1 FROM eligible_account))
      RETURNING p."sourceId"
    )
    SELECT EXISTS (SELECT 1 FROM history_update) AS "history", EXISTS (SELECT 1 FROM live_update) AS "live"
  `;
  return result ?? null;
}
