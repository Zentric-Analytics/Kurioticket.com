import { Prisma } from "@/generated/prisma/client";
import type { AdminHandoffScope } from "./adminOperationalReadContract";
import type { PublicEnvironment } from "@/lib/stagingSafety";
import { verifiedHistoricalHotelSnapshotSearchSql } from "./travel/hotelHandoffSnapshotEvidence";

/**
 * A server-issued operational search session is evidence of a guest, even
 * without optional analytics consent. Do not treat arbitrary metadata as one.
 * The same UUIDv4 test is used by the Users operational guest directory.
 */
const sessionUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export function handoffOperationalSessionId(metadata: Prisma.JsonValue | null): string | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null;
  const value = (metadata as Record<string, unknown>).operationalSessionId;
  return typeof value === "string" && sessionUuid.test(value) ? value : null;
}

export type HandoffEvidenceRow = { id: string; createdAt: Date; searchHistoryId: string | null };

export type HandoffAttributionGroup = {
  provider: string;
  type: NonNullable<AdminHandoffScope["product"]>;
  sourcePage: string;
  total: bigint;
  linkedToSearch: bigint;
};

const sessionEvidence = Prisma.sql`COALESCE(
  r."metadata"->>'operationalSessionId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',
  FALSE
)`;
const essentialGuest = Prisma.sql`(r."visitorId" IS NULL AND ${sessionEvidence})`;
const sameOperationalSession = Prisma.sql`(${sessionEvidence} AND s."query"->>'operationalSessionId' = r."metadata"->>'operationalSessionId')`;
const eligibleVisitor = Prisma.sql`EXISTS (
  SELECT 1 FROM "Visitor" v WHERE v."id" = r."visitorId"
    AND v."consentStatus"::text = 'GRANTED'
    AND v."trackingDisabledAt" IS NULL
)`;

/**
 * Resolve at most one search per redirect. A verified operational reference
 * can stand on its own. A consented event can also verify the original guest
 * search after an exclusive sign-in, subject to its recorded request and owner.
 * The staging hotel fallback uses the signed interval only to validate the
 * unique snapshot association, never to choose a nearby search.
 */
export function verifiedHandoffSearchJoin(includeCanonical = true): Prisma.Sql {
  // JourneyEvent.redirectLogId and SearchHistory.requestId are unique, so
  // scalar lookups cannot multiply the redirect counted by the report.
  return Prisma.sql`LEFT JOIN LATERAL (
    SELECT verified_search."searchHistoryId"
    FROM (SELECT COALESCE(
      ${includeCanonical ? Prisma.sql`(SELECT s."id" FROM "JourneyEvent" e
        JOIN "SearchHistory" s ON s."id" = e."searchHistoryId"
        JOIN "SearchJourney" j ON j."id" = e."journeyId"
        WHERE e."redirectLogId" = r."id"
          AND r."metadata"->>'operationalHotelSnapshotId' IS NULL
          AND r."metadata"->>'operationalRequestId' IS NULL
          AND e."type" = 'PROVIDER_HANDOFF_STARTED'
          AND ${eligibleVisitor}
          AND j."visitorId" = r."visitorId" AND s."visitorId" = r."visitorId"
          AND s."query"->>'environment' = r."metadata"->>'environment'
          AND (e."metadata"->>'environment' IS NULL OR e."metadata"->>'environment' = r."metadata"->>'environment')
          AND s."type"::text = r."type"::text AND (e."product" IS NULL OR e."product" = s."type")
          AND (e."provider" IS NULL OR e."provider" = r."provider")
          AND r."metadata"->>'requestId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
          AND s."requestId" = r."metadata"->>'requestId'
          AND (s."userId" IS NOT DISTINCT FROM r."userId" OR (
            s."userId" IS NULL AND r."userId" IS NOT NULL
            AND (r."metadata"->>'operationalSessionId' IS NULL OR
              (s."query"->>'operationalSessionId') IS DISTINCT FROM (r."metadata"->>'operationalSessionId'))
            AND EXISTS (SELECT 1 FROM "Visitor" v WHERE v."id" = r."visitorId" AND v."currentUserId" = r."userId")
            AND EXISTS (SELECT 1 FROM "VisitorIdentityLink" l WHERE l."visitorId" = r."visitorId" AND l."userId" = r."userId")
            AND NOT EXISTS (SELECT 1 FROM "VisitorIdentityLink" l WHERE l."visitorId" = r."visitorId" AND l."userId" <> r."userId")
          )))` : Prisma.sql`NULL::text`},
      (SELECT s."id" FROM "SearchHistory" s
        WHERE r."metadata"->>'operationalRequestId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
          AND s."requestId" = r."metadata"->>'operationalRequestId'
          AND (r."metadata"->>'requestId' IS NULL OR s."requestId" = r."metadata"->>'requestId')
          AND s."query"->>'environment' = r."metadata"->>'environment'
          AND s."type"::text = r."type"::text
          AND s."userId" IS NOT DISTINCT FROM r."userId"
          AND ${sameOperationalSession}
          AND (s."visitorId" IS NOT DISTINCT FROM r."visitorId" OR (
            r."userId" IS NOT NULL AND (s."visitorId" IS NULL OR r."visitorId" IS NULL)
          ))
          AND (r."metadata"->>'operationalHotelSnapshotId' IS NULL OR (
            r."type"::text = 'HOTEL' AND r."provider" = 'KAYAK sandbox'
            AND s."query"->>'operationalHotelSnapshotId' = r."metadata"->>'operationalHotelSnapshotId'
            AND r."metadata"->>'resultId' ~ '^kayak-sandbox:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}:[^[:space:]]+$'
            AND split_part(r."metadata"->>'resultId', ':', 2) = r."metadata"->>'operationalHotelSnapshotId'
          ))
        LIMIT 1),
      (SELECT s."id" FROM "SearchHistory" s
        WHERE r."metadata"->>'operationalHotelSnapshotId' IS NULL
          AND r."metadata"->>'operationalRequestId' IS NULL
          AND r."metadata"->>'requestId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
          AND s."requestId" = r."metadata"->>'requestId'
          AND s."query"->>'environment' = r."metadata"->>'environment'
          AND s."type"::text = r."type"::text
          AND s."userId" IS NOT DISTINCT FROM r."userId"
          AND s."visitorId" IS NOT DISTINCT FROM r."visitorId"
          AND (
            ${eligibleVisitor}
            OR ${sameOperationalSession}
            OR (r."userId" IS NOT NULL AND r."metadata"->>'operationalSessionId' IS NULL AND s."query"->>'operationalSessionId' IS NULL)
          )
          AND (r."userId" IS NOT NULL OR r."visitorId" IS NULL OR ${eligibleVisitor})
          ${includeCanonical ? Prisma.empty : Prisma.sql`AND ${sameOperationalSession}`}
        LIMIT 1),
      ${verifiedHistoricalHotelSnapshotSearchSql()}
    ) AS "searchHistoryId") verified_search
    ${includeCanonical ? Prisma.sql`WHERE NOT EXISTS (
      SELECT 1 FROM "JourneyEvent" e
      WHERE e."redirectLogId" = r."id" AND e."type" = 'PROVIDER_HANDOFF_STARTED'
        AND e."searchHistoryId" IS NOT NULL AND e."searchHistoryId" <> verified_search."searchHistoryId"
    )` : Prisma.empty}
  ) correlation ON TRUE`;
}

