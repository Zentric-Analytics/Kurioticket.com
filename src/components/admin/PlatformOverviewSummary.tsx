import Link from "next/link";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { adminSearchDarkPalette, needsNavyMarkerBorder } from "@/lib/adminSearchPalette";
import { OverviewCumulativeTrend, overviewTrendAxisWidth } from "./OverviewCumulativeTrend";
import type { OverviewSearchTrends } from "@/lib/overviewSearchTrends";
import { handoffReturnHref } from "@/lib/adminReferralHandoffNavigation";
import { applicationLabel, platformOptions, searchInvestigationHref } from "@/lib/platformHealthPresentation";
import type { readPlatformSearchActivity } from "@/services/platformOperationsService";
import type { getAdminOverview } from "@/services/adminOverviewService";

type OverviewData = Extract<Awaited<ReturnType<typeof getAdminOverview>>, { status: "ok" }>["data"];
type SearchPerformance = Pick<OverviewData["journeys"]["operationalSearches"], "total" | "success" | "failed" | "partial">;
type HandoffBreakdown = Pick<OverviewData["journeys"]["operationalHandoffs"], "total" | "flights" | "hotels" | "cars">;

type LegendMetric = { label: string; value: number; color: string; labelContent?: ReactNode };
const numberFormat = new Intl.NumberFormat("en-US");

function MetricLegend({ total, segments, label, stacked = false }: { total: number; segments: readonly LegendMetric[]; label: string; stacked?: boolean }) {
  const valid = Number.isSafeInteger(total) && total >= 0
    && segments.every(item => Number.isSafeInteger(item.value) && item.value >= 0)
    && segments.reduce((sum, item) => sum + item.value, 0) === total;
  return (
    <div className="min-w-0 max-w-full">
      <div data-legend-group={label} className={stacked ? "flex min-w-0 flex-col gap-y-0.5" : "flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5"}>
        {stacked && <span className="text-xs font-semibold text-white">{label}:</span>}
        <dl aria-label={label} className={stacked ? "flex min-w-0 flex-col items-start gap-y-0.5" : "flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5"}>
          {segments.map(item => (
            <div key={item.label} data-legend-metric={item.label} className="flex min-w-0 items-baseline gap-1">
              <dt className="flex min-w-0 items-baseline gap-1.5 break-words text-xs leading-4 text-[#E2E8F0]">
                <span aria-hidden="true" className={"size-2 shrink-0 self-center rounded-full" + (needsNavyMarkerBorder(item.color) ? " border border-[#64748B]" : "")} style={{ backgroundColor: item.color }} />
                <span className="min-w-0 break-words">{item.labelContent ?? item.label}</span>
              </dt>
              <dd className="shrink-0 text-xs font-semibold leading-4 tabular-nums text-[#E2E8F0]"><span aria-hidden="true">= </span>{numberFormat.format(item.value)}</dd>
            </div>
          ))}
        </dl>
      </div>
      {!valid && <p role="status" className="text-xs text-[#CBD5E1]">Breakdown unavailable</p>}
    </div>
  );
}

