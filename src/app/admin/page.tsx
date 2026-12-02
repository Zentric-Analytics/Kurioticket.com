import { withAdminBehavioralPage } from "@/components/admin/withAdminBehavioralPage";
import { redirect } from "next/navigation";
import { AdminPageShell, AdminSectionCard } from "@/components/admin/AdminPageShell";
import { AdminOverviewDashboard, AdminOverviewSecondary } from "@/components/admin/AdminOverviewDashboard";
import {
  AdminOverviewAutoRefresh,
  AdminOverviewRangeSelect,
  AdminOverviewRangeSensitive,
  AdminOverviewRangeTransitionProvider,
} from "@/components/admin/AdminOverviewControls";
import { PlatformOverviewSummary } from "@/components/admin/PlatformOverviewSummary";
import { AdminReportingTimeZoneControl } from "@/components/admin/AdminSearchTimeZoneSync";
import { requireAdminApiSession } from "@/lib/admin";
import { getRecentAdminActivity, getSafeSystemStatus } from "@/lib/admin-data";
import { formatAdminTimeZoneLabel } from "@/lib/adminLocalTime";
import { resolveOverviewRange } from "@/lib/adminOverviewRange";
import { getAdminViewerTimeZone } from "@/lib/adminViewerTimeZone.server";
import { requireAdminSession } from "@/lib/auth-guards";
import { getAdminOverview } from "@/services/adminOverviewService";
import { getAdminAlertSnapshot } from "@/services/adminAlertService";
import { readPlatformSearchActivity } from "@/services/platformOperationsService";
import { readOverviewSearchTrends } from "@/services/overviewSearchTrendService";
import { readOverviewVisitorTrend } from "@/services/overviewVisitorTrendService";

export const metadata = { title: "Admin" };

type PageProps = { searchParams?: Promise<{ range?: string | string[]; from?: string | string[]; to?: string | string[] }> };

async function AdminPage({ searchParams }: PageProps) {
  const session = await requireAdminSession("/admin");
  const access = await requireAdminApiSession();
  if ("response" in access && access.response) redirect("/dashboard");

  const timeZone = await getAdminViewerTimeZone(session.user.id);
  const now = new Date();
  const reporting = resolveOverviewRange(await searchParams, now, timeZone);
  const timeZoneLabel = formatAdminTimeZoneLabel(timeZone, now);
  const query = new URLSearchParams({ from: reporting.from.toISOString(), to: reporting.to.toISOString() });
  const [overview, system, activity, platform, incidents, trends, visitorTrend] = await Promise.all([
    getAdminOverview(query, reporting.period.range === "custom" ? timeZone : undefined),
    getSafeSystemStatus(),
    getRecentAdminActivity({ timeZone }),
    readPlatformSearchActivity(reporting.from, reporting.to),
    getAdminAlertSnapshot(undefined, new Date(), { forceRefreshCandidates: false }).catch(() => null),
    readOverviewSearchTrends(reporting.from, reporting.to, timeZone),
    readOverviewVisitorTrend(reporting.from, reporting.to, timeZone),
  ]);

  return (
    <AdminPageShell title="Operations Dashboard" hideHeader>
      <AdminSectionCard className="min-w-0 p-4 sm:p-5 lg:p-6">
        <AdminOverviewRangeTransitionProvider period={reporting.period}>
          <AdminOverviewAutoRefresh />
          <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
            <span className="self-start rounded-md bg-slate-100 px-2.5 py-1.5 text-xs font-semibold text-slate-700">
              {platform.environment === "staging" ? "Staging" : "Production"}
            </span>
            <div className="ml-auto min-w-0">
              <AdminOverviewRangeSelect
                period={reporting.period}
                nowDate={reporting.today}
                timeZone={timeZone}
                timeZoneLabel={timeZoneLabel}
                timeZoneControl={<AdminReportingTimeZoneControl />}
              />
            </div>
          </div>
          {reporting.invalidCustom ? (
            <p role="alert" className="mb-3 text-xs text-rose-800">
              Choose valid dates within a 90-day range. Showing today in {timeZoneLabel}.
            </p>
          ) : null}
          <div className="mb-3 min-w-0">
            <AdminOverviewRangeSensitive fill>
              <PlatformOverviewSummary
                data={platform}
                trends={trends}
                performance={overview.status === "ok" ? overview.data.journeys.operationalSearches : null}
                handoffs={overview.status === "ok" ? overview.data.journeys.operationalHandoffs : null}
              />
            </AdminOverviewRangeSensitive>
          </div>
          {overview.status === "ok" ? (
            <AdminOverviewDashboard data={overview.data} system={system} activity={activity} incidents={incidents} visitorTrend={visitorTrend} />
          ) : (
            <>
              <section role="status" className="border-b border-slate-200/90 py-5">
                <h2 className="text-base font-bold text-slate-950">Operational summary unavailable</h2>
                <p className="mt-2 text-sm leading-6 text-slate-600">
                  The canonical admin overview could not be loaded. No fallback or mocked operational totals are shown.
                </p>
              </section>
              <AdminOverviewSecondary system={system} activity={activity} />
            </>
          )}
        </AdminOverviewRangeTransitionProvider>
      </AdminSectionCard>
    </AdminPageShell>
  );
}

export default withAdminBehavioralPage("/admin", AdminPage);