function handoffScopeConditions(scope: Pick<AdminHandoffScope, "environment" | "product" | "provider" | "from" | "to">) {
  const clauses: Prisma.Sql[] = [Prisma.sql`r."metadata"->>'environment' = ${scope.environment}`];
  if (scope.product) clauses.push(Prisma.sql`r."type"::text = ${scope.product}`);
  if (scope.provider) clauses.push(Prisma.sql`lower(r."provider") = lower(${scope.provider})`);
  if (scope.from) clauses.push(Prisma.sql`r."createdAt" >= ${new Date(scope.from)}`);
  if (scope.to) clauses.push(Prisma.sql`r."createdAt" < ${new Date(scope.to)}`);
  return clauses;
}

/** Classify each redirect through the same resolver and date scope as the list. */
export function handoffAttributionGroupsSql(scope: Pick<AdminHandoffScope, "environment" | "product" | "provider" | "from" | "to">): Prisma.Sql {
  return Prisma.sql`SELECT r."provider", r."type"::text AS "type", r."sourcePage",
      count(*) AS "total", count(correlation."searchHistoryId") AS "linkedToSearch"
    FROM "RedirectLog" r ${verifiedHandoffSearchJoin()}
    WHERE ${Prisma.join(handoffScopeConditions(scope), " AND ")}
    GROUP BY r."provider", r."type", r."sourcePage"`;
}