function Total({ label, value }: { label: string; value: number }) {
  return <span className="text-xs text-[#E2E8F0]">{label}: <strong className="text-base font-semibold leading-none tabular-nums text-[#E2E8F0]">{numberFormat.format(value)}</strong></span>;
}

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
  const segments = searches ? displayedPlatforms.map(option => ({
    category: option.value,
    label: applicationLabel(option.value),
    value: searches.applications[option.value].total,
    color: adminSearchDarkPalette[option.value],
    labelContent: (
      <Link href={searchInvestigationHref(window, option.value)} prefetch={false}
        className="focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#93C5FD] inline-block max-w-full break-words rounded hover:text-[#93C5FD] hover:underline">
        {applicationLabel(option.value)}
      </Link>
    ),
  })) : [];
  // Always show all five platform categories (even zero) alongside the three outcomes.
  // Unverified belongs in All Platforms, not Bots; this only changes the presentation.
  const chartSegments = searches
    ? [...segments, { category: "UNKNOWN" as const, label: "Unverified", value: unverifiedSearches, color: adminSearchDarkPalette.UNKNOWN }]
    : segments;
  const performanceSegments = performance ? [
    { category: "SUCCESS" as const, label: "Successful", value: performance.success, color: adminSearchDarkPalette.SUCCESS },
    { category: "FAILED" as const, label: "Failed", value: performance.failed, color: adminSearchDarkPalette.FAILED },
    { category: "PARTIAL" as const, label: "Partial", value: performance.partial, color: adminSearchDarkPalette.PARTIAL },
  ] : [];
  const handoffSegments = handoffs ? [
    { category: "FLIGHT" as const, label: "Flights", value: handoffs.flights, color: "#60A5FA" },
    { category: "HOTEL" as const, label: "Hotels", value: handoffs.hotels, color: "#C084FC" },
    { category: "CAR" as const, label: "Cars", value: handoffs.cars, color: "#22D3EE" },
  ] : [];
  const trendAxisWidth = overviewTrendAxisWidth([chartSegments, performanceSegments, handoffSegments]);

  return (
    <section aria-labelledby="platform-overview-title" className="h-full min-w-0 rounded-xl border border-[#334155] bg-[#0C1B2B] p-2 sm:p-3">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <h2 id="platform-overview-title" className="text-[15px] font-semibold tracking-tight text-white">Search Activity</h2>
        {searches && performance && searches.combined.total === performance.total ? (
          <Total label="Total searches" value={searches.combined.total} />
        ) : (
          <div className="flex flex-wrap gap-x-3 gap-y-0.5">
            {searches && <Total label="Platform total" value={searches.combined.total} />}
            {performance && <Total label="Performance total" value={performance.total} />}
          </div>
        )}
      </div>

      <div className="grid min-w-0 grid-cols-1 gap-y-2">
        <div className="min-w-0">
          {searches && performance ? (
            <Link href={searchInvestigationHref(window, "ALL")} prefetch={false} aria-label="View search activity trend"
              className="focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#93C5FD] block min-w-0 rounded-sm">
              <OverviewCumulativeTrend total={searches.combined.total} segments={chartSegments} trends={scopedTrends} series={scopedTrends?.platforms ?? null}
                comparison={{ total: performance.total, segments: performanceSegments, series: scopedTrends?.performance ?? null }}
                label="Accumulated search activity" heading="Search activity trend" axisWidth={trendAxisWidth} fullWidth />
            </Link>
          ) : (
            <p role="status" className="text-xs text-[#CBD5E1]">Combined trend unavailable.</p>
          )}
        </div>
        <div data-testid="overview-search-footer" className="grid min-w-0 grid-cols-2 items-end gap-y-1">
          <div className="col-span-2 grid min-w-0 grid-cols-2 items-start gap-y-1.5">
            <div role="region" aria-label="Platform search activity by application" className="min-w-0 max-w-full">
              {searches ? <MetricLegend label="By Platform" total={searches.combined.total} segments={chartSegments} stacked /> : (
                <p role="status" className="text-xs text-[#CBD5E1]">Platform activity monitoring is unavailable. No platform totals are shown.</p>
              )}
            </div>
            {performance ? <MetricLegend label="By Performance" total={performance.total} segments={performanceSegments} stacked /> : (
              <p role="status" className="text-xs text-[#CBD5E1]">Search performance is unavailable.</p>
            )}
          </div>
          <Link href={searchInvestigationHref(window, "ALL")} prefetch={false}
            className="focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#93C5FD] col-start-2 ml-auto inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-[#93C5FD] hover:underline"
            aria-label="View Search Activity details">
            View details <ChevronRight size={14} aria-hidden="true" />
          </Link>
        </div>
        {unverifiedSearches > 0 ? (
          <p className="text-xs leading-4 text-[#CBD5E1]">
            <Link href={searchInvestigationHref(window, "UNKNOWN")} prefetch={false}
              className="focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#93C5FD] font-medium text-[#93C5FD] hover:underline">
              {unverifiedSearches.toLocaleString()} unverified platform search{unverifiedSearches === 1 ? "" : "es"}
            </Link>
            {" "}included in All Platforms, but not in Bots. Investigate missing source verification.
          </p>
        ) : null}
        <hr className="-mx-2 border-0 border-t border-[#334155] sm:-mx-3" />
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
            <h3 className="text-[15px] font-semibold tracking-tight text-white">Provider Handoffs</h3>
            {handoffs && <Total label="Recorded" value={handoffs.total} />}
          </div>
          {handoffs && (
            <Link href={handoffReturnHref({ from: window.from, to: window.to })} prefetch={false} aria-label="View handoff trend"
              className="focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#93C5FD] block min-w-0 rounded-sm">
              <OverviewCumulativeTrend total={handoffs.total} segments={handoffSegments} trends={scopedTrends} series={scopedTrends?.handoffs ?? null}
                label="Accumulated handoffs by product" heading="Handoff trend" axisWidth={trendAxisWidth} fullWidth />
            </Link>
          )}
          <div data-testid="overview-handoff-footer" className="flex min-w-0 flex-wrap items-end justify-between gap-x-3 gap-y-1">
            {handoffs ? <MetricLegend label="Provider Handoffs by product" total={handoffs.total} segments={handoffSegments} /> : (
              <p role="status" className="text-xs text-[#CBD5E1]">Provider handoffs are unavailable.</p>
            )}
            <Link href={handoffReturnHref({ from: window.from, to: window.to })} prefetch={false}
              className="focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#93C5FD] ml-auto inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-[#93C5FD] hover:underline"
              aria-label="View Provider Handoffs details">
              View details <ChevronRight size={14} aria-hidden="true" />
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
