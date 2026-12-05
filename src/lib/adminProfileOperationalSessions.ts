import { Prisma } from "@/generated/prisma/client";
import { guestSessionEvidenceSql, guestSessionOwnersSql } from "./adminGuestSessionOwnership";
import type { PublicEnvironment } from "./stagingSafety";
import type { IdentityKind } from "./adminIdentityJourney";

export const PROFILE_SESSION_PREVIEW_LIMIT = 20;

export type ProfileOperationalSession = {
  id: string;
  firstSeenAt: Date;
  lastSeenAt: Date;
  expiresAt: Date;
  searches: number;
  handoffs: number;
};
export type ProfileOperationalSessions = { total: number; sessions: ProfileOperationalSession[] };
export type ProfileOperationalSessionRow = {
  id: string;
  firstSeenAt: Date;
  lastSeenAt: Date;
  expiresAtMs: bigint;
  searches: bigint;
  handoffs: bigint;
  total: bigint;
};

/** Only necessary recorded operations are counted. Never turn an expired
 * session, a withdrawn Visitor, or a device fingerprint into a guest identity.
 * The current consent/ownership predicates are rechecked in the same SQL
 * statement as the history read. Counts are scoped to the selected period. */
export function adminProfileOperationalSessionsSql(
  kind: IdentityKind, id: string, environment: PublicEnvironment,
  window: { gte?: Date; lt?: Date }, serviceProfile = false,
) {
  const source = (search: boolean) => {
    const meta = search ? Prisma.sql`a."query"` : Prisma.sql`a."metadata"`;
    const table = search ? Prisma.sql`"SearchHistory"` : Prisma.sql`"RedirectLog"`;
    const sessionId = Prisma.sql`${meta}->>'operationalSessionId'`;
    const eligibleVisitor = kind === "user"
      ? Prisma.sql`EXISTS (SELECT 1 FROM "Visitor" v WHERE v."id" = a."visitorId"
          AND v."consentStatus" = 'GRANTED' AND v."trackingDisabledAt" IS NULL
          AND v."currentUserId" = ${id}
          AND EXISTS (SELECT 1 FROM "VisitorIdentityLink" l WHERE l."visitorId" = v."id" AND l."userId" = ${id})
          AND NOT EXISTS (SELECT 1 FROM "VisitorIdentityLink" l WHERE l."visitorId" = v."id" AND l."userId" <> ${id}))`
      : Prisma.sql`EXISTS (SELECT 1 FROM "Visitor" v WHERE v."id" = ${id}
          AND v."consentStatus" = 'GRANTED' AND v."trackingDisabledAt" IS NULL
          AND v."currentUserId" IS NULL
          AND NOT EXISTS (SELECT 1 FROM "VisitorIdentityLink" l WHERE l."visitorId" = v."id"))`;
    const owner = serviceProfile ? Prisma.sql`a."userId" IS NULL AND a."guestServiceProfileId" = ${id}
      AND EXISTS (SELECT 1 FROM "GuestServiceProfile" p WHERE p."id" = ${id} AND p."environment" = ${environment} AND p."expiresAt" > CURRENT_TIMESTAMP)` : kind === "user"
      ? Prisma.sql`(a."userId" = ${id} OR (a."userId" IS NULL AND ${eligibleVisitor}))`
      : Prisma.sql`a."userId" IS NULL AND ${eligibleVisitor}
          AND (a."visitorId" = ${id} OR (a."visitorId" IS NULL AND ${sessionId} IN (SELECT "id" FROM matched_guest_sessions)))`;
    const evidence = guestSessionEvidenceSql(meta, Prisma.sql`a."createdAt"`);
    return Prisma.sql`
      SELECT ${sessionId} AS "id", a."createdAt",
        CASE WHEN ${evidence} THEN (${meta}->>'operationalSessionExpiresAtMs')::bigint END AS "expiresAtMs",
        ${search}::boolean AS "search"
      FROM ${table} a
      WHERE ${meta}->>'environment' = ${environment}
        AND COALESCE(${meta}->>'applicationSource', 'UNKNOWN') <> 'BOT'
        AND ${sessionId} ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND ${evidence}
        ${search ? Prisma.sql`AND a."countAsSearch" = TRUE` : Prisma.empty}
        AND (${owner})
        ${window.gte ? Prisma.sql`AND a."createdAt" >= ${window.gte}` : Prisma.empty}
        ${window.lt ? Prisma.sql`AND a."createdAt" < ${window.lt}` : Prisma.empty}
    `;
  };
  return Prisma.sql`
    WITH ${kind === "guest" && !serviceProfile ? Prisma.sql`matched_guest_sessions AS MATERIALIZED (
      SELECT owner."id" FROM (${guestSessionOwnersSql(environment, { visitorId: id })}) owner
      WHERE owner."canonicalVisitorId" = ${id} AND owner."hasOperational"
    ),` : Prisma.empty}
    profile_session_records AS (
      ${source(true)}
      UNION ALL
      ${source(false)}
    ), grouped AS (
      SELECT "id", MIN("createdAt") AS "firstSeenAt", MAX("createdAt") AS "lastSeenAt",
        MAX("expiresAtMs") AS "expiresAtMs",
        COUNT(*) FILTER (WHERE "search") AS "searches",
        COUNT(*) FILTER (WHERE NOT "search") AS "handoffs"
      FROM profile_session_records
      GROUP BY "id"
    )
    SELECT grouped.*, COUNT(*) OVER () AS "total" FROM grouped
    ORDER BY "lastSeenAt" DESC, "id" DESC
    LIMIT ${PROFILE_SESSION_PREVIEW_LIMIT}
  `;
}

export function profileOperationalSessionsFromRows(rows: ProfileOperationalSessionRow[]): ProfileOperationalSessions | null {
  if (!rows.length) return { total: 0, sessions: [] };
  const total = Number(rows[0].total);
  if (!Number.isSafeInteger(total) || total < rows.length || rows.length > PROFILE_SESSION_PREVIEW_LIMIT) return null;
  const sessions: ProfileOperationalSession[] = [];
  for (const row of rows) {
    const searches = Number(row.searches);
    const handoffs = Number(row.handoffs);
    const expiry = Number(row.expiresAtMs);
    if (!Number.isSafeInteger(searches) || searches < 0 || !Number.isSafeInteger(handoffs) || handoffs < 0
      || searches + handoffs < 1 || !Number.isSafeInteger(expiry)
      || !row.firstSeenAt || !row.lastSeenAt || !Number.isFinite(+row.firstSeenAt) || !Number.isFinite(+row.lastSeenAt)
      || +row.lastSeenAt < +row.firstSeenAt || expiry < +row.lastSeenAt
      || Number(row.total) !== total || typeof row.id !== "string") return null;
    sessions.push({ id: row.id, firstSeenAt: row.firstSeenAt, lastSeenAt: row.lastSeenAt,
      expiresAt: new Date(expiry), searches, handoffs });
  }
  return { total, sessions };
}
