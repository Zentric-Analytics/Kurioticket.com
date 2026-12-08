import "server-only";

import { adminLiveGuestReference } from "@/lib/adminLiveGuestReference";
import { Prisma } from "@/generated/prisma/client";
import { presenceSigningSecret } from "@/lib/onlinePresenceCredential";
import { guestFirstAccessPreviewEnabled, safeLiveGuestAccess } from "@/lib/guestFirstAccessObservation";
import { guestLiveCountryEnabled, reportGuestCountryDiagnostic, safeGuestLiveCountry } from "@/lib/guestLiveCountry";
import { getOptionalPrisma } from "@/lib/prisma";
import { onlinePresenceWindowSeconds } from "@/lib/onlinePresence";
import { fineLiveGuestLocationEnabled, presenceLocationRetentionMs } from "@/lib/presenceNetworkLocation";
import { getOnlinePresenceSnapshot } from "@/services/onlinePresenceService";
import type { PublicEnvironment } from "@/lib/stagingSafety";

import {
  buildAdminOnlineUsersSnapshot,
  type RawPresenceRow,
  type AdminOnlineUsersSnapshot,
} from "@/lib/adminOnlineUsersSnapshot";

const maxObservations = 20000;
type StoredPresenceRow = RawPresenceRow & {
  firstSeenAt?: Date | null; deviceLabel?: string | null; browser?: string | null; os?: string | null;
};

/** A single bounded observation read drives both live metrics and filtered rows.
 * The existing canonical online-presence health probe must succeed first.
 * Unknown/authentication-invalid session rows never become anonymous guests.
 */
