import { withAdminBehavioralPage } from "@/components/admin/withAdminBehavioralPage";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ChevronRight, Route } from "lucide-react";

import { AdminEmptyState } from "@/components/admin/AdminPageShell";
import { AdminIdentityReference } from "@/components/admin/AdminIdentityReference";
import { ActivityTimeline } from "@/components/admin/ActivityTimeline";
import { JourneyDateRangeFields } from "@/components/admin/JourneyDateRangeFields";
import { SearchMonitorSelect } from "@/components/admin/SearchMonitorSelect";
import { getAdminViewerTimeZone } from "@/lib/adminViewerTimeZone.server";
import { formatViewerTimestamp } from "@/lib/adminLocalTime";
import { decodeActivityJourneyReturn, encodeActivityJourneyReturn } from "@/lib/adminActivityJourneyNavigation";
import { journeyCalendarTimeZone } from "@/lib/adminJourneyDateRange";
import { identityJourneyHistoryHref, identityJourneyHistoryQuery, resetStaleIdentityJourneyDateCursor } from "@/lib/adminIdentityJourneyHistory";
import { activityHref, activityJourneyStages, validActivityIdentity, type ActivityFilters } from "@/lib/adminIdentityActivity";
import { journeyActivityLabels } from "@/lib/adminIdentityJourney";
import { safeActivityQueryParams } from "@/lib/adminActivityDateQuery";
import { getPublicEnvironment } from "@/lib/stagingSafety";
import { requireAdminSession } from "@/lib/auth-guards";
import { adminJourneys } from "@/services/adminJourneyService";
import { parseAdminJourneyQuery, type AdminJourneyScope } from "@/services/adminJourneyContract";
import { loadAdminIdentityActivity } from "@/services/adminIdentityActivityService";

export const metadata = { title: "Admin User Journey History" };

type RawQuery = Record<string, string | string[] | undefined>;
type PageProps = {
  params: Promise<{ kind: string; id: string }>;
  searchParams: Promise<RawQuery>;
};

const stages = activityJourneyStages.map(value => ({ value, label: journeyActivityLabels[value] }));
const observedStages = [...stages, { value: "PAGE_VIEW" as const, label: "Page visited" }];

const products = [
  { value: "", label: "All products" },
  { value: "FLIGHT", label: "Flights" },
  { value: "HOTEL", label: "Hotels" },
  { value: "CAR", label: "Cars" },
  { value: "PACKAGE", label: "Packages" },
];

const linkStyle = "inline-flex min-h-9 items-center gap-1.5 rounded-md border border-[#D8E1EC] bg-white px-3 text-[13px] font-medium text-[#004BB8] hover:bg-[#F8FAFC] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#004BB8]";
const one = (value: string | string[] | undefined) => typeof value === "string" ? value : "";

function metric(label: string, count: number) {
  return <div key={label} className="min-w-0 px-3 py-2 lg:border-r lg:border-[#E7ECF5] lg:last:border-r-0">
    <p className="text-[12px] text-[#64748B]">{label}</p>
    <p className="mt-1 text-[18px] font-medium tabular-nums text-[#020617]">{count.toLocaleString()}</p>
  </div>;
}

function detailHref(
  searchId: string,
  scope: AdminJourneyScope,
  returnPath: string,
) {
  const query = new URLSearchParams({ view: "search", from: scope.from, to: scope.to,
    environment: scope.environment, identity: scope.identity });
  for (const key of ["userId", "visitorId", "product", "provider", "stage"] as const) {
    const value = scope[key];
    if (value) query.set(key, value);
  }
  const back = encodeActivityJourneyReturn(returnPath);
  if (back) query.set("activityReturn", back);
  return "/admin/journeys/" + encodeURIComponent(searchId) + "?" + query.toString();
}

