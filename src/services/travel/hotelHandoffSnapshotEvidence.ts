import { Prisma } from "@/generated/prisma/client";
import type { OperationalSessionReference } from "@/lib/operationalSearchSession";
import { getOptionalPrisma } from "@/lib/prisma";

const uuidV4 = "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const requestUuid = "^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$";

type SnapshotEvidence = {
  snapshot: Prisma.Sql;
  session: Prisma.Sql;
  expiryMillis: Prisma.Sql;
  handoffAt: Prisma.Sql;
  user: Prisma.Sql;
  visitor: Prisma.Sql;
};

/** Prove membership using the exact server-generated snapshot. The signed
 * interval is an expiry check and bounds the lookup on SearchHistory.createdAt.
 * A search written after the handoff can still belong to the interval. */
function matchingHotelSnapshotSearch(evidence: SnapshotEvidence): Prisma.Sql {
  const { snapshot, session, expiryMillis, handoffAt, user, visitor } = evidence;
  const expires = Prisma.sql`(to_timestamp((${expiryMillis} #>> '{}')::double precision / 1000) AT TIME ZONE 'UTC')`;
  const starts = Prisma.sql`(${expires} - INTERVAL '30 minutes')`;
  return Prisma.sql`SELECT min(s."id") AS "searchHistoryId", min(s."requestId") AS "requestId"
    FROM "SearchHistory" s
    WHERE s."query"->>'environment' = 'staging'
      AND s."query"->>'operationalHotelSnapshotId' = ${snapshot}
      AND s."createdAt" >= ${starts} AND s."createdAt" < ${expires}
      AND ${handoffAt} >= ${starts} AND ${handoffAt} < ${expires}
    HAVING count(*) = 1 AND bool_and(
      s."type" = 'HOTEL' AND s."resultCount" > 0 AND s."requestId" ~ ${requestUuid}
      AND s."query"->>'operationalSessionId' = ${session}
      AND s."query"->'operationalSessionExpiresAtMs' = ${expiryMillis}
      AND s."userId" IS NOT DISTINCT FROM ${user}
      AND CASE WHEN ${user} IS NULL THEN
        s."visitorId" IS NOT DISTINCT FROM ${visitor}
        AND (s."query"->>'operationalHotelSnapshotOwner' = 'guest' OR (
          s."query"->>'operationalHotelSnapshotOwner' IS NULL
          AND s."visitorId" IS NULL AND s."query"->'guestAccess'->>'version' = '1'
        ))
      ELSE (s."query"->>'operationalHotelSnapshotOwner' IS NULL OR s."query"->>'operationalHotelSnapshotOwner' = 'registered')
        AND (s."visitorId" IS NULL OR ${visitor} IS NULL OR s."visitorId" = ${visitor})
      END
    )`;
}

/** Shared Admin fallback for a persisted handoff with absent request fields.
 * Both markers were assigned server-side. A recorded conflicting request,
 * ambiguous snapshot, stale session or identity mismatch must stay unlinked. */
export function verifiedHistoricalHotelSnapshotSearchSql(): Prisma.Sql {
  const metadata = Prisma.sql`r."metadata"`;
  const session = Prisma.sql`${metadata}->>'operationalSessionId'`;
  const snapshot = Prisma.sql`${metadata}->>'operationalHotelSnapshotId'`;
  const expiryMillis = Prisma.sql`${metadata}->'operationalSessionExpiresAtMs'`;
  const matching = matchingHotelSnapshotSearch({
    snapshot, session, expiryMillis, handoffAt: Prisma.sql`r."createdAt"`,
    user: Prisma.sql`r."userId"`, visitor: Prisma.sql`r."visitorId"`,
  });
  return Prisma.sql`CASE WHEN ${metadata}->>'environment' = 'staging'
      AND r."type" = 'HOTEL' AND r."provider" = 'KAYAK sandbox'
      AND r."userType" = CASE WHEN r."userId" IS NULL THEN 'guest' ELSE 'user' END
      AND ${metadata}->>'requestId' IS NULL AND ${metadata}->>'operationalRequestId' IS NULL
      AND ${session} ~ ${`^${uuidV4}$`}
      AND ${snapshot} = split_part(${metadata}->>'resultId', ':', 2)
      AND ${metadata}->>'resultId' ~ ${`^kayak-sandbox:${uuidV4}:[^[:space:]]+$`}
      AND jsonb_typeof(${expiryMillis}) = 'number'
      AND ${metadata}->>'operationalSessionExpiresAtMs' ~ '^[0-9]{13}$'
    THEN (SELECT verified."searchHistoryId" FROM (${matching}) verified) END`;
}

/** Recover the original request at recording time if the private cache is
 * unavailable and history is already committed. Admin can use the same proof
 * later when the asynchronous search write completes. */
export async function resolveRecordedHotelSnapshotRequest(
  snapshot: string, session: OperationalSessionReference, userId: string | null, visitorId: string | null,
  db = getOptionalPrisma(),
): Promise<string | undefined> {
  const at = new Date();
  if (!db || session.environment !== "staging" || session.expiresAt.getTime() <= at.getTime()) return undefined;
  const matching = matchingHotelSnapshotSearch({
    snapshot: Prisma.sql`${snapshot}::text`, session: Prisma.sql`${session.id}::text`,
    expiryMillis: Prisma.sql`to_jsonb(${session.expiresAt.getTime()}::bigint)`, handoffAt: Prisma.sql`${at}::timestamp`,
    user: Prisma.sql`${userId}::text`, visitor: Prisma.sql`${visitorId}::text`,
  });
  try {
    const [search] = await db.$transaction(async tx => {
      await tx.$executeRaw`SET LOCAL statement_timeout = '750ms'`;
      return tx.$queryRaw<{ requestId: string }[]>(matching);
    }, { maxWait: 500, timeout: 1000 });
    return search?.requestId;
  } catch {
    return undefined;
  }
}
