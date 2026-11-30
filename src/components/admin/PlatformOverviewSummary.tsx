import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { OverviewDonut } from "./OverviewDonut";
import { OverviewCategoryBars } from "./OverviewCategoryBars";
import { handoffReturnHref } from "@/lib/adminReferralHandoffNavigation";
import { applicationLabel, platformOptions, searchInvestigationHref } from "@/lib/platformHealthPresentation";
import type { readPlatformSearchActivity } from "@/services/platformOperationsService";
import type { getAdminOverview } from "@/services/adminOverviewService";

type OverviewData = Extract<Awaited<ReturnType<typeof getAdminOverview>>, { status: "ok" }>["data"];
type SearchPerformance = Pick<OverviewData["journeys"]["operationalSearches"], "total" | "success" | "failed" | "partial">;
type HandoffBreakdown = Pick<OverviewData["journeys"]["operationalHandoffs"], "total" | "flights" | "hotels" | "cars">;

export function PlatformOverviewSummary({ data, performance, handoffs }: {
  data: Awaited<ReturnType<typeof readPlatformSearchActivity>>;
  performance: SearchPerformance | null;
  handoffs: HandoffBreakdown | null;
}) {
  const { searches, window } = data;
  const displayedPlatforms = platformOptions.filter(option => option.value !== "UNKNOWN" && option.value !== "ALL");
  const unverifiedSearches = searches?.applications.UNKNOWN.total ?? 0;
  const colors = { WEB: "#2563EB", IOS: "#8B5CF6", ANDROID: "#16A34A", BOT: "#EA580C" } as const;
  const segments = searches ? displayedPlatforms.map(option => ({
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
    ? [...segments, { label: "Unverified", value: unverifiedSearches, color: "#64748B" }]
    : segments;
  const performanceSegments = performance ? [
    { label: "Successful", value: performance.success, color: "#16A34A" },
    { label: "Failed", value: performance.failed, color: "#DC2626" },
    { label: "Partial", value: performance.partial, color: "#EAB308" },
  ] : [];
  const handoffSegments = handoffs ? [
    { label: "Flights", value: handoffs.flights, color: "#2563EB" },
    { label: "Hotels", value: handoffs.hotels, color: "#8B5CF6" },
    { label: "Cars", value: handoffs.cars, color: "#0891B2" },
  ] : [];

  return (
    <section aria-labelledby="platform-overview-title" className="h-full min-w-0 rounded-xl border border-slate-200 bg-white p-1.5 sm:p-2">
      <div className="mb-0.5 flex flex-wrap items-center justify-between gap-2">
        <h2 id="platform-overview-title" className="text-[15px] font-semibold tracking-tight text-slate-950">Search Activity</h2>
        <Link href={searchInvestigationHref(window, "ALL")} prefetch={false}
          className="focus-ring inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-indigo-700 hover:text-indigo-900 hover:underline"
          aria-label="View Search Activity details">
          View details <ArrowUpRight size={14} aria-hidden="true" />
        </Link>
      </div>

      <div className="grid min-w-0 grid-cols-1 gap-y-2">
        <div className="grid min-w-0 items-center gap-x-8 gap-y-2 lg:grid-cols-2">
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
          {searches && <OverviewCategoryBars total={searches.combined.total} segments={chartSegments} label="Searches by platform" />}
        </div>
        <div className="grid min-w-0 items-center gap-x-8 gap-y-2 lg:grid-cols-2">
          <div className="min-w-0">
            <h3 className="mb-0.5 text-xs font-semibold text-slate-700">By Performance</h3>
            {performance ? (
              <OverviewDonut total={performance.total} totalLabel="Total" legendPosition="below"
                chartLink={{ href: searchInvestigationHref(window, "ALL"), label: "View search records by performance" }} segments={performanceSegments} />
            ) : (
              <p role="status" className="mt-1 text-sm text-slate-600">Search performance is unavailable.</p>
            )}
          </div>
          {performance && <OverviewCategoryBars total={performance.total} segments={performanceSegments} label="Searches by performance" />}
        </div>
        <hr className="border-0 border-t border-slate-200" />
        <div className="grid min-w-0 items-center gap-x-8 gap-y-2 lg:grid-cols-2">
          <div className="min-w-0">
            <h3 className="mb-0.5 text-xs font-semibold text-slate-700">Provider Handoffs</h3>
            {handoffs ? (
              <OverviewDonut total={handoffs.total} totalLabel="Recorded" legendPosition="below"
                chartLink={{ href: handoffReturnHref({ from: window.from, to: window.to }), label: "View provider handoffs" }}
                segments={handoffSegments} />
            ) : (
              <p role="status" className="mt-1 text-sm text-slate-600">Provider handoffs are unavailable.</p>
            )}
          </div>
          {handoffs && <OverviewCategoryBars total={handoffs.total} segments={handoffSegments} label="Handoffs by product" />}
        </div>
      </div>
    </section>
  );
}