export async function readAdminOnlineUsers(
  environment: PublicEnvironment, now = new Date(), browserReferrer?: string,
): Promise<AdminOnlineUsersSnapshot> {
  const base = { observedAt: now.toISOString(), windowSeconds: onlinePresenceWindowSeconds };
  const health = await getOnlinePresenceSnapshot(environment, now, browserReferrer);
  if (health.status !== "ok") return { ...base, status: health.status };
  const db = getOptionalPrisma();
  if (!db) return { ...base, status: "unavailable" };
  const cutoff = new Date(now.getTime() - onlinePresenceWindowSeconds * 1000);
  const oldestLocation = new Date(+now - presenceLocationRetentionMs);
  try {
    const locationInEpoch = (column: Prisma.Sql) => Prisma.sql`p."networkLocationHeartbeatAt" = p."lastSeenAt"
      AND ${column} >= p."networkLocationEpochStartedAt" AND ${column} <= p."lastSeenAt"`;
    const countryInScope = (includeLocation: boolean) => Prisma.sql`p."accountSessionId" IS NULL
      AND p."guestLiveCountryObservedAt" > ${oldestLocation}
      AND (p."guestLiveCountryObservedAt" = p."lastSeenAt"${includeLocation
        ? Prisma.sql` OR (${locationInEpoch(Prisma.sql`p."guestLiveCountryObservedAt"`)})` : Prisma.empty})`;
    // Read the owner, live epoch and its bounded location in one snapshot.
    const observationSql = (includeCountry: boolean, includeFirstAccess: boolean, includeLocation: boolean) => Prisma.sql`
      SELECT p."sourceId", p."platform", p."accountSessionId", p."lastSeenAt",
        CASE WHEN u."status" = 'ACTIVE' AND u."role" IN ('USER', 'SUPPORT', 'ADMIN')
          AND u."emailVerified" IS NOT NULL
          AND s."revokedAt" IS NULL AND s."expiresAt" > ${now}
          AND s."sessionVersion" = u."sessionVersion"
          AND (NOT COALESCE(security."twoFactorEnabled", FALSE) OR s."assuranceLevel" <> 'PRIMARY')
          THEN u."id" ELSE NULL END AS "userId",
        CASE WHEN u."status" = 'ACTIVE' AND u."role" IN ('USER', 'SUPPORT', 'ADMIN')
          AND u."emailVerified" IS NOT NULL
          AND s."revokedAt" IS NULL AND s."expiresAt" > ${now}
          AND s."sessionVersion" = u."sessionVersion"
          AND (NOT COALESCE(security."twoFactorEnabled", FALSE) OR s."assuranceLevel" <> 'PRIMARY')
          THEN u."name" ELSE NULL END AS "name",
        CASE WHEN u."status" = 'ACTIVE' AND u."role" IN ('USER', 'SUPPORT', 'ADMIN')
          AND u."emailVerified" IS NOT NULL
          AND s."revokedAt" IS NULL AND s."expiresAt" > ${now}
          AND s."sessionVersion" = u."sessionVersion"
          AND (NOT COALESCE(security."twoFactorEnabled", FALSE) OR s."assuranceLevel" <> 'PRIMARY')
          THEN u."email" ELSE NULL END AS "email",
        CASE WHEN u."status" = 'ACTIVE' AND u."role" IN ('USER', 'SUPPORT', 'ADMIN')
          AND u."emailVerified" IS NOT NULL
          AND s."revokedAt" IS NULL AND s."expiresAt" > ${now}
          AND s."sessionVersion" = u."sessionVersion"
          AND (NOT COALESCE(security."twoFactorEnabled", FALSE) OR s."assuranceLevel" <> 'PRIMARY')
          THEN u."role"::text ELSE NULL END AS "role",
        CASE WHEN u."status" = 'ACTIVE' AND u."role" IN ('USER', 'SUPPORT', 'ADMIN')
          AND u."emailVerified" IS NOT NULL
          AND s."revokedAt" IS NULL AND s."expiresAt" > ${now}
          AND s."sessionVersion" = u."sessionVersion"
          AND (NOT COALESCE(security."twoFactorEnabled", FALSE) OR s."assuranceLevel" <> 'PRIMARY')
          THEN s."locationLabel" ELSE NULL END AS "locationLabel"
        ${includeLocation ? Prisma.sql`,
          CASE WHEN ${locationInEpoch(Prisma.sql`p."networkLocationObservedAt"`)}
            AND p."networkLocationObservedAt" > ${oldestLocation}
            AND (p."accountSessionId" IS NOT NULL OR ${fineLiveGuestLocationEnabled(environment)})
            THEN p."networkLocation" END AS "networkLocation",
          p."networkLocationEpochStartedAt" AS "networkLocationEpochStartedAt",
          s."networkLocation" AS "lastKnownNetworkLocation",
          s."networkLocationObservedAt" AS "lastKnownNetworkLocationObservedAt"` : Prisma.empty}
        ${includeCountry ? Prisma.sql`, CASE WHEN ${countryInScope(includeLocation)}
          THEN p."guestLiveCountryCode" END AS "liveCountryCode",
          CASE WHEN ${countryInScope(includeLocation)} THEN p."guestLiveCountryObservedAt" END AS "liveCountryObservedAt"` : Prisma.empty}
        ${includeFirstAccess ? Prisma.sql`,
          CASE WHEN p."accountSessionId" IS NULL AND p."guestObservedAt" = p."lastSeenAt"
            AND p."guestFirstSeenAt" <= p."lastSeenAt" THEN p."guestFirstSeenAt" END AS "firstSeenAt",
          p."guestDeviceLabel" AS "deviceLabel", p."guestBrowser" AS "browser", p."guestOs" AS "os"` : Prisma.empty}
      FROM "OnlinePresenceSession" p
      LEFT JOIN "AccountSession" s ON s."id" = p."accountSessionId"
      LEFT JOIN "User" u ON u."id" = s."userId"
      LEFT JOIN "UserSecuritySettings" security ON security."userId" = u."id"
      WHERE p."environment" = ${environment}
        AND p."lastSeenAt" > ${cutoff}
        AND p."lastSeenAt" <= ${now}
      ORDER BY p."lastSeenAt" DESC, p."sourceId" ASC
      LIMIT ${maxObservations + 1}
    `;
    const secret = presenceSigningSecret();
    const includeFirstAccess = Boolean(secret && guestFirstAccessPreviewEnabled(environment));
    const readWithLocation = async (includeCountry: boolean, includePreview: boolean) => {
      try {
        return await db.$queryRaw<StoredPresenceRow[]>(observationSql(includeCountry, includePreview, true));
      } catch {
        // Deploying before the optional migration must keep the roster usable.
        return db.$queryRaw<StoredPresenceRow[]>(observationSql(includeCountry, includePreview, false));
      }
    };
    const readObservations = async (includeCountry: boolean) => {
      if (includeFirstAccess) {
        try {
          return await readWithLocation(includeCountry, true);
        } catch {
          // Optional first-access schema must not suppress canonical presence.
        }
      }
      return readWithLocation(includeCountry, false);
    };
    let observations: StoredPresenceRow[];
    if (secret && guestLiveCountryEnabled(environment)) {
      try {
        observations = await readObservations(true);
      } catch {
        // A missing optional column or a temporary storage problem must not
        // suppress canonical verified presence.
        reportGuestCountryDiagnostic(environment, "roster_country_read_failed");
        observations = await readObservations(false);
      }
    } else observations = await readObservations(false);
    // Never show a partial snapshot as a complete online roster.
    if (observations.length > maxObservations) return { ...base, status: "unavailable" };
    // Optional projection; missing schema or storage does not suppress counts.
    // This staging-only link uses already recorded presence, even when the
    // additional country/device/first-access preview is disabled.
    for (const observation of observations) {
      if (observation.accountSessionId !== null) continue;
      const reference = adminLiveGuestReference(environment, observation.sourceId, secret);
      if (reference) observation.liveReference = reference;
      observation.liveCountryCode = reference ? safeGuestLiveCountry(observation.liveCountryCode) : null;
      const firstSeenAt = observation.firstSeenAt;
      if (!reference || !(firstSeenAt instanceof Date) || !Number.isFinite(+firstSeenAt)) continue;
      const access = safeLiveGuestAccess({
        reference, firstSeenAt: firstSeenAt.toISOString(), countryCode: observation.liveCountryCode,
        deviceLabel: observation.deviceLabel ?? null, browser: observation.browser ?? null, os: observation.os ?? null,
      }, observation.lastSeenAt);
      if (access) observation.liveAccess = access;
    }
    return buildAdminOnlineUsersSnapshot(observations, now);
  } catch {
    return { ...base, status: "unavailable" };
  }
}

export type { OnlineIdentityRow, AdminOnlineUsersSnapshot } from "@/lib/adminOnlineUsersSnapshot";
