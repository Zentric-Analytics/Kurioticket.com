import { Prisma } from "@/generated/prisma/client";
import { candidateGuestHandoffSessionSql, verifiedGuestHandoffOriginJoin } from "@/services/adminHandoffEvidence";
import { guestSessionEvidenceSql, operationalGuestRowSql } from "./adminGuestSessionEvidence";
import type { PublicEnvironment } from "./stagingSafety";
import { retainedCanonicalGuestSql, retainedCanonicalHandoffSql } from "./adminCanonicalGuest";

export { guestOperationalIdPattern, guestSessionEvidenceSql, hasRecordedGuestSessionEvidence, operationalGuestRowSql, retiredGuestVisitorSql } from "./adminGuestSessionEvidence";

export type GuestSessionOwner = {
  id: string; /** Canonical guest profile, or legacy consented Visitor ID. */ canonicalVisitorId: string | null;
  firstSeenAt: Date | null; lastSeenAt: Date | null; expiresAtMs: bigint | null;
  hasOperational: boolean;
};

/** One cohort for directory totals and canonical profile reads. To merge
 * a guest session into a currently consented visitor, every operation in the
 * session must carry valid signed-expiry evidence, no account ownership, and
 * exactly one Visitor ID with a current exclusive guest grant. Conflicts
 * remain separate. Expiry is evaluated at recording time, not today. An exact
 * handoff with its own recorded origin keeps that operational history separate. */
