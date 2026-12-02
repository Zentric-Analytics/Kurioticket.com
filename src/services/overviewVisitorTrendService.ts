import "server-only";
import { requireAdminApiSession } from "@/lib/admin";
import { getOptionalPrisma } from "@/lib/prisma";
import { getPublicEnvironment } from "@/lib/stagingSafety";
import { adminReportingWindowExceedsLimit } from "@/lib/adminReportingRanges";
import { buildOverviewVisitorTrend, overviewTrendWindow, type OverviewVisitorTrend, type VisitorTrendAggregateRow } from "@/lib/overviewSearchTrends";
import { overviewVisitorTrendSql } from "./adminJourneyCore";

/** Independent, admin-only aggregate; a failure must not suppress the
 * canonical Overview totals or change existing journey summary APIs. */
export async function readOverviewVisitorTrend(from: Date, to: Date, timeZone: string): Promise<OverviewVisitorTrend | null> {
  try {
    if ((await requireAdminApiSession()).response) return null;
    const now = new Date();
    if (to > now || adminReportingWindowExceedsLimit(from, to, now, timeZone)) return null;
    const window = overviewTrendWindow(from, to, timeZone);
    const environment = getPublicEnvironment();
    const db = getOptionalPrisma();
    if (!db) return null;
    const rows = await db.$transaction(async tx => {
      await tx.$executeRaw`SET LOCAL statement_timeout = '4000ms'`;
      return tx.$queryRaw<VisitorTrendAggregateRow[]>(overviewVisitorTrendSql({
        from: window.from, to: window.to, environment, identity: "all",
      }, window));
    }, { isolationLevel: "RepeatableRead", maxWait: 1000, timeout: 6000 });
    return buildOverviewVisitorTrend(environment, window, rows);
  } catch {
    return null;
  }
}
