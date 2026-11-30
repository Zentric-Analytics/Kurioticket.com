import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { OverviewDonut } from "./OverviewDonut";
import { applicationLabel, platformOptions, searchInvestigationHref } from "@/lib/platformHealthPresentation";
import type { readPlatformSearchActivity } from "@/services/platformOperationsService";
import type { getAdminOverview } from "@/services/adminOverviewService";

type OverviewData = Extract<Awaited<ReturnType<typeof getAdminOverview>>, { status: "ok" }>["data"];
type SearchPerformance = Pick<OverviewData["journeys"]["operationalSearches"], "total" | "success" | "failed" | "partial">;

export function PlatformOverviewSummary({ data, performance }: {
  data: Awaited<ReturnType<typeof readPlatformSearchActivity>>;
  performance: SearchPerformance | null;
}) {
  const { searches, window } = data;
  const displayedPlatforms = platformOptions.filter(option => option.value !== "UNKNOWN");
  const unverifiedSearches = searches?.applications.UNKNOWN.total ?? 0;
  const colors = { ALL: "#64748B", WEB: "#2563EB", IOS: "#8B5CF6", ANDROID: "#16A34A", BOT: "#EA580C" } as const;
  const [allPlatforms, ...segments] = searches ? displayedPlatforms.map(option => ({
    label: applicationLabel(option.value),
    value: (option.value === "ALL" ? searches.combined : searches.applications[option.value]).total,
    color: colors[option.value],
    labelContent: (
      <Link href={searchInvestigationHref(window, option.value)} prefetch={false}
        aria-label={option.value === "ALL" ? "All Platforms" : undefined}
        className="focus-ring inline-block max-w-full break-words rounded hover:text-[#004BB8] hover:underline">
        {option.value === "ALL" ? "Total" : applicationLabel(option.value)}
      </Link>
    ),
  })) : [];
  // Unverified platform searches are part of All Platforms, not Bots.
  const chartSegments = unverifiedSearches > 0
    ? [...segments, { label: "Unverified", value: unverifiedSearches, color: "#64748B" }]
    : segments;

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

      <div className="grid min-w-0 items-start gap-2 sm:grid-cols-2">
        <div className="min-w-0">
          <h3 className="text-xs font-semibold text-slate-700">By Platform</h3>
          {searches ? (
            <div role="region" aria-label="Platform search activity by application" tabIndex={0}
              className="mt-0.5 w-full min-w-0 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#004BB8]">
              <OverviewDonut total={searches.combined.total} totalLabel="Total"
                totalLabelContent={allPlatforms?.labelContent} segments={chartSegments} />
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
            <OverviewDonut total={performance.total} totalLabel="Total" segments={[
              { label: "Successful", value: performance.success, color: "#16A34A" },
              { label: "Failed", value: performance.failed, color: "#DC2626" },
              { label: "Partial", value: performance.partial, color: "#EAB308" },
            ]} />
          ) : (
            <p role="status" className="mt-1 text-sm text-slate-600">Search performance is unavailable.</p>
          )}
        </div>
      </div>
    </section>
  );
}
