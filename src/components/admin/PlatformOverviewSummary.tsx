import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { OverviewDonut } from "./OverviewDonut";
import { applicationLabel, platformOptions, searchInvestigationHref } from "@/lib/platformHealthPresentation";
import type { readPlatformSearchActivity } from "@/services/platformOperationsService";

export function PlatformOverviewSummary({ data }: {
  data: Awaited<ReturnType<typeof readPlatformSearchActivity>>;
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
        className="focus-ring inline-block max-w-full break-words rounded hover:text-[#004BB8] hover:underline">
        {applicationLabel(option.value)}
      </Link>
    ),
  })) : [];
  // Unverified platform searches are part of All Platforms, not Bots.
  const chartSegments = unverifiedSearches > 0
    ? [...segments, { label: "Unverified", value: unverifiedSearches, color: "#64748B" }]
    : segments;

  return (
    <section aria-labelledby="platform-overview-title" className="h-full min-w-0 rounded-xl border border-slate-200 bg-white p-2 sm:p-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="platform-overview-title" className="text-sm font-semibold text-slate-950">Platform Search Activity</h2>
        <Link href={searchInvestigationHref(window, "ALL")} prefetch={false}
          className="focus-ring inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-indigo-700 hover:text-indigo-900 hover:underline"
          aria-label="View Platform Search Activity details">
          View details <ArrowUpRight size={14} aria-hidden="true" />
        </Link>
      </div>

      {searches ? (
        <div role="region" aria-label="Platform search activity by application" tabIndex={0}
          className="mt-1 w-full min-w-0 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#004BB8]">
          <OverviewDonut total={searches.combined.total} totalLabel="All Platforms"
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
        <p role="status" className="mt-4 text-sm text-slate-600">
          Platform activity monitoring is unavailable. No platform totals are shown.
        </p>
      )}
    </section>
  );
}
