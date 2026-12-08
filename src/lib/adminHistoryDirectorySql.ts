import { Prisma } from "@/generated/prisma/client";
import { activityWindow } from "./adminIdentityActivity";
import { deviceHistoryWindow } from "./adminDeviceHistory";
import { accountDevicePlatformPredicate, guestAccessRecordsSql } from "./adminGuestAccessSql";
import { pageHistoryPlatformValues, pageHistoryTransport, parsePageHistoryQuery } from "./adminPageHistory";
import { pageViewCatalog, type PageViewKey } from "./pageViewCatalog";
import { customerPageVisibilitySql, eligibleCustomerPageVisitorsSql } from "./adminCustomerPageHistorySql";
import { HISTORY_DIRECTORY_PAGE_SIZE, type HistoryDirectoryQuery, type HistorySection } from "./adminHistoryDirectory";
import type { PublicEnvironment } from "./stagingSafety";

function datePredicate(column: Prisma.Sql, window: { gte?: Date; lt?: Date; lte?: Date }) {
  return Prisma.sql`TRUE
    ${window.gte ? Prisma.sql`AND ${column} >= ${window.gte}` : Prisma.empty}
    ${window.lt ? Prisma.sql`AND ${column} < ${window.lt}` : Prisma.empty}
    ${window.lte ? Prisma.sql`AND ${column} <= ${window.lte}` : Prisma.empty}`;
}

/** Group the same retained records used by each detail reader. Never derive
 * authenticated sessions from guest access evidence or use live presence as history. */
export function historyDirectorySql(section: HistorySection, query: HistoryDirectoryQuery, environment: PublicEnvironment, now: Date, timeZone = "UTC") {
  if (!Number.isSafeInteger(query.page) || query.page < 1 || query.page > 1_000_000) throw new Error("Invalid history directory page");
  let source: Prisma.Sql;
  if (section === "devices") {
    const accessAt = Prisma.sql`GREATEST(s."lastSeenAt", s."networkLocationObservedAt")`;
    const accounts = Prisma.sql`
      SELECT 'user'::text AS "kind", u."id", COALESCE(NULLIF(u."name", ''), u."email", 'Registered user') AS "name",
        u."email", COUNT(*)::bigint AS "count", MAX(s."lastSeenAt") AS "lastSeenAt", NULL::text AS "guestSource"
      FROM "AccountSession" s JOIN "User" u ON u."id" = s."userId"
      WHERE ${datePredicate(accessAt, deviceHistoryWindow(query, now, timeZone))}
      ${accountDevicePlatformPredicate(query.platform)}
      GROUP BY u."id", u."name", u."email"
    `;
    const guests = Prisma.sql`
      SELECT 'guest'::text AS "kind", g."guestId" AS "id",
        'Guest'::text AS "name",
        NULL::text AS "email", COUNT(*)::bigint AS "count", MAX(g."at") AS "lastSeenAt", CASE WHEN BOOL_OR(g."guestSource" = 'consented') THEN 'consented' ELSE 'operational' END AS "guestSource"
      FROM (${guestAccessRecordsSql(query, environment, now, undefined, timeZone)}) g
      GROUP BY g."guestId"
    `;
    source = query.tab === "registered" ? accounts : query.tab === "guests" ? guests : Prisma.sql`${accounts} UNION ALL ${guests}`;
  } else {
    const parsed = parsePageHistoryQuery({ range: query.range, from: query.from, to: query.to, platform: query.platform }, now, timeZone);
    if (!parsed.ok) throw new Error(parsed.error);
    const keys = Object.keys(pageViewCatalog) as PageViewKey[];
    const platforms = pageHistoryPlatformValues(query.platform);
    const transport = pageHistoryTransport(query.platform);
    const owner = query.tab === "registered" ? { kind: "user" as const } : query.tab === "guests" ? { kind: "guest" as const } : undefined;
    source = Prisma.sql`
      WITH eligible_visitors AS MATERIALIZED (${eligibleCustomerPageVisitorsSql(owner)})
      SELECT CASE WHEN v."currentUserId" IS NULL THEN 'guest' ELSE 'user' END AS "kind",
        COALESCE(v."currentUserId", v."id") AS "id",
        CASE WHEN v."currentUserId" IS NULL THEN 'Guest'
          ELSE COALESCE(NULLIF(v."name", ''), v."email", 'Registered user') END AS "name",
        v."email", COUNT(*)::bigint AS "count", MAX(a."createdAt") AS "lastSeenAt",
        CASE WHEN v."currentUserId" IS NULL THEN 'consented' ELSE NULL END AS "guestSource"
      FROM "AnalyticsEvent" a JOIN eligible_visitors v ON v."id" = a."visitorId"
      WHERE ${customerPageVisibilitySql({ environment, window: activityWindow(parsed.query.filters), keys, platforms, transport })}
      GROUP BY 1, 2, 3, 4, 7
    `;
  }
  // One database snapshot, exact identity count even for an empty/out-of-range
  // page, deterministic sorting before slicing. All search text is a parameter.
  const tab = query.tab === "registered" ? Prisma.sql`AND "kind" = 'user'`
    : query.tab === "guests" ? Prisma.sql`AND "kind" = 'guest'` : Prisma.empty;
  return Prisma.sql`
    WITH grouped AS (${source}),
    matching AS MATERIALIZED (
      SELECT * FROM grouped WHERE TRUE ${tab}
        ${query.q ? Prisma.sql`AND (strpos(lower("name"), lower(${query.q})) > 0
          OR strpos(lower(COALESCE("email", '')), lower(${query.q})) > 0
          OR strpos(lower("id"), lower(${query.q})) > 0)` : Prisma.empty}
    )
    SELECT r.*, totals."total"
    FROM (SELECT COUNT(*)::bigint AS "total" FROM matching) totals
    LEFT JOIN LATERAL (
      SELECT * FROM matching
      ORDER BY "lastSeenAt" DESC, "kind" ASC, "id" ASC
      LIMIT ${HISTORY_DIRECTORY_PAGE_SIZE} OFFSET ${(query.page - 1) * HISTORY_DIRECTORY_PAGE_SIZE}
    ) r ON TRUE
    ORDER BY r."lastSeenAt" DESC NULLS LAST, r."kind" ASC, r."id" ASC
  `;
}
