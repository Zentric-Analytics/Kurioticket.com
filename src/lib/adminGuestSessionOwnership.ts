import { Prisma } from "@/generated/prisma/client";
import type { PublicEnvironment } from "./stagingSafety";

/** Only server-recorded search session references can connect operational rows.
 * Never use location, timestamps alone, presence IDs, or a retired Visitor ID
 * as the operational identity. The join is derived at read time: no new
 * persistent identifier, no retroactive optional Analytics events. */
export const guestOperationalIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function hasRecordedGuestSessionEvidence(meta: unknown, at: Date): boolean {
  if (!meta || typeof meta !== "object" || Array.isArray(meta) || !Number.isFinite(+at)) return false;
  const value = meta as Record<string, unknown>;
  const expiry = value.operationalSessionExpiresAtMs;
  return typeof value.operationalSessionId === "string" && guestOperationalIdPattern.test(value.operationalSessionId)
    && typeof expiry === "number" && Number.isSafeInteger(expiry) && expiry >= +at && expiry <= +at + 1800000
    && value.applicationSource !== "BOT";
}

export function guestSessionEvidenceSql(meta: Prisma.Sql, at: Prisma.Sql) {
  return Prisma.sql`CASE WHEN jsonb_typeof(${meta}->'operationalSessionExpiresAtMs') = 'number'
    AND ${meta}->>'operationalSessionExpiresAtMs' ~ '^[0-9]{13}$'
    THEN (${meta}->>'operationalSessionExpiresAtMs')::bigint >= EXTRACT(EPOCH FROM ${at}) * 1000
      AND (${meta}->>'operationalSessionExpiresAtMs')::bigint <= EXTRACT(EPOCH FROM ${at}) * 1000 + 1800000
    ELSE FALSE END`;
}

/** Retired Analytics identities never become operational identifiers. Only the
 * separate, already-recorded signed session can retain necessary guest history. */
export function retiredGuestVisitorSql(visitorId: Prisma.Sql) {
  return Prisma.sql`EXISTS (SELECT 1 FROM "Visitor" retired
    WHERE retired."id" = ${visitorId}
      AND retired."consentStatus" = 'WITHDRAWN' AND retired."trackingDisabledAt" IS NOT NULL
      AND retired."currentUserId" IS NULL
      AND NOT EXISTS (SELECT 1 FROM "VisitorIdentityLink" l WHERE l."visitorId" = retired."id"))`;
}

export function operationalGuestRowSql(meta: Prisma.Sql, at: Prisma.Sql, userId: Prisma.Sql, visitorId: Prisma.Sql) {
  return Prisma.sql`${userId} IS NULL
    AND COALESCE(${meta}->>'applicationSource', 'UNKNOWN') <> 'BOT'
    AND (${visitorId} IS NULL OR (${guestSessionEvidenceSql(meta, at)} AND ${retiredGuestVisitorSql(visitorId)}))`;
}

/** A retained active guest-service profile owns its explicitly associated operations. */
export function unlinkedGuestServiceSql(profileId: Prisma.Sql, environment: PublicEnvironment) {
  return process.env.KT_GUEST_SERVICE_PROFILE_ENABLED === "true" ? Prisma.sql`NOT EXISTS (
    SELECT 1 FROM "GuestServiceProfile" p WHERE p."id" = ${profileId}
      AND p."environment" = ${environment} AND p."expiresAt" > CURRENT_TIMESTAMP
  )` : Prisma.sql`TRUE`;
}

export type GuestSessionOwner = {
  id: string; canonicalVisitorId: string | null;
  firstSeenAt: Date | null; lastSeenAt: Date | null; expiresAtMs: bigint | null;
  hasOperational: boolean;
};

/** One cohort for directory totals and canonical profile reads. To merge
 * a guest session into a currently consented visitor, every operation in the
 * session must carry valid signed-expiry evidence, no account ownership, and
 * exactly one Visitor ID with a current exclusive guest grant. Conflicts
 * remain separate. Expiry is evaluated at recording time, not today. */
