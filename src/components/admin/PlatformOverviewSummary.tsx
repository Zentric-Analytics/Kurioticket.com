import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { OverviewDonut } from "./OverviewDonut";
import { OverviewCumulativeTrend, overviewTrendAxisWidth } from "./OverviewCumulativeTrend";
import type { OverviewSearchTrends } from "@/lib/overviewSearchTrends";
import { handoffReturnHref } from "@/lib/adminReferralHandoffNavigation";
import { applicationLabel, platformOptions, searchInvestigationHref } from "@/lib/platformHealthPresentation";
import type { readPlatformSearchActivity } from "@/services/platformOperationsService";
import type { getAdminOverview } from "@/services/adminOverviewService";

type OverviewData = Extract<Awaited<ReturnType<typeof getAdminOverview>>, { status: "ok" }>["data"];
type SearchPerformance = Pick<OverviewData["journeys"]["operationalSearches"], "total" | "success" | "failed" | "partial">;
type HandoffBreakdown = Pick<OverviewData["journeys"]["operationalHandoffs"], "total" | "flights" | "hotels" | "cars">;

export function PlatformOverviewSummary({ data, performance, handoffs, trends = null }: {
  data: Awaited<ReturnType<typeof readPlatformSearchActivity>>;
  performance: SearchPerformance | null;
  handoffs: HandoffBreakdown | null;
  trends?: OverviewSearchTrends | null;
}) {
  const { searches, window } = data;
  const scopedTrends = trends && trends.environment === data.environment && trends.window.from === window.from && trends.window.to === window.to ? trends : null;
  const displayedPlatforms = platformOptions.filter(option => option.value !== "UNKNOWN" && option.value !== "ALL");
  const unverifiedSearches = searches?.applications.UNKNOWN.total ?? 0;
  const colors = { WEB: "#2563EB", IOS: "#8B5CF6", ANDROID: "#16A34A", BOT: "#EA580C" } as const;
  const segments = searches ? displayedPlatforms.map(option => ({
    category: option.value,
    label: applicationLabel(option.value),
    value: searches.applications[option.value].total,
    color: colors[option.value],
    labelContent: (
      <Link href={searchInvestigationHref(window, option.value)} prefetch={false}
        className="focus-ring inline-block max-w-full break-words rounded hover:text-[#004BB8] hover:underline">
        {applicationLabel(option.value)}
      </Link>
    ),
  })) : [];
  // Unverified platform searches are part of All Platforms, not Bots.
  const chartSegments = unverifiedSearches > 0
    ? [...segments, { category: "UNKNOWN" as const, label: "Unverified", value: unverifiedSearches, color: "#64748B" }]
    : segments;
  const performanceSegments = performance ? [
    { category: "SUCCESS" as const, label: "Successful", value: performance.success, color: "#0891B2" },
    { category: "FAILED" as const, label: "Failed", value: performance.failed, color: "#DC2626" },
    { category: "PARTIAL" as const, label: "Partial", value: performance.partial, color: "#EAB308" },
  ] : [];
  const handoffSegments = handoffs ? [
    { category: "FLIGHT" as const, label: "Flights", value: handoffs.flights, color: "#2563EB" },
    { category: "HOTEL" as const, label: "Hotels", value: handoffs.hotels, color: "#8B5CF6" },
    { category: "CAR" as const, label: "Cars", value: handoffs.cars, color: "#0891B2" },
  ] : [];
  const trendAxisWidth = overviewTrendAxisWidth([chartSegments, performanceSegments, handoffSegments]);

  return (
    <section aria-labelledby="platform-overview-title" className="h-full min-w-0 rounded-xl border border-slate-200 bg-white p-1.5 sm:p-2">
      <h2 id="platform-overview-title" className="mb-0.5 text-[15px] font-semibold tracking-tight text-slate-950">Search Activity</h2>

      <div className="grid min-w-0 grid-cols-1 gap-y-2">
        <div className="grid min-w-0 items-center gap-x-4 gap-y-2 lg:grid-cols-[minmax(0,8fr)_minmax(0,17fr)]">
          <div className="min-w-0 space-y-2">
            <div className="min-w-0">
              <h3 className="text-xs font-semibold text-slate-700">By Platform</h3>
              {searches ? (
                <div role="region" aria-label="Platform search activity by application"
                  className="mt-0.5 w-full min-w-0">
                  <OverviewDonut total={searches.combined.total} totalLabel="Total" legendPosition="below"
                    chartLink={{ href: searchInvestigationHref(window, "ALL"), label: "View search records by platform" }} segments={chartSegments} />
                  {unverifiedSearches > 0 ? (
                    <p className="mt-1 text-xs leading-4 text-slate-600">
                      <Link href={searchInvestigationHref(window, "UNKNOWN")} prefetch={false}
                        className="focus-ring font-medium text-indigo-700 hover:underline">
                        {unverifiedSearches.toLocaleString()} unverified platform search{unverifiedSearches === 1 ? "" : "es"}
                      </Link>
                      {" "}included in All Platforms, but not in Bots. Investigate missing source verification.
                    </p>
                  ) : null}
                </div>
              ) : (
                <p role="status" className="mt-1 text-sm text-slate-600">
                  Platform activity monitoring is unavailable. No platform totals are shown.
                </p>
              )}
            </div>
            <div className="min-w-0">
              <h3 className="mb-0.5 text-xs font-semibold text-slate-700">By Performance</h3>
              {performance ? (
                <OverviewDonut total={performance.total} totalLabel="Total" legendPosition="below"
                  chartLink={{ href: searchInvestigationHref(window, "ALL"), label: "View search records by performance" }} segments={performanceSegments} />
              ) : (
                <p role="status" className="mt-1 text-sm text-slate-600">Search performance is unavailable.</p>
              )}
            </div>
          </div>
          {searches && performance ? (
            <OverviewCumulativeTrend total={searches.combined.total} segments={chartSegments} trends={scopedTrends} series={scopedTrends?.platforms ?? null}
              comparison={{ total: performance.total, segments: performanceSegments, series: scopedTrends?.performance ?? null }}
              label="Accumulated search activity" heading="Search activity trend" axisWidth={trendAxisWidth} />
          ) : (
            <p role="status" className="text-xs text-slate-600">Combined trend unavailable.</p>
          )}
        </div>
        <div data-testid="overview-details-footer" className="-mx-1.5 mt-1 flex justify-end border-t border-[#CBD5E1] px-1.5 pt-1 sm:-mx-2 sm:px-2">
          <Link href={searchInvestigationHref(window, "ALL")} prefetch={false}
          className="focus-ring inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-[#004BB8] hover:text-[#003A8F] hover:underline"
          aria-label="View Search Activity details">
          View details <ChevronRight size={14} aria-hidden="true" />
          </Link>
        </div>
        <div className="min-w-0">
          <h3 className="mb-0.5 text-xs font-semibold text-slate-700">Provider Handoffs</h3>
          <div className="grid min-w-0 items-center gap-x-4 gap-y-2 lg:grid-cols-[minmax(0,8fr)_minmax(0,17fr)]">
            <div className="min-w-0">
              {handoffs ? (
                <OverviewDonut total={handoffs.total} totalLabel="Recorded" legendPosition="below"
                  chartLink={{ href: handoffReturnHref({ from: window.from, to: window.to }), label: "View provider handoffs" }}
                  segments={handoffSegments} />
              ) : (
                <p role="status" className="mt-1 text-sm text-slate-600">Provider handoffs are unavailable.</p>
              )}
            </div>
            {handoffs && <OverviewCumulativeTrend total={handoffs.total} segments={handoffSegments} trends={scopedTrends} series={scopedTrends?.handoffs ?? null} label="Accumulated handoffs by product" heading="Handoff trend" axisWidth={trendAxisWidth} />}
          </div>
          <div data-testid="overview-details-footer" className="-mx-1.5 mt-1 flex justify-end border-t border-[#CBD5E1] px-1.5 pt-1 sm:-mx-2 sm:px-2">
            <Link href={handoffReturnHref({ from: window.from, to: window.to })} prefetch={false}
            className="focus-ring inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-[#004BB8] hover:text-[#003A8F] hover:underline"
            aria-label="View Provider Handoffs details">
            View details <ChevronRight size={14} aria-hidden="true" />
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
