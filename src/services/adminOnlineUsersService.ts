import "server-only";

import { adminLiveGuestReference } from "@/lib/adminLiveGuestReference";
import { Prisma } from "@/generated/prisma/client";
import { presenceSigningSecret } from "@/lib/onlinePresenceCredential";
import { guestFirstAccessPreviewEnabled, safeLiveGuestAccess } from "@/lib/guestFirstAccessObservation";
import { guestLiveCountryEnabled, reportGuestCountryDiagnostic, safeGuestLiveCountry } from "@/lib/guestLiveCountry";
import { getOptionalPrisma } from "@/lib/prisma";
import { onlinePresenceWindowSeconds } from "@/lib/onlinePresence";
import { getOnlinePresenceSnapshot } from "@/services/onlinePresenceService";
import type { PublicEnvironment } from "@/lib/stagingSafety";
import type { LiveGuestHistoryCandidate } from "@/lib/adminLiveGuestHistory";

import {
  buildAdminOnlineUsersSnapshot,
  type RawPresenceRow,
  type AdminOnlineUsersSnapshot,
} from "@/lib/adminOnlineUsersSnapshot";

const maxObservations = 20000;

type Observation = RawPresenceRow & Partial<LiveGuestHistoryCandidate>;

/** A single bounded observation read drives both live metrics and filtered rows.
 * The existing canonical online-presence health probe must succeed first.
 * Unknown/authentication-invalid session rows never become anonymous guests.
 */
export async function readAdminOnlineUsers(
  environment: PublicEnvironment, now = new Date(), browserReferrer?: string,
): Promise<AdminOnlineUsersSnapshot> {
  return (await readOnlineUsers(environment, now, browserReferrer, false)).snapshot;
}

/** Only for the authorized guest Activity page. Read live access and owner
 * evidence in the same observation, and keep the evidence outside the roster. */
export async function readAdminOnlineUsersWithGuestActivity(environment: PublicEnvironment, now = new Date()) {
  return readOnlineUsers(environment, now, undefined, environment === "staging");
}

