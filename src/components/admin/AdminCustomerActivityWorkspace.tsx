import Link from "next/link";
import { ArrowLeft, ArrowUpRight, Building2, CarFront, Plane } from "lucide-react";
import type { ReactNode } from "react";
import { formatAdminTimeZoneLabel } from "@/lib/adminLocalTime";
import type { IdentityActivitySummary } from "@/services/adminIdentityActivityService";
import { AdminActivityDataDialog, type ActivityCoverage } from "./AdminActivityDataDialog";

const format = (at: Date, timeZone: string) => new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone,
}).format(at);
function HeaderTime({ at, timeZone }: { at: Date; timeZone: string }) {
  const label = format(at, timeZone);
  return <time dateTime={at.toISOString()} title={label + " " + formatAdminTimeZoneLabel(timeZone, at)}>{label}</time>;
}
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return <div className="min-w-0">
    <dt className="text-[12px] text-[#64748B]">{label}</dt>
    <dd className="mt-0.5 break-words text-[14px] font-medium leading-5 tabular-nums text-[#0F172A]">{children}</dd>
  </div>;
}
function UnavailableValue({ reason = "Unavailable" }: { reason?: string }) {
  return <span aria-label="Unavailable" title={reason}>—</span>;
}

const metrics = [
  { key: "recordedActions", label: "Recorded actions" },
  { key: "searches", label: "Searches" },
  { key: "resultsViewed", label: "Results viewed" },
  { key: "providerHandoffs", label: "Provider handoffs" },
  { key: "journeysTracked", label: "Journeys tracked" },
  { key: "pagesVisited", label: "Pages visited" },
] as const;
type ActivityMetricKey = typeof metrics[number]["key"];
type Props = {
  backHref: string; backLabel?: string; title: string; badge: string; avatar: string;
  accountStatus?: string; identityDetails?: ReactNode; management?: ReactNode; cookiePreferences?: ReactNode;
  firstLabel: string; firstSeenAt: Date | null; firstSeenUnavailableReason?: string; lastSeenAt: Date | null; lastSeenAvailable?: boolean;
  eventCount: number | null;
  /** null means historical ownership is unavailable, not a measured zero. */
  summary: IdentityActivitySummary | null;
  metricLinks?: Partial<Record<ActivityMetricKey, string>>;
  unavailableMetrics?: Partial<Record<ActivityMetricKey, string>>;
  periodControl?: ReactNode; periodLabel?: string; accessContext?: ReactNode;
  coverage?: ActivityCoverage; timeZone: string; children: ReactNode;
};

