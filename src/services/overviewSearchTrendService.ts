import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { requireAdminApiSession } from "@/lib/admin";
import { getOptionalPrisma } from "@/lib/prisma";
import { getPublicEnvironment } from "@/lib/stagingSafety";
import { adminReportingWindowExceedsLimit } from "@/lib/adminReportingRanges";
import { buildOverviewSearchTrends, overviewTrendWindow, type OverviewSearchTrends, type TrendAggregateRow } from "@/lib/overviewSearchTrends";

/** Overview-only aggregate read. No raw activity, identity or provider payload
 * leaves storage. Existing canonical totals and collection remain unchanged. */
export async function readOverviewSearchTrends(from: Date, to: Date, timeZone: string): Promise<OverviewSearchTrends | null> {
  try {
    if ((await requireAdminApiSession()).response) return null;
    const now = new Date();
    if (to > now || adminReportingWindowExceedsLimit(from, to, now, timeZone)) return null;
    const window = overviewTrendWindow(from, to, timeZone);
    const environment = getPublicEnvironment();
    const db = getOptionalPrisma();
    if (!db) return null;
    // Bind explicit instants, using the same UTC timestamp type and half-open
    // bounds as the canonical SearchHistory and RedirectLog queries.
    const intervals = Prisma.join(window.buckets.map((bucket, index) =>
      Prisma.sql`(${index}::int, ${new Date(bucket.from)}::timestamp, ${new Date(bucket.to)}::timestamp)`));
    const rows = await db.$transaction(async tx => {
      await tx.$executeRaw`SET LOCAL statement_timeout = '4000ms'`;
      return tx.$queryRaw<TrendAggregateRow[]>`
        WITH buckets(bucket, starts_at, ends_at) AS (VALUES ${intervals})
        SELECT b.bucket, 'searches' AS kind,
          CASE WHEN s.query->>'applicationSource' IN ('WEB', 'IOS', 'ANDROID', 'BOT')
            THEN s.query->>'applicationSource' ELSE 'UNKNOWN' END AS source,
          s.status::text AS status, COUNT(*) AS count
        FROM buckets b
        JOIN "SearchHistory" s ON s."createdAt" >= b.starts_at AND s."createdAt" < b.ends_at
        WHERE s."createdAt" >= ${from} AND s."createdAt" < ${to}
          AND s.query->>'environment' = ${environment} AND s."countAsSearch" = TRUE
        GROUP BY 1, 2, 3, 4
        UNION ALL
        SELECT b.bucket, 'handoffs', r."type"::text, NULL::text, COUNT(*)
        FROM buckets b
        JOIN "RedirectLog" r ON r."createdAt" >= b.starts_at AND r."createdAt" < b.ends_at
        WHERE r."createdAt" >= ${from} AND r."createdAt" < ${to}
          AND r.metadata->>'environment' = ${environment}
        GROUP BY 1, 2, 3, 4
      `;
    }, { isolationLevel: "RepeatableRead", maxWait: 1000, timeout: 6000 });
    return buildOverviewSearchTrends(environment, window, rows);
  } catch {
    return null;
  }
}