async function AdminIdentityJourneyHistoryPage({ params, searchParams }: PageProps) {
  const { kind, id } = await params;
  if (!validActivityIdentity(kind, id)) notFound();
  const route = "/admin/users/" + kind + "/" + encodeURIComponent(id);
  const session = await requireAdminSession(route + "/journeys");
  const timeZone = await getAdminViewerTimeZone(session.user.id);
  const now = new Date();
  const raw = resetStaleIdentityJourneyDateCursor(await searchParams, now, timeZone);
  const calendarTimeZone = journeyCalendarTimeZone(raw, timeZone);
  const environment = getPublicEnvironment();
  const requested = identityJourneyHistoryQuery(kind, id, raw, now, environment, timeZone);
  const incomingReturn = decodeActivityJourneyReturn(raw.activityReturn);
  // Navigation context can never switch the selected identity.
  const backHref = incomingReturn && (
    incomingReturn === route + "/activity"
    || incomingReturn.startsWith(route + "/activity?")
    || incomingReturn === route + "/activity/all"
    || incomingReturn.startsWith(route + "/activity/all?")
  ) ? incomingReturn : route + "/activity/all";
  const returnLink = <Link href={backHref} className={linkStyle}><ArrowLeft size={15} aria-hidden="true" /> Back to Activity</Link>;

  if (!requested.ok) return <div className="min-w-0 space-y-4 bg-white">
    {returnLink}
    <AdminEmptyState title="Invalid journey filters"
      message="Choose a valid date range and filters, then try again."
      action={<Link href={route + "/journeys"} className={linkStyle}>Reset journey filters</Link>} />
  </div>;

  // Validate every scoped query before reading identity or activity. This also
  // pins a continuation to the selected user, date window and environment.
  const validated = parseAdminJourneyQuery(requested.input, "search-list", now, environment, undefined, calendarTimeZone);
  if (validated.status !== "ok") return <div className="min-w-0 space-y-4 bg-white">
    {returnLink}
    <AdminEmptyState title="Invalid journey filters"
      message="The selected date range, filter or history page is not valid for this visitor."
      action={<Link href={route + "/journeys"} className={linkStyle}>Return to journey history</Link>} />
  </div>;

  const scope = validated.data.scope;
  const activityFilters: ActivityFilters = {
    tab: "all", stage: scope.stage ?? "all", product: scope.product ?? "all",
    from: scope.from, to: scope.to, q: "", order: "newest",
  };
  // The existing reader establishes whether this is a registered account,
  // consented guest, or essential-only operational session. Never infer it
  // from the record's UUID or from a zero journey count.
  const identity = await loadAdminIdentityActivity(
    kind, id, activityFilters, one(raw.activityCursor) || undefined, "page",
  );
  if (identity.status === "not_found") notFound();
  if (identity.status !== "ok") return <div className="min-w-0 space-y-4 bg-white">
    {returnLink}
    <AdminEmptyState title="Journey history unavailable"
      message={identity.status === "invalid_cursor"
        ? "This activity page link is no longer valid. Reopen the visitor's journey history."
        : "The identity activity reader is temporarily unavailable. This does not mean there is no history."}
      action={<Link href={route + "/journeys"} className={linkStyle}>Retry history</Link>} />
  </div>;

  const operational = identity.data.source === "operational" || (identity.data.source === "profile" && !identity.data.analyticsAvailable);
  // Account actions remain in the same identity's complete Activity history.
  // Do not load a second unbounded timeline or infer a journey association.
  const backContext = safeActivityQueryParams(Object.fromEntries(new URL(backHref, "https://admin.kurioticket.invalid").searchParams));
  const accountActivityRange = requested.range === "90d" ? "custom" : requested.range;
  const accountActivityHref = activityHref(route + "/activity/all", backContext, {
    range: accountActivityRange,
    from: accountActivityRange === "custom" ? scope.from : null,
    to: accountActivityRange === "custom" ? scope.to : null,
    tab: "all", stage: "ACCOUNT_ACTIVITY", product: scope.product ?? null,
    interface: null,
    q: null, cursor: null, order: null,
  });
  const accountActivityLabel = kind === "user" ? "View account activity" : "View other activity";
  const unassociatedActivityHref = activityHref(route + "/activity/all", backContext, {
    range: accountActivityRange,
    from: accountActivityRange === "custom" ? scope.from : null,
    to: accountActivityRange === "custom" ? scope.to : null,
    tab: "journeys", stage: scope.stage ?? null, product: scope.product ?? null,
    interface: null, q: null, cursor: null, order: null,
  });
  const list = operational ? null : await adminJourneys.listSearchJourneys(requested.input, calendarTimeZone);
  const summary = list?.status === "ok" ? list.data.summary : null;
  const filterContext = { ...raw, range: requested.range };
  const preserved = identityJourneyHistoryHref(kind, id, filterContext);
  const returnToken = encodeActivityJourneyReturn(backHref);
  const returnQuery = new URL(preserved, "https://admin.kurioticket.invalid");
  if (returnToken && !returnQuery.searchParams.has("activityReturn")) {
    returnQuery.searchParams.set("activityReturn", returnToken);
  }
  const returnPath = returnQuery.pathname + returnQuery.search;

  const nextOperationalHref = operational && identity.data.nextCursor
    ? identityJourneyHistoryHref(kind, id, {
        ...filterContext, ...(calendarTimeZone ? {} : { from: scope.from, to: scope.to }),
        activityCursor: identity.data.nextCursor,
      })
    : null;

  return <div className="min-w-0 space-y-5 bg-white pb-5 text-[#020617]">
    <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-[13px] text-[#475569]">
      <Link href={backHref} className="inline-flex items-center gap-1 hover:text-[#004BB8] focus-visible:outline-2">
        <ArrowLeft size={15} aria-hidden="true" /> Activity
      </Link>
      <span aria-hidden="true">/</span>
      <span className="font-medium text-[#020617]">Journey history</span>
    </nav>
    <section aria-label="Selected visitor" className="min-w-0 rounded-xl border border-[#D8E1EC] bg-white p-4 sm:p-5">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-[#F1F5F9] text-[#334155]"><Route size={18} aria-hidden="true" /></span>
          <div className="min-w-0">
            <h1 className="text-[19px] font-semibold leading-7">Journey history</h1>
            <p className="mt-1 break-words text-[13px] text-[#475569]">{identity.data.title}</p>
          </div>
        </div>
      </div>
      <div className="mt-3">
        <AdminIdentityReference kind={kind} id={id} href={route + "/activity"} />
      </div>
      <p className="mt-3 text-[12px] leading-5 text-[#64748B]">
        {operational
          ? "This essential-only guest session contains recorded operational activity."
          : "Each row represents one search with verified journey activity in the selected period."}
      </p>
      {summary ? (
        <section aria-label="Selected visitor journey summary" className="mt-4 grid min-w-0 grid-cols-2 border-t border-[#E7ECF5] pt-2 sm:grid-cols-3 lg:grid-cols-5">
          {[
            ["Tracked searches", summary.searches],
            ["Results viewed", summary.resultsViewed],
            ["Offers selected", summary.offersSelected],
            ["Provider handoffs", summary.providerHandoffs],
            ["Recorded events", summary.events],
          ].map(([label, value]) => metric(String(label), Number(value)))}
        </section>
      ) : null}
    </section>

    <form action={route + "/journeys"} method="get" aria-label="Filter this visitor's journeys"
      className="grid min-w-0 grid-cols-1 items-center gap-2 border-y border-[#D8E1EC] py-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.2fr)_repeat(2,minmax(0,1fr))_125px]">
      {returnToken ? <input type="hidden" name="activityReturn" value={returnToken}/> : null}
      <JourneyDateRangeFields initialRange={requested.range}
        initialFrom={one(raw.from) || (requested.range === "custom" ? scope.from : "")}
        initialTo={one(raw.to) || (requested.range === "custom" ? scope.to : "")}
        now={now.toISOString()} timeZone={timeZone} />
      <SearchMonitorSelect label="Product" name="product" appearance="fare"
        value={one(raw.product)} options={products} truncateLabel />
      <SearchMonitorSelect label="Observed stage" name="stage" appearance="fare"
        value={one(raw.stage)} options={[
          { value: "", label: "All observed stages" }, ...stages,
        ]} truncateLabel />
      <button type="submit" className="inline-flex h-10 w-full items-center justify-center whitespace-nowrap rounded-lg bg-[#004BB8] px-3 text-[13px] font-medium text-white hover:bg-[#003D97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#004BB8]">
        Apply filters
      </button>
    </form>

    {operational ? (
      <section aria-label="Operational guest session history" className="min-w-0 rounded-xl border border-[#E2E8F0] p-4">
        <h2 className="mb-2 text-[16px] font-semibold">Recorded session activity</h2>
        <ActivityTimeline timeZone={timeZone} events={identity.data.events} nextHref={nextOperationalHref}
          environment={environment} order="newest" />
      </section>
    ) : list?.status !== "ok" ? (
      <AdminEmptyState title="Journey records unavailable"
        message="The journey reader could not return the selected visitor's records. No missing records have been treated as zero." />
    ) : list.data.items.length === 0 ? (
      <AdminEmptyState title="No tracked searches in this range"
        message="Searches with verified journey activity will appear here."
        action={<Link href={accountActivityHref} className={linkStyle}>{accountActivityLabel} <ChevronRight size={14} aria-hidden="true"/></Link>}
      />
    ) : (
      <section aria-label="Selected visitor journey records" className="min-w-0">
        <h2 className="pb-3 text-[16px] font-semibold">Tracked search journeys</h2>
        <div className="admin-responsive-records min-w-0" role="region" aria-label="Journey history table" tabIndex={0}>
          <table className="w-full min-w-0 table-fixed text-left text-[13px]">
            <colgroup><col className="w-[23%]" /><col className="w-[10%]" /><col className="w-[19%]" />
              <col className="w-[13%]" /><col className="w-[24%]" /><col className="w-[11%]" /></colgroup>
            <thead className="border-b border-[#D8E1EC] text-[11px] uppercase text-[#475569]">
              <tr>
                {["Search", "Product", "Original identity", "Providers", "Observed stages", "Action"].map(label =>
                  <th key={label} scope="col" className="px-3 py-3 font-medium">{label}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E7ECF5]">
              {list.data.items.map(item => (
                <tr key={item.id} data-users-refresh-anchor={item.id} className="align-top hover:bg-[#F8FAFC]">
                  <td data-label="Search" className="px-3 py-3">
                    {item.route ? <p className="font-medium">{item.route}</p> : null}
                    <p className="text-[12px] text-[#64748B]">{formatViewerTimestamp(item.searchedAt, timeZone)}</p>
                    <p className="mt-1 text-[11px] text-[#64748B]">Search History ID</p>
                    <Link href={"/admin/searches/" + encodeURIComponent(item.id) + "?" + new URLSearchParams({ environment })}
                      className="block text-[11px] text-[#004BB8] hover:underline"
                      aria-label={"Search History ID " + item.id}>{item.id}</Link>
                  </td>
                  <td data-label="Product" className="break-words px-3 py-3 text-[#334155]">{item.product[0] + item.product.slice(1).toLowerCase()}</td>
                  <td data-label="Original identity" className="min-w-0 px-3 py-3">
                    <p className="mb-1 text-[12px] text-[#475569]">{item.originalIdentity === "guest" ? "Guest" : "Registered"}</p>
                    <AdminIdentityReference
                      kind={item.originalIdentity === "guest" ? "guest" : "user"}
                      id={item.originalIdentity === "guest" ? item.identity.visitorId : item.identity.userId}
                      href={item.originalIdentity === "registered" || item.identity.kind === "guest" ? route + "/activity" : null}
                    />
                    {item.originalIdentity === "registered" ? <AdminIdentityReference kind="visitor" id={item.identity.visitorId} /> : null}
                  </td>
                  <td data-label="Providers" className="break-words px-3 py-3 text-[#334155]">
                    {item.providers.join(", ") || "—"}
                    {item.providerCount > item.providers.length ? " +" + (item.providerCount - item.providers.length) : ""}
                  </td>
                  <td data-label="Observed stages" className="px-3 py-3">
                    <p className="mb-1 text-[12px] text-[#475569]">{item.eventCount} recorded {item.eventCount === 1 ? "event" : "events"}</p>
                    <div className="flex flex-wrap gap-1.5">
                      {observedStages.filter(stage => item.stages[stage.value]).map(stage => (
                        <span key={stage.value} className="rounded-md border border-[#D8E1EC] px-1.5 py-1 text-[11px] text-[#475569]">
                          {stage.label} · {item.stages[stage.value]}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td data-label="Action" className="px-3 py-3">
                    <Link href={detailHref(item.id, list.data.scope, returnPath)}
                      className="inline-flex min-h-8 items-center gap-1 text-[12px] font-medium text-[#004BB8] hover:underline focus-visible:outline-2">
                      View journey <ChevronRight size={14} className="shrink-0" aria-hidden="true" />
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {list.data.nextCursor ? <div className="flex justify-end border-t border-[#E7ECF5] pt-3">
          <Link className={linkStyle} href={identityJourneyHistoryHref(kind, id, {
            ...filterContext, ...(calendarTimeZone ? {} : { from: list.data.scope.from, to: list.data.scope.to }),
          }, list.data.nextCursor)}>Next journeys <ChevronRight size={14} aria-hidden="true" /></Link>
        </div> : null}
      </section>
    )}
    {summary && summary.unassociatedEvents > 0 ? <aside className="min-w-0 rounded-lg bg-[#F8FAFC] px-4 py-3 text-[13px] leading-5 text-[#64748B]">
      {summary.unassociatedEvents} {summary.unassociatedEvents === 1 ? "event is" : "events are"} outside a tracked search. Review <Link href={unassociatedActivityHref} className="text-[#004BB8] hover:underline">all journey activity</Link>.
    </aside> : null}
    {!operational && list?.status === "ok" && list.data.items.length > 0 ? <aside aria-label="Account activity" className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-lg bg-[#F8FAFC] px-4 py-3">
      <p className="min-w-0 text-[13px] leading-5 text-[#64748B]">{kind === "user" ? "Saved items, alert changes and other account actions recorded separately are available in All activity." : "Other recorded actions for this guest are available in All activity."}</p>
      <Link href={accountActivityHref} className={linkStyle}>{accountActivityLabel} <ChevronRight size={14} aria-hidden="true"/></Link>
    </aside> : null}
  </div>;
}

export default withAdminBehavioralPage("/admin/users/[kind]/[id]/journeys", AdminIdentityJourneyHistoryPage);