async function readOnlineUsers(
  environment: PublicEnvironment, now: Date, browserReferrer: string | undefined, includeGuestActivity: boolean,
): Promise<{ snapshot: AdminOnlineUsersSnapshot; candidates: LiveGuestHistoryCandidate[] }> {
  const base = { observedAt: now.toISOString(), windowSeconds: onlinePresenceWindowSeconds };
  const unavailable = { snapshot: { ...base, status: "unavailable" as const }, candidates: [] };
  const health = await getOnlinePresenceSnapshot(environment, now, browserReferrer);
  if (health.status !== "ok") return { snapshot: { ...base, status: health.status }, candidates: [] };
  const db = getOptionalPrisma();
  if (!db) return unavailable;
  const cutoff = new Date(now.getTime() - onlinePresenceWindowSeconds * 1000);
  try {
    // Read country and its exact heartbeat in one SQL snapshot. A second
    // country query can race a renewal and erase a genuinely available value.
    const observationSql = (includeCountry: boolean, includeActivity: boolean) => Prisma.sql`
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
        ${includeCountry ? Prisma.sql`, CASE WHEN p."accountSessionId" IS NULL
          AND p."guestLiveCountryObservedAt" = p."lastSeenAt"
          THEN p."guestLiveCountryCode" ELSE NULL END AS "liveCountryCode"` : Prisma.empty}
        ${includeActivity ? Prisma.sql`, p."guestActivityKind", p."guestActivityId",
          p."guestActivityObservedAt", p."guestActivityExpiresAt"` : Prisma.empty}
      FROM "OnlinePresenceSession" p
      LEFT JOIN "AccountSession" s ON s."id" = p."accountSessionId"
      LEFT JOIN "User" u ON u."id" = s."userId"
      LEFT JOIN "UserSecuritySettings" security ON security."userId" = u."id"
      WHERE p."environment" = ${environment}
        AND p."lastSeenAt" > ${cutoff}
        ${includeGuestActivity ? Prisma.empty : Prisma.sql`AND p."lastSeenAt" <= ${now}`}
      ORDER BY p."lastSeenAt" DESC, p."sourceId" ASC
      LIMIT ${maxObservations + 1}
    `;
    const secret = presenceSigningSecret();
    const includeCountry = Boolean(secret && guestLiveCountryEnabled(environment));
    const readObservations = (country: boolean, activity: boolean) =>
      db.$queryRaw<Observation[]>(observationSql(country, activity));
    const readWithOptionalCountry = async (activity: boolean) => {
      if (!includeCountry) return readObservations(false, activity);
      try {
        return await readObservations(true, activity);
      } catch {
        const observations = await readObservations(false, activity);
        reportGuestCountryDiagnostic(environment, "roster_country_read_failed");
        return observations;
      }
    };
    let observations: Observation[];
    try {
      observations = await readWithOptionalCountry(includeGuestActivity);
    } catch (error) {
      if (!includeGuestActivity) throw error;
      // Older schemas or failed owner reads must still allow verified access.
      observations = await readWithOptionalCountry(false);
    }
    // Activity reads can include heartbeats committed while the query runs.
    // The projected roster rejects rows ahead of this post-read clock.
    const observationsAt = includeGuestActivity ? new Date(Math.max(+now, Date.now())) : now;
    // Never show a partial snapshot as a complete online roster.
    if (observations.length > maxObservations) return unavailable;
    // Optional projection; missing schema or storage does not suppress counts.
    // This staging-only link uses already recorded presence, even when the
    // additional country/device/first-access preview is disabled.
    const candidates: LiveGuestHistoryCandidate[] = [];
    for (const observation of observations) {
      if (observation.accountSessionId !== null) continue;
      const reference = adminLiveGuestReference(environment, observation.sourceId, secret);
      if (reference) observation.liveReference = reference;
      observation.liveCountryCode = reference ? safeGuestLiveCountry(observation.liveCountryCode) : null;
      const { guestActivityKind, guestActivityId, guestActivityObservedAt, guestActivityExpiresAt } = observation;
      if (reference && guestActivityKind && guestActivityId && guestActivityObservedAt && guestActivityExpiresAt) {
        candidates.push({ sourceId: observation.sourceId, platform: observation.platform, lastSeenAt: observation.lastSeenAt,
          guestActivityKind, guestActivityId, guestActivityObservedAt, guestActivityExpiresAt });
      }
    }
    if (secret && guestFirstAccessPreviewEnabled(environment)) {
      try {
        const details = await db.$queryRaw<Array<{
          sourceId:string; lastSeenAt:Date; firstSeenAt:Date;
          deviceLabel:string|null; browser:string|null; os:string|null;
        }>>(Prisma.sql`
          SELECT "sourceId", "lastSeenAt", "guestFirstSeenAt" AS "firstSeenAt",
            "guestDeviceLabel" AS "deviceLabel",
            "guestBrowser" AS "browser", "guestOs" AS "os"
          FROM "OnlinePresenceSession"
          WHERE "environment" = ${environment} AND "accountSessionId" IS NULL
            AND "lastSeenAt" > ${cutoff} AND "lastSeenAt" <= ${observationsAt}
            AND "guestObservedAt" = "lastSeenAt" AND "guestFirstSeenAt" <= "lastSeenAt"
          LIMIT ${maxObservations + 1}
        `);
        if (details.length <= maxObservations) {
          const bySource = new Map(details.map(detail => [detail.sourceId, detail]));
          for (const observation of observations) {
            if (observation.accountSessionId !== null) continue;
            const detail = bySource.get(observation.sourceId);
            if (!detail || +detail.lastSeenAt !== +observation.lastSeenAt ||
                !(detail.firstSeenAt instanceof Date) || !Number.isFinite(+detail.firstSeenAt)) continue;
            const reference = observation.liveReference;
            if (!reference) continue;
            const safe = safeLiveGuestAccess({
              reference, firstSeenAt:detail.firstSeenAt.toISOString(),
              countryCode:observation.liveCountryCode ?? null, deviceLabel:detail.deviceLabel,
              browser:detail.browser, os:detail.os,
            }, observation.lastSeenAt);
            if (safe) observation.liveAccess = safe;
          }
        }
      } catch {
        // Fail closed on optional details, not on canonical presence.
      }
    }
    return { snapshot: buildAdminOnlineUsersSnapshot(observations, observationsAt), candidates };
  } catch {
    return unavailable;
  }
}

export type { OnlineIdentityRow, AdminOnlineUsersSnapshot } from "@/lib/adminOnlineUsersSnapshot";
