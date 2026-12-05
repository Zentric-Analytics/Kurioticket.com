import { Prisma } from "@/generated/prisma/client";
import { operationalGuestRowSql } from "@/lib/adminGuestSessionOwnership";
import type { AdminHandoffCorrelationReason, AdminHandoffScope } from "./adminOperationalReadContract";
import type { PublicEnvironment } from "@/lib/stagingSafety";
import { verifiedHistoricalHotelSnapshotSearchSql } from "./travel/hotelHandoffSnapshotEvidence";
import { verifiedReplacementHandoffSql } from "./historicalHandoffAuthorization";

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

export type HandoffCorrelationEvidence = { searchHistoryId: string | null; conflictingEvidence: boolean; verifiedGuest: boolean };
export type HandoffEvidenceRow = HandoffCorrelationEvidence & { id: string; createdAt: Date };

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
const sameOperationalSession = Prisma.sql`(${sessionEvidence} AND s."query"->>'operationalSessionId' = r."metadata"->>'operationalSessionId')`;
const eligibleVisitor = Prisma.sql`EXISTS (
  SELECT 1 FROM "Visitor" v WHERE v."id" = r."visitorId"
    AND v."consentStatus"::text = 'GRANTED'
    AND v."trackingDisabledAt" IS NULL
)`;
const verifiedResult = Prisma.sql`r."metadata"->'verifiedSearchResult'`;
const verifiedGuest = Prisma.sql`COALESCE(correlation."searchHistoryId" IS NOT NULL AND ${verifiedResult}->>'owner' = 'guest', FALSE)`;
const essentialGuest = Prisma.sql`((${operationalGuestRowSql(Prisma.sql`r."metadata"`, Prisma.sql`r."createdAt"`, Prisma.sql`r."userId"`, Prisma.sql`r."visitorId"`)}) AND (${sessionEvidence} OR (r."visitorId" IS NULL AND ${verifiedGuest})))`;
const operationalRequestId = Prisma.sql`r."metadata"->>'operationalRequestId'`;
const requestUuid = "^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$";
const requestPattern = new RegExp(requestUuid);
const searchPersistenceGraceMs = 120_000;

/** Return only evidence-backed, allowlisted reasons. Older rows may lack details. */
export function handoffCorrelationReason(metadata: Prisma.JsonValue | null, conflictingEvidence: boolean, createdAt: Date): AdminHandoffCorrelationReason {
  if (conflictingEvidence) return "conflicting_evidence";
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return "unknown";
  const { requestId, operationalRequestId, correlationReason } = metadata;
  if (typeof requestId === "string" && requestPattern.test(requestId)
    && typeof operationalRequestId === "string" && requestPattern.test(operationalRequestId)
    && requestId !== operationalRequestId) return "conflicting_evidence";
  switch (correlationReason) {
    case "invalid_result_reference":
    case "expired_result_reference":
    case "identity_mismatch":
    case "conflicting_evidence":
    case "missing_search_reference":
      return correlationReason;
    case "search_persistence_pending": {
      const age = Date.now() - createdAt.getTime();
      return age >= 0 && age < searchPersistenceGraceMs ? "search_persistence_pending" : "search_record_unavailable";
    }
    default:
      return requestId == null && operationalRequestId == null && !Object.hasOwn(metadata, "verifiedSearchResult")
        ? "missing_search_reference" : "unknown";
  }
}

/** The selected offer's search binding was checked when the handoff was made. Match its
 * recorded search binding, even after the original session has expired. */