/** Consistent scope, identity and correlation filters BEFORE keyset paging. */
export function handoffEvidenceListSql(scope: AdminHandoffScope, cursor: { at: string; id: string } | null, limit: number): Prisma.Sql {
  const clauses = handoffScopeConditions(scope);
  if (scope.sourcePage) {
    const paths = [scope.sourcePage, ...(scope.sourcePage.slice(1).includes("/") ? [] : [scope.sourcePage.slice(1)])];
    clauses.push(Prisma.sql`(${Prisma.join(paths.map(path => Prisma.sql`(
      r."sourcePage" = ${path}
      OR starts_with(r."sourcePage", ${path + "?"})
      OR starts_with(r."sourcePage", ${path + "#"})
    )`), " OR ")})`);
  }
  if (scope.identity === "registered" && scope.userId && !scope.visitorId) {
    // Preserve pre-registration records only for exclusively linked visitors.
    clauses.push(Prisma.sql`(
      r."userId" = ${scope.userId}
      OR (r."userId" IS NULL AND EXISTS (
        SELECT 1 FROM "Visitor" v WHERE v."id" = r."visitorId"
          AND v."currentUserId" = ${scope.userId}
          AND v."consentStatus"::text = 'GRANTED'
          AND v."trackingDisabledAt" IS NULL
          AND EXISTS (SELECT 1 FROM "VisitorIdentityLink" l
            WHERE l."visitorId" = v."id" AND l."userId" = ${scope.userId})
          AND NOT EXISTS (SELECT 1 FROM "VisitorIdentityLink" l
            WHERE l."visitorId" = v."id" AND l."userId" <> ${scope.userId})
      ))
    )`);
  } else {
    if (scope.identity === "registered") clauses.push(Prisma.sql`r."userId" IS NOT NULL`);
    if (scope.identity === "guest") clauses.push(Prisma.sql`r."userId" IS NULL AND (${eligibleVisitor} OR ${essentialGuest})`);
    if (scope.identity === "unattributed") clauses.push(Prisma.sql`r."userId" IS NULL
      AND NOT (${eligibleVisitor}) AND NOT ${essentialGuest}`);
    if (scope.userId) clauses.push(Prisma.sql`r."userId" = ${scope.userId}`);
    if (scope.visitorId) clauses.push(Prisma.sql`r."visitorId" = ${scope.visitorId} AND ${eligibleVisitor}`);
  }
  if (scope.correlation === "exact") clauses.push(Prisma.sql`correlation."searchHistoryId" IS NOT NULL`);
  if (scope.correlation === "unavailable") clauses.push(Prisma.sql`correlation."searchHistoryId" IS NULL`);
  if (cursor) clauses.push(Prisma.sql`(
    r."createdAt" < ${new Date(cursor.at)}
    OR (r."createdAt" = ${new Date(cursor.at)} AND r."id" < ${cursor.id})
  )`);

  return Prisma.sql`SELECT r."id", r."createdAt", correlation."searchHistoryId"
    FROM "RedirectLog" r ${verifiedHandoffSearchJoin()}
    WHERE ${Prisma.join(clauses, " AND ")}
    ORDER BY r."createdAt" DESC, r."id" DESC
    LIMIT ${limit + 1}`;
}

export function handoffEvidenceDetailSql(id: string, environment: PublicEnvironment): Prisma.Sql {
  return Prisma.sql`SELECT correlation."searchHistoryId"
    FROM "RedirectLog" r ${verifiedHandoffSearchJoin()}
    WHERE r."id" = ${id} AND r."metadata"->>'environment' = ${environment}
    LIMIT 1`;
}

/** Search Details receives redirect facts only, including Essential activity. */
export function handoffEvidenceForSearchSql(
  search: { id: string; requestId: string | null; operationalHotelSnapshotId?: string | null },
  environment: PublicEnvironment,
  cursor: { at: string; id: string | null; includeAt?: boolean } | null,
  limit: number,
): Prisma.Sql {
  let forward = Prisma.empty;
  if (cursor) {
    const at = new Date(cursor.at);
    forward = cursor.id !== null ? Prisma.sql`AND (r."createdAt", r."id") > (${at}, ${cursor.id})`
      : cursor.includeAt ? Prisma.sql`AND r."createdAt" >= ${at}` : Prisma.sql`AND r."createdAt" > ${at}`;
  }
  return Prisma.sql`SELECT r."id", r."createdAt", r."provider", r."route", r."price", r."currency"
    FROM "RedirectLog" r ${verifiedHandoffSearchJoin()}
    WHERE r."metadata"->>'environment' = ${environment}
      AND (
        r."id" IN (SELECT e."redirectLogId" FROM "JourneyEvent" e WHERE e."searchHistoryId" = ${search.id})
        ${search.requestId ? Prisma.sql`OR r."metadata"->>'operationalRequestId' = ${search.requestId}
          OR r."metadata"->>'requestId' = ${search.requestId}` : Prisma.empty}
        ${search.operationalHotelSnapshotId ? Prisma.sql`OR r."metadata"->>'operationalHotelSnapshotId' = ${search.operationalHotelSnapshotId}` : Prisma.empty}
      )
      AND correlation."searchHistoryId" = ${search.id}
      ${forward}
    ORDER BY r."createdAt", r."id"
    LIMIT ${limit + 1}`;
}

/** IDs originate from the already authorized, filtered activity read in the
 * same repeatable-read transaction. Exclude historical canonical journey
 * evidence here: optional events have their own current-consent checks.
 * A direct operational match does not grant access to a visitor journey. */
export function handoffEvidenceForActivitySql(ids: string[], environment: PublicEnvironment): Prisma.Sql {
  return Prisma.sql`SELECT r."id", correlation."searchHistoryId"
    FROM "RedirectLog" r ${verifiedHandoffSearchJoin(false)}
    WHERE r."metadata"->>'environment' = ${environment}
      AND r."id" IN (${Prisma.join(ids)})`;
}