export function guestSessionOwnersSql(
  environment: PublicEnvironment,
  scope?: { sessionId: string } | { visitorId: string } | { profileIds: readonly string[] },
) {
  const profileIds = scope && "profileIds" in scope ? [...scope.profileIds] : null;
  const profilePredicate = (meta: Prisma.Sql, visitor: Prisma.Sql) => profileIds?.length
    ? Prisma.sql`(${visitor} IN (${Prisma.join(profileIds)}) OR ${meta}->>'operationalSessionId' IN (${Prisma.join(profileIds)}))`
    : Prisma.sql`FALSE`;
  const candidateSessions = profileIds ? Prisma.sql`
    SELECT s."query"->>'operationalSessionId' FROM "SearchHistory" s
    WHERE ${profilePredicate(Prisma.sql`s."query"`, Prisma.sql`s."visitorId"`)} AND s."query"->>'environment' = ${environment}
    UNION
    SELECT r."metadata"->>'operationalSessionId' FROM "RedirectLog" r
    WHERE ${profilePredicate(Prisma.sql`r."metadata"`, Prisma.sql`r."visitorId"`)} AND r."metadata"->>'environment' = ${environment}
  ` : scope && "visitorId" in scope ? Prisma.sql`
    SELECT s."query"->>'operationalSessionId' FROM "SearchHistory" s
    WHERE s."visitorId" = ${scope.visitorId} AND s."query"->>'environment' = ${environment}
    UNION
    SELECT r."metadata"->>'operationalSessionId' FROM "RedirectLog" r
    WHERE r."visitorId" = ${scope.visitorId} AND r."metadata"->>'environment' = ${environment}
  ` : null;
  const sessionFilter = (meta: Prisma.Sql) => scope && "sessionId" in scope
    ? Prisma.sql`AND ${meta}->>'operationalSessionId' = ${scope.sessionId}`
    : candidateSessions ? Prisma.sql`AND ${meta}->>'operationalSessionId' IN (SELECT id FROM candidate_sessions)` : Prisma.empty;
  const source = (alias: "s" | "r", table: Prisma.Sql, meta: Prisma.Sql) => {
    const at = alias === "s" ? Prisma.sql`s."createdAt"` : Prisma.sql`r."createdAt"`;
    const user = alias === "s" ? Prisma.sql`s."userId"` : Prisma.sql`r."userId"`;
    const visitor = alias === "s" ? Prisma.sql`s."visitorId"` : Prisma.sql`r."visitorId"`;
    const profile = alias === "s" ? Prisma.sql`s."guestServiceProfileId"` : Prisma.sql`r."guestServiceProfileId"`;
    return Prisma.sql`SELECT ${meta}->>'operationalSessionId' AS "sessionId", ${at} AS "createdAt",
      ${user} AS "userId", ${visitor} AS "visitorId",
      CASE WHEN jsonb_typeof(${meta}->'operationalSessionExpiresAtMs') = 'number' THEN ${meta}->>'operationalSessionExpiresAtMs' END AS "expiresAtMs",
      (${guestSessionEvidenceSql(meta, at)} AND COALESCE(${meta}->>'applicationSource', 'UNKNOWN') <> 'BOT') AS "proved",
      (${operationalGuestRowSql(meta, at, user, visitor)} AND ${unlinkedGuestServiceSql(profile, environment)}) AS "operational"
      FROM ${table}
      WHERE ${meta}->>'environment' = ${environment}
        AND ${meta}->>'operationalSessionId' IS NOT NULL
        ${sessionFilter(meta)}`;
  };
  return Prisma.sql`
    ${candidateSessions ? Prisma.sql`WITH candidate_sessions(id) AS MATERIALIZED (${candidateSessions})` : Prisma.empty}
    SELECT grouped."id",
      CASE WHEN grouped."proved" AND NOT grouped."hasAccount" AND grouped."visitorCount" = 1
        AND v."consentStatus" = 'GRANTED' AND v."trackingDisabledAt" IS NULL AND v."currentUserId" IS NULL
        AND ${unlinkedGuestServiceSql(Prisma.sql`v."guestServiceProfileId"`, environment)}
        AND NOT EXISTS (SELECT 1 FROM "VisitorIdentityLink" l WHERE l."visitorId" = v."id")
        THEN v."id" ELSE NULL END AS "canonicalVisitorId",
      grouped."firstSeenAt", grouped."lastSeenAt", grouped."expiresAtMs", grouped."hasOperational"
    FROM (
      SELECT a."sessionId" AS "id",
        MIN(a."createdAt") FILTER (WHERE a."operational") AS "firstSeenAt",
        MAX(a."createdAt") FILTER (WHERE a."operational") AS "lastSeenAt",
        MAX(CASE WHEN a."expiresAtMs" ~ '^[0-9]{13}$' THEN a."expiresAtMs"::bigint ELSE NULL END)
          FILTER (WHERE a."operational") AS "expiresAtMs",
        BOOL_OR(a."operational") AS "hasOperational", BOOL_AND(a."proved") AS "proved",
        BOOL_OR(a."userId" IS NOT NULL) AS "hasAccount", COUNT(DISTINCT a."visitorId") AS "visitorCount",
        MIN(a."visitorId") AS "visitorId"
      FROM (
        ${source("s", Prisma.sql`"SearchHistory" s`, Prisma.sql`s."query"`)}
        UNION ALL
        ${source("r", Prisma.sql`"RedirectLog" r`, Prisma.sql`r."metadata"`)}
      ) a
      WHERE a."sessionId" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND NOT EXISTS (SELECT 1 FROM "Visitor" collision WHERE collision."id" = a."sessionId")
      GROUP BY a."sessionId"
    ) grouped
    LEFT JOIN "Visitor" v ON v."id" = grouped."visitorId"
  `;
}