function verifiedResultSearchSql(): Prisma.Sql {
  const acceptedAt = Prisma.sql`CASE WHEN jsonb_typeof(${verifiedResult}->'acceptedAtMs') = 'number'
      AND ${verifiedResult}->>'acceptedAtMs' ~ '^[0-9]{13}$'
    THEN LEAST(r."createdAt", to_timestamp((${verifiedResult}->>'acceptedAtMs')::double precision / 1000) AT TIME ZONE 'UTC')
    ELSE r."createdAt"
  END`;
  return Prisma.sql`(SELECT s."id" FROM "SearchHistory" s
      WHERE (${verifiedResult}->'version' = '1'::jsonb
        OR ${verifiedReplacementHandoffSql(Prisma.sql`r."metadata"`, Prisma.sql`r."createdAt"`, Prisma.sql`r."type"::text`)})
        AND COALESCE(r."metadata"->>'correlationReason' NOT IN ('identity_mismatch', 'conflicting_evidence'), TRUE)
        AND ${operationalRequestId} ~ ${requestUuid}
        AND s."requestId" = ${operationalRequestId}
        AND (r."metadata"->>'requestId' IS NULL OR s."requestId" = r."metadata"->>'requestId')
        AND ${verifiedResult}->>'bindingId' ~ ${sessionUuid.source}
        AND s."query"->>'handoffBindingId' = ${verifiedResult}->>'bindingId'
        AND s."query"->>'environment' = r."metadata"->>'environment'
        AND s."type"::text = r."type"::text
        AND (s."visitorId" IS NULL OR r."visitorId" IS NULL OR s."visitorId" = r."visitorId" OR EXISTS (
          SELECT 1 FROM "Visitor" prior_visitor WHERE prior_visitor."id" = s."visitorId"
            AND prior_visitor."consentStatus"::text = 'WITHDRAWN'
            AND prior_visitor."trackingDisabledAt" <= ${acceptedAt}
        ))
        AND CASE ${verifiedResult}->>'owner'
          WHEN 'registered' THEN s."userId" IS NOT NULL AND s."userId" = r."userId"
          WHEN 'guest' THEN s."userId" IS NULL AND r."userId" IS NULL
          WHEN 'guest-to-registered' THEN s."userId" IS NULL AND r."userId" IS NOT NULL
          ELSE FALSE
        END)`;
}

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
    SELECT CASE WHEN conflicting_event."redirectLogId" IS NULL THEN verified_search."searchHistoryId" END AS "searchHistoryId",
      (conflicting_event."redirectLogId" IS NOT NULL) AS "conflictingEvidence"
    FROM (SELECT CASE WHEN ${verifiedResult} IS NOT NULL THEN ${verifiedResultSearchSql()} ELSE COALESCE(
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
    ) END AS "searchHistoryId") verified_search
    LEFT JOIN "JourneyEvent" conflicting_event
      ON conflicting_event."redirectLogId" = r."id" AND conflicting_event."type" = 'PROVIDER_HANDOFF_STARTED'
      AND conflicting_event."searchHistoryId" <> verified_search."searchHistoryId"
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

  return Prisma.sql`SELECT r."id", r."createdAt", correlation."searchHistoryId", correlation."conflictingEvidence", ${verifiedGuest} AS "verifiedGuest"
    FROM "RedirectLog" r ${verifiedHandoffSearchJoin()}
    WHERE ${Prisma.join(clauses, " AND ")}
    ORDER BY r."createdAt" DESC, r."id" DESC
    LIMIT ${limit + 1}`;
}

export function handoffEvidenceDetailSql(id: string, environment: PublicEnvironment): Prisma.Sql {
  return Prisma.sql`SELECT correlation."searchHistoryId", correlation."conflictingEvidence", ${verifiedGuest} AS "verifiedGuest"
    FROM "RedirectLog" r ${verifiedHandoffSearchJoin()}
    WHERE r."id" = ${id} AND r."metadata"->>'environment' = ${environment}
    LIMIT 1`;
}

/** Search Details receives redirect facts only, including Essential activity. */
export function handoffEvidenceForSearchSql(
  search: { id: string; requestId: string | null; operationalHotelSnapshotId?: string | null; packageParent?: boolean },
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
  if (search.packageParent) {
    return Prisma.sql`SELECT r."id", r."createdAt", r."provider", r."route", r."price", r."currency",
        child."query"->'packageComponent'->>'stage' AS "packageStage"
      FROM "RedirectLog" r ${verifiedHandoffSearchJoin()}
      JOIN "SearchHistory" child ON child."id" = correlation."searchHistoryId"
      WHERE r."metadata"->>'environment' = ${environment}
        AND child."query"->>'environment' = ${environment}
        AND child."countAsSearch" = FALSE
        AND child."query"->'packageComponent'->>'parentSearchHistoryId' = ${search.id}
        AND child."query"->'packageComponent'->>'parentRequestId' = ${search.requestId}
        AND child."type"::text = upper(child."query"->'packageComponent'->>'stage')
        ${forward}
      ORDER BY r."createdAt", r."id"
      LIMIT ${limit + 1}`;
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
 * same repeatable-read transaction. Only include canonical evidence for
 * optional events that have already passed current-consent and owner checks. */
export function handoffEvidenceForActivitySql(ids: string[], environment: PublicEnvironment, includeCanonical = false): Prisma.Sql {
  return Prisma.sql`SELECT r."id", correlation."searchHistoryId"
    FROM "RedirectLog" r ${verifiedHandoffSearchJoin(includeCanonical)}
    WHERE r."metadata"->>'environment' = ${environment}
      AND r."id" IN (${Prisma.join(ids)})`;
}