export function guestSessionOwnersSql(
  environment: PublicEnvironment,
  scope?: { sessionId: string } | { visitorId: string } | { profileIds: readonly string[] },
) {
  const profileIds = scope && "profileIds" in scope ? [...scope.profileIds] : null;
  const profilePredicate = (meta: Prisma.Sql, visitor: Prisma.Sql, guest: Prisma.Sql) => profileIds?.length
    ? Prisma.sql`(${visitor} IN (${Prisma.join(profileIds)}) OR ${meta}->>'operationalSessionId' IN (${Prisma.join(profileIds)})
      OR ${guest} IN (${Prisma.join(profileIds)}) OR EXISTS (
        SELECT 1 FROM "Visitor" pv WHERE pv."id" = ${visitor} AND pv."guestIdentityId" IN (${Prisma.join(profileIds)})
      ))`
    : Prisma.sql`FALSE`;
  const candidateSessions = profileIds ? Prisma.sql`
    SELECT s."query"->>'operationalSessionId' FROM "SearchHistory" s
    WHERE ${profilePredicate(Prisma.sql`s."query"`, Prisma.sql`s."visitorId"`, Prisma.sql`s."guestIdentityId"`)} AND s."query"->>'environment' = ${environment}
    UNION
    SELECT r."metadata"->>'operationalSessionId' FROM "RedirectLog" r
    WHERE ${profilePredicate(Prisma.sql`r."metadata"`, Prisma.sql`r."visitorId"`, Prisma.sql`r."guestIdentityId"`)} AND r."metadata"->>'environment' = ${environment}
  ` : scope && "visitorId" in scope ? Prisma.sql`
    SELECT s."query"->>'operationalSessionId' FROM "SearchHistory" s
    WHERE s."visitorId" = ${scope.visitorId} AND s."query"->>'environment' = ${environment}
    UNION
    SELECT r."metadata"->>'operationalSessionId' FROM "RedirectLog" r
    WHERE r."visitorId" = ${scope.visitorId} AND r."metadata"->>'environment' = ${environment}
  ` : null;
  const sessionFilter = (sessionId: Prisma.Sql) => scope && "sessionId" in scope
    ? Prisma.sql`AND ${sessionId} = ${scope.sessionId}`
    : candidateSessions ? Prisma.sql`AND ${sessionId} IN (SELECT id FROM candidate_sessions)` : Prisma.empty;
  // Retain observed-session proof and also look up exact handoffs whose
  // originating search belongs to the scoped session, even without its cookie.
  const handoffCandidates = scope && "sessionId" in scope
    ? candidateGuestHandoffSessionSql([scope.sessionId], environment)
    : candidateSessions ? candidateGuestHandoffSessionSql(Prisma.sql`SELECT id FROM candidate_sessions`, environment) : null;
  const source = (alias: "s" | "r", table: Prisma.Sql, meta: Prisma.Sql) => {
    const at = alias === "s" ? Prisma.sql`s."createdAt"` : Prisma.sql`r."createdAt"`;
    const user = alias === "s" ? Prisma.sql`s."userId"` : Prisma.sql`r."userId"`;
    const visitor = alias === "s" ? Prisma.sql`s."visitorId"` : Prisma.sql`r."visitorId"`;
    const observed = Prisma.sql`${meta}->>'operationalSessionId'`;
    const useOrigin = alias === "r";
    const origin = useOrigin ? Prisma.sql`correlation."originatingGuestSessionId"` : Prisma.sql`NULL::text`;
    const sessionId = useOrigin ? Prisma.sql`owner_fact."sessionId"` : observed;
    const observedInSession = useOrigin ? Prisma.sql`owner_fact."observed"` : Prisma.sql`TRUE`;
    const history = useOrigin ? Prisma.sql`owner_fact."history"` : Prisma.sql`TRUE`;
    const directGuest = useOrigin ? retainedCanonicalHandoffSql(environment) : retainedCanonicalGuestSql(Prisma.sql`s."guestIdentityId"`, environment);
    // The direct link is server-written and independent of optional consent.
    // Only historical rows (not the extra observed-session proof row) count.
    const profile = Prisma.sql`CASE WHEN ${history} AND ${user} IS NULL THEN ${directGuest} END`;
    const firstAt = useOrigin ? Prisma.sql`LEAST(${at}, correlation."originSearchAt")` : at;
    const observedExpiry = Prisma.sql`CASE WHEN ${observedInSession} AND jsonb_typeof(${meta}->'operationalSessionExpiresAtMs') = 'number'
      AND ${meta}->>'operationalSessionExpiresAtMs' ~ '^[0-9]{13}$'
      THEN ${meta}->>'operationalSessionExpiresAtMs' END`;
    const expiry = useOrigin ? Prisma.sql`GREATEST(${observedExpiry}, correlation."originSearchExpiry")` : observedExpiry;
    return Prisma.sql`SELECT ${sessionId} AS "sessionId", ${at} AS "createdAt", ${firstAt} AS "firstAt",
      ${user} AS "userId", CASE WHEN ${observedInSession} THEN ${visitor} END AS "visitorId",
      ${expiry} AS "expiresAtMs",
      CASE WHEN ${observedInSession} THEN (${guestSessionEvidenceSql(meta, at)} AND COALESCE(${meta}->>'applicationSource', 'UNKNOWN') <> 'BOT') END AS "proved",
      (${history} AND ${profile} IS NULL AND (${origin} IS NOT NULL OR (${operationalGuestRowSql(meta, at, user, visitor)}))) AS "operational",
      ${profile} AS "profileId", ${history} AS "history",
      (${history} AND ${origin} IS NOT NULL) AS "hasOriginHandoff"
      FROM ${table} ${useOrigin ? Prisma.sql`${verifiedGuestHandoffOriginJoin()}
        CROSS JOIN LATERAL (
          SELECT COALESCE(${origin}, ${observed}) AS "sessionId", NOT correlation."suppressObservedGuest" AS "history",
            (${origin} IS NULL OR ${origin} = ${observed}) AS "observed"
          UNION ALL
          -- Keep proof/consent cohort evidence under the actually observed ID.
          -- An origin-only relationship never carries the replacement expiry.
          SELECT ${observed}, FALSE, TRUE WHERE ${origin} IS NOT NULL AND ${origin} IS DISTINCT FROM ${observed}
        ) owner_fact` : Prisma.empty}
      WHERE ${meta}->>'environment' = ${environment}
        AND ${sessionId} IS NOT NULL
        ${useOrigin && handoffCandidates ? Prisma.sql`AND ${handoffCandidates}` : Prisma.empty}
        ${sessionFilter(sessionId)}`;
  };
  return Prisma.sql`
    ${candidateSessions ? Prisma.sql`WITH candidate_sessions(id) AS MATERIALIZED (${candidateSessions})` : Prisma.empty}
    SELECT grouped."id",
      CASE WHEN NOT grouped."hasAccount" AND grouped."allProfiled" AND grouped."profileCount" = 1
        THEN grouped."profileId"
        WHEN grouped."proved" AND NOT grouped."hasOriginHandoff" AND NOT grouped."hasAccount" AND grouped."visitorCount" = 1
        AND (grouped."profileCount" = 0 OR (grouped."profileCount" = 1 AND grouped."profileId" = ${retainedCanonicalGuestSql(Prisma.sql`v."guestIdentityId"`, environment)}))
        AND v."consentStatus" = 'GRANTED' AND v."trackingDisabledAt" IS NULL AND v."currentUserId" IS NULL
        AND NOT EXISTS (SELECT 1 FROM "VisitorIdentityLink" l WHERE l."visitorId" = v."id")
        THEN COALESCE(${retainedCanonicalGuestSql(Prisma.sql`v."guestIdentityId"`, environment)}, v."id") ELSE NULL END AS "canonicalVisitorId",
      grouped."firstSeenAt", grouped."lastSeenAt", grouped."expiresAtMs", grouped."hasOperational"
    FROM (
      SELECT a."sessionId" AS "id",
        MIN(a."firstAt") FILTER (WHERE a."operational") AS "firstSeenAt",
        MAX(a."createdAt") FILTER (WHERE a."operational") AS "lastSeenAt",
        MAX(CASE WHEN a."expiresAtMs" ~ '^[0-9]{13}$' THEN a."expiresAtMs"::bigint ELSE NULL END)
          FILTER (WHERE a."operational") AS "expiresAtMs",
        BOOL_OR(a."operational") AS "hasOperational", BOOL_AND(a."proved") AS "proved",
        BOOL_OR(a."hasOriginHandoff") AS "hasOriginHandoff",
        BOOL_AND(a."profileId" IS NOT NULL) FILTER (WHERE a."history") AS "allProfiled",
        COUNT(DISTINCT a."profileId") AS "profileCount", MIN(a."profileId") AS "profileId",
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