/** The same identity, summary and activity hierarchy for accounts and guests. */
export function AdminCustomerActivityWorkspace({
  backHref, backLabel = "Users", title, badge, avatar, accountStatus, identityDetails, management, cookiePreferences,
  firstLabel, firstSeenAt, firstSeenUnavailableReason, lastSeenAt, lastSeenAvailable, eventCount, summary, metricLinks = {},
  unavailableMetrics = {}, periodControl, periodLabel = "Today", accessContext, coverage,
  timeZone, children,
}: Props) {
  const searchProducts = summary?.searchProducts;
  return <div className="min-w-0 space-y-3 bg-white pb-5 text-[#0F172A]">
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2 text-[13px] text-[#475569]">
        <Link href={backHref} className="focus-ring inline-flex min-h-11 items-center gap-1.5 rounded-lg hover:text-[#004BB8]">
          <ArrowLeft size={16} aria-hidden="true"/> {backLabel}
        </Link>
        <span aria-hidden="true">/</span><span className="font-medium text-[#0F172A]">Activity</span>
      </nav>
      <AdminActivityDataDialog coverage={coverage}/>
    </div>
    <section data-testid="activity-page-card" aria-label="Customer activity workspace"
      className="@container min-w-0 space-y-3 rounded-xl border border-[#E2E8F0] bg-white p-3 sm:p-4">
      <div data-testid="activity-info-grid" className={"grid min-w-0 items-start gap-3 " + (cookiePreferences
        ? "@min-[37rem]:grid-cols-[minmax(0,1fr)_clamp(16rem,38%,21.25rem)]" : "")}>
        <section aria-label="Customer identity" className="min-w-0 space-y-2.5">
          <div className="flex min-w-0 items-start gap-3">
            <span aria-hidden="true" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#EDF4FF] text-lg font-semibold text-[#004BB8] sm:h-12 sm:w-12">{avatar}</span>
            <div className="flex min-w-0 flex-1 flex-wrap items-start gap-x-3 gap-y-1">
              <div className="min-w-0 flex-1 basis-32">
                <h1 className="break-words text-xl font-semibold leading-7 [overflow-wrap:anywhere]">{title}</h1>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[12px]">
                  <span className="rounded-full border border-[#D8E1EC] px-2.5 py-1 text-[#475569]">{badge}</span>
                  {accountStatus ? <span className="rounded-full bg-[#F1F5F9] px-2.5 py-1 text-[#475569]">{accountStatus}</span> : null}
                </div>
                {identityDetails}
              </div>
              {management ? <div className="ml-auto flex min-h-9 min-w-0 items-center" aria-label="Identity management">{management}</div> : null}
            </div>
          </div>
          <dl data-testid="activity-identity-facts" className="grid min-w-0 grid-cols-2 gap-x-4 border-t border-[#F1F5F9] pt-2">
            <Fact label={firstLabel}>{firstSeenAt ? <HeaderTime timeZone={timeZone} at={firstSeenAt}/>
              : <span className="text-[#64748B]" aria-label="Unavailable" title={firstSeenUnavailableReason}>Unavailable</span>}</Fact>
            <Fact label="Last seen">{lastSeenAvailable === false ? <UnavailableValue/> : lastSeenAt ? <HeaderTime timeZone={timeZone} at={lastSeenAt}/> : <UnavailableValue/>}</Fact>
          </dl>
        </section>
        {cookiePreferences}
      </div>
      {accessContext}
      <section aria-label="Activity summary" className="min-w-0 space-y-3 border-t border-[#E2E8F0] pt-3">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
          {summary === null ? <h2 className="text-base font-semibold">Activity availability</h2>
            : <p className="text-[12px] text-[#64748B]">Reporting period: <span className="font-medium text-[#475569]">{periodLabel}</span></p>}
          {periodControl ? <div className="w-full min-w-0 @min-[40rem]:w-auto @min-[40rem]:min-w-[20rem]">{periodControl}</div> : null}
        </div>
        {summary === null ? <p role="status" className="text-[13px] leading-6 text-[#64748B]">Recorded activity history is unavailable for this temporary guest session. Current access information is shown when it can be verified.</p>
          : <div className="grid min-w-0 gap-3 @min-[40rem]:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] @min-[40rem]:gap-4">
            <section aria-labelledby="customer-activity-overview-title" className="min-w-0">
              <h2 id="customer-activity-overview-title" className="mb-2 text-base font-semibold">Activity Overview</h2>
              <div data-testid="activity-metrics-grid" className="grid min-w-0 grid-cols-2 gap-2 @min-[26rem]:grid-cols-3">
                {metrics.map(({ key, label }) => {
                  const reason = unavailableMetrics[key];
                  const value = key === "recordedActions" ? eventCount : summary[key] ?? (key === "pagesVisited" ? 0 : null);
                  const count = reason ? null : value;
                  const href = count === null ? undefined : metricLinks[key];
                  const content = <>
                    <span data-testid="activity-metric-label" className={"block break-words text-[12px] leading-5 text-[#64748B]" + (href ? " pr-3.5" : "")}>{label}</span>
                    <span data-testid="activity-metric-value" className="block break-words text-[20px] font-semibold leading-7 tabular-nums text-[#0F172A]">{count === null ? <UnavailableValue reason={reason}/> : count.toLocaleString("en-US")}</span>
                    {reason ? <span className="block text-[12px] leading-4 text-[#64748B]">Not available</span> : null}
                    {href ? <ArrowUpRight aria-hidden="true" size={13} className="absolute right-2 top-2 text-[#64748B]"/> : null}
                  </>;
                  const className = "relative min-w-0 rounded-lg border border-[#E2E8F0] px-2.5 py-1.5 " + (href ? "focus-ring hover:border-[#9DBBE7] hover:bg-[#F8FBFF]" : "bg-white");
                  return href ? <Link key={key} data-testid="activity-metric" href={href} aria-label={"View " + label.toLowerCase() + ": " + count}
                    title={key === "journeysTracked" ? "Distinct searches with verified journey activity." : undefined} className={className}>{content}</Link>
                    : <div key={key} data-testid="activity-metric" title={reason} className={className}>{content}</div>;
                })}
              </div>
            </section>
            <section aria-labelledby="customer-search-activity-title" className="min-w-0 border-t border-[#E2E8F0] pt-3 @min-[40rem]:border-l @min-[40rem]:border-t-0 @min-[40rem]:pl-4 @min-[40rem]:pt-0">
              <h2 id="customer-search-activity-title" className="mb-2 text-base font-semibold">Search Activity</h2>
              {searchProducts ? <dl aria-label="Searches by product" className="min-w-0 divide-y divide-[#F1F5F9]">
                {[
                  { label: "Flights", count: searchProducts.flights, Icon: Plane },
                  { label: "Hotels", count: searchProducts.hotels, Icon: Building2 },
                  { label: "Cars", count: searchProducts.cars, Icon: CarFront },
                  // The reader omits Packages when its count is zero.
                  { label: "Packages", count: searchProducts.packages ?? 0, Icon: null },
                  ...(searchProducts.other > 0 ? [{ label: "Other", count: searchProducts.other, Icon: null }] : []),
                ].map(({ label, count, Icon }) => <div key={label} className="flex min-w-0 items-center justify-between gap-3 py-1">
                  <dt className={"flex min-w-0 items-center gap-1.5 text-[12px] leading-5 text-[#64748B]" + (Icon ? "" : " pl-[18px]")}>
                    {Icon ? <Icon size={12} className="shrink-0" aria-hidden="true"/> : null}{label}
                  </dt>
                  <dd className="min-w-0 break-words text-right text-[14px] font-medium leading-5 tabular-nums text-[#0F172A]">{count.toLocaleString("en-US")}</dd>
                </div>)}
              </dl> : <p className="text-[13px] leading-5 text-[#64748B]">Search totals by product are unavailable.</p>}
            </section>
          </div>}
      </section>
      {children}
    </section>
  </div>;
}
