import { withAdminBehavioralPage } from "@/components/admin/withAdminBehavioralPage";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { AdminCustomerActivityWorkspace } from "@/components/admin/AdminCustomerActivityWorkspace";
import { AdminCookiePreferences } from "@/components/admin/AdminCookiePreferences";
import { loadAdminGuestCookiePreferences, loadAdminGuestCanonicalVisitor } from "@/services/adminGuestCookiePreferences";
import { getPublicEnvironment } from "@/lib/stagingSafety";
import { AdminLiveGuestActivity } from "@/components/admin/AdminLiveGuestActivity";

import { AdminIdentityReference } from "@/components/admin/AdminIdentityReference";
import { UserStatusActions } from "@/components/admin/UserStatusActions";
import { GuestTrackingActions } from "@/components/admin/GuestTrackingActions";
import { AdminEmptyState } from "@/components/admin/AdminPageShell";
import { AdminUnifiedActivityList, type AccessPreview } from "@/components/admin/AdminUnifiedActivityList";
import { AdminActivityAccessSummary } from "@/components/admin/AdminActivityAccessSummary";
import { ActivityFiltersBar } from "@/components/admin/ActivityFiltersBar";
import { platformLabel } from "@/components/admin/AdminIdentityDeviceAccess";
import { loadAdminGuestAccessHistory } from "@/services/adminGuestAccessService";
import { AdminRecordedGuestLocation } from "@/components/admin/AdminRecordedGuestLocation";
import { loadAdminGuestRecordedLocations, latestGuestRecordedLocation } from "@/services/adminGuestRecordedLocationsService";
import { loadAdminDeviceSessions } from "@/services/adminDeviceSessionsService";
import { pageHistoryHrefFromActivity } from "@/lib/adminPageHistory";
import { deviceHistoryHrefFromActivity } from "@/lib/adminDeviceHistory";
import { getAdminViewerTimeZone } from "@/lib/adminViewerTimeZone.server";
import { safeActivityQueryParams } from "@/lib/adminActivityDateQuery";
import { normalizeLiveUserActivityQuery, liveActivityQueryParams } from "@/lib/adminActivityLiveQuery";
import { adminUsersActivityReturn } from "@/lib/adminUsersNavigation";
import { ADMIN_REPORTING_RANGE_LABELS, isAdminReportingRange } from "@/lib/adminReportingRanges";
import { journeyHistoryHrefFromActivity } from "@/lib/adminActivityOverview";
import { requireAdminSession } from "@/lib/auth-guards";
import { getAdminEmails } from "@/lib/env";
import { withOptionalDb } from "@/lib/prisma";
import { activityHref, parseActivityFilters, validActivityIdentity, type ActivityFilters } from "@/lib/adminIdentityActivity";
import { loadAdminIdentityActivity } from "@/services/adminIdentityActivityService";
import { canReadAdminAudit } from "@/services/adminAuditReadService";
import { getAdminBehavioralViewerScope } from "@/services/adminBehavioralPolicy";

export const metadata = { title: "Admin Customer Activity" };
// Live session reads must not be served from a static route cache.
export const dynamic = "force-dynamic";
type Params = { kind: string; id: string };
type RawQuery = Record<string, string | string[] | undefined>;
type PageProps = { params: Promise<Params>; searchParams: Promise<RawQuery> };

const buttonClass = "focus-ring inline-flex items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-[13px] font-medium text-[#004BB8] hover:bg-[#F8FAFC]";

function RegisteredManage({ id, email, role, status, actorId }: {
  id: string; email: string | null; role: string; status: string; actorId: string;
}) {
  const protectedAccount = Boolean(email && getAdminEmails().some(
    adminEmail => adminEmail.toLowerCase().trim() === email.toLowerCase().trim()
  ));
  return <UserStatusActions
    userId={id} email={email} role={role} status={status}
    isSelf={actorId === id} isProtectedAdmin={protectedAccount}
  />;
}

/**
 * Activity history may fail independently of the identity database.
 * Keep existing account administration reachable on an Activity error page
 * without bypassing its separate API authorization, roles or account guards.
 */
async function fallbackManage(kind: string, id: string, actorId: string): Promise<React.ReactNode> {
  return withOptionalDb<React.ReactNode>(async db => {
    if (kind === "user") {
      const account = await db.user.findUnique({
        where: { id }, select: { id: true, email: true, role: true, status: true },
      });
      return account ? <RegisteredManage
        id={account.id} email={account.email} role={account.role}
        status={account.status} actorId={actorId}
      /> : null;
    }
    return null;
  }, null);
}

async function AdminIdentityActivityPage({ params, searchParams }: PageProps) {
  const { kind, id } = await params;
  // Only a current, server-verified existing owner can leave the live fallback.
  if (kind === "live-guest") return <AdminLiveGuestActivity reference={id} input={await searchParams}/>;
  if (!validActivityIdentity(kind, id)) notFound();
  const session = await requireAdminSession("/admin/users/" + kind + "/" + id + "/activity");
  const timeZone = await getAdminViewerTimeZone(session.user.id);
  const now = new Date();
  const raw = normalizeLiveUserActivityQuery({ ...(await searchParams), cursor: undefined }, now, timeZone);
  const basePath = "/admin/users/" + kind + "/" + encodeURIComponent(id) + "/activity";
  // Preserve existing filtered Activity bookmarks at the new full-history route.
  // Never silently broaden an invalid query, or reintroduce old cursor semantics.
  const hasDetailFilter = ["tab", "stage", "product", "interface", "q"].some(key =>
    typeof raw[key] === "string" && raw[key] !== "" && raw[key] !== "all");
  if (hasDetailFilter && !Object.values(raw).some(Array.isArray)) {
    redirect(activityHref(basePath + "/all", safeActivityQueryParams(raw), { cursor: null, order: null }));
  }
  const filtersResult = parseActivityFilters(raw, timeZone);
  const origin = adminUsersActivityReturn(raw, timeZone);
  const backHref = origin.href;
  const queryParams = liveActivityQueryParams(raw);
  if (kind === "guest" && filtersResult.ok) {
    const canonical = await loadAdminGuestCanonicalVisitor(id, getPublicEnvironment());
    if (canonical && validActivityIdentity("guest", canonical)) redirect(activityHref("/admin/users/guest/" + encodeURIComponent(canonical) + "/activity", queryParams, { cursor: null, order: null }));
  }
  if (!filtersResult.ok) return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <Link href={backHref} className={buttonClass}><ArrowLeft size={16} /> Back to Users</Link>
      <div aria-label="Identity management">{await fallbackManage(kind, id, session.user.id)}</div>
    </div>
    <AdminEmptyState title="Invalid activity filters" message={filtersResult.error}
      action={<Link className={buttonClass} href={basePath}>Reset activity filters</Link>} />
  </div>;
  const filters: ActivityFilters = filtersResult.filters;
  const result = await loadAdminIdentityActivity(kind, id, filters, undefined, "summary", undefined, canReadAdminAudit, getAdminBehavioralViewerScope);
  if (result.status === "not_found") notFound();
  if (result.status !== "ok") return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <Link href={backHref} className={buttonClass}><ArrowLeft size={16} /> Back to Users</Link>
      <div aria-label="Identity management">{await fallbackManage(kind, id, session.user.id)}</div>
    </div>
    <AdminEmptyState title={result.status === "invalid_cursor" ? "Activity page link expired" : "Activity data unavailable"}
      message={result.status === "invalid_cursor" ? "The pagination link does not match this customer or the selected filters." : "The activity reader is temporarily unavailable. This does not mean there is no customer history."}
      action={<Link className={buttonClass} href={activityHref(basePath, queryParams, { cursor: null, order: null })}>Return to newest activity</Link>} />
  </div>;
  const data = result.data;
  const environment = data.environment;
  const sessionOnly = data.source === "operational";
  const operational = sessionOnly || data.source === "profile";
  const [deviceSessions, guestAccess, locations, cookiePreferences] = await Promise.all([
    kind === "user" ? loadAdminDeviceSessions(id, timeZone, now, "all") : null,
    kind === "guest" ? loadAdminGuestAccessHistory(id, { range: "all", page: 1 }, timeZone, now) : null,
    kind === "guest" ? loadAdminGuestRecordedLocations([id], { range: "all", page: 1 }, environment, now, timeZone) : null,
    loadAdminGuestCookiePreferences(id, data.source, environment),
  ]);
  const recordedLocation = latestGuestRecordedLocation(locations, id);
  const activityReturn = activityHref(basePath, queryParams, {});
  const range = typeof raw.range === "string" ? raw.range : "today";
  // Keep the reporting window while letting page visits ignore travel-specific filters.
  const pageFilters: ActivityFilters = { ...filters, tab: "pages", stage: "all", product: "all", q: "", order: "newest" };
  const pagesHref = pageHistoryHrefFromActivity(kind, id, pageFilters, typeof raw.range === "string" ? raw.range : undefined, activityReturn);
  const accessHref = deviceHistoryHrefFromActivity(kind, id, filters, range, activityReturn, timeZone);
  const latestDevice = deviceSessions?.status === "ok" ? deviceSessions.sessions[0] : undefined;
  const latestGuest = guestAccess?.status === "ok" ? guestAccess.records[0] : undefined;
  const access: AccessPreview | null = latestDevice
    ? { at: latestDevice.lastSeenAt, href: accessHref, detail: [platformLabel(latestDevice), latestDevice.deviceLabel, latestDevice.os, latestDevice.browser, latestDevice.locationLabel ?? "Location unavailable"].filter(Boolean).join(" · ") }
    : latestGuest ? { at: latestGuest.at, href: accessHref, detail: [latestGuest.platform, latestGuest.deviceLabel, latestGuest.os, latestGuest.browser, latestGuest.locationLabel ?? "Location unavailable"].filter(Boolean).join(" · ") }
    : null;
  const recentEvents = data.events;
  const allHref = activityHref(basePath + "/all", queryParams, { cursor: null });
  const activityMetricHref = (tab: string, stage?: string) => activityHref(basePath + "/all", queryParams, { tab, stage: stage ?? null, cursor: null });
  const unsupported = data.source === "profile" ? "Optional activity is available separately only with verified analytics consent." : "Not collected for this essential guest session.";

  return <AdminCustomerActivityWorkspace
    backHref={backHref} backLabel={origin.label}
    title={sessionOnly ? "Guest session" : kind === "guest" ? "Guest" : data.title}
    badge={sessionOnly ? "Operational session" : kind === "guest" ? "Guest" : "Registered account"}
    cookiePreferences={<AdminCookiePreferences analytics={cookiePreferences} timeZone={timeZone}/>}
    accountStatus={kind === "user" ? data.status === "ACTIVE" ? "Account enabled" : "Account " + data.status.toLowerCase().replaceAll("_", " ") : undefined}
    coverage={operational ? "operational" : kind === "guest" ? "consented" : "registered"}
    avatar={(kind === "guest" ? "G" : (data.title || "U").slice(0,1)).toUpperCase()}
    firstLabel={kind === "user" ? "Joined" : sessionOnly ? "First recorded activity" : "Identity created"}
    firstSeenAt={data.firstSeenAt} lastSeenAt={data.lastSeenAt} lastSeenAvailable={data.lastSeenAvailable}
    eventCount={data.summary.recordedActions ?? null}
    summary={data.summary} timeZone={timeZone}
    periodLabel={isAdminReportingRange(range) ? ADMIN_REPORTING_RANGE_LABELS[range] : range}
    periodControl={<ActivityFiltersBar compact path={basePath} directory={queryParams.directory ?? ""} usersReturn={queryParams.usersReturn}
      timeZone={timeZone} now={now.toISOString()} tabs={null}
      initial={{tab:"all",q:"",product:"all",stage:"all",order:"newest",from:filters.from,to:filters.to,range}}/>}
    metricLinks={{searches:activityMetricHref("searches","SEARCH_COMPLETED"),resultsViewed:activityMetricHref("searches","RESULTS_VIEWED"),
      offersSelected:activityMetricHref("selections","OFFER_SELECTED"),providerHandoffs:activityMetricHref("handoffs"),
      journeysTracked:journeyHistoryHrefFromActivity(kind,id,filters,range,activityReturn),pagesVisited:pagesHref}}
    unavailableMetrics={operational ? {resultsViewed:unsupported,offersSelected:unsupported,journeysTracked:unsupported,pagesVisited:unsupported} : undefined}
    accessContext={<AdminActivityAccessSummary access={access} href={accessHref} timeZone={timeZone}
      unavailable={kind === "user" ? deviceSessions?.status !== "ok" : guestAccess?.status !== "ok"}
      location={kind === "guest" ? <AdminRecordedGuestLocation location={recordedLocation} timeZone={timeZone}/> : null}/>}
    identityDetails={<>
      {data.email ? <p className="mt-1 break-words text-sm text-[#475569] [overflow-wrap:anywhere]">{data.email}</p> : null}
      <div className="mt-1.5"><AdminIdentityReference kind={sessionOnly ? "session" : kind} id={id} /></div>
      {data.analyticsVisitorId ? <Link href={activityHref("/admin/users/guest/" + encodeURIComponent(data.analyticsVisitorId) + "/activity", queryParams, { cursor: null })} className="mt-1 inline-flex text-[13px] font-medium text-[#004BB8] hover:underline">View consented analytics activity</Link> : null}
    </>}
    management={kind === "user"
      ? <RegisteredManage id={id} email={data.email} role={data.role || "USER"} status={data.status} actorId={session.user.id}/>
      : data.source === "visitor" ? <GuestTrackingActions visitorId={id} backHref={backHref} /> : null}>
      {!sessionOnly && data.operationalSessions !== undefined ? <section aria-label="Recorded search sessions" className="min-w-0 border-y border-[#E2E8F0] py-3">
        <h2 className="text-[15px] font-semibold text-[#0F172A]">Recorded search sessions</h2>
        {data.operationalSessions === null ? <p className="mt-2 text-[13px] text-[#64748B]">Session history unavailable.</p> : <>
          <p className="mt-1 text-[13px] text-[#64748B]">{data.operationalSessions.total.toLocaleString()} verified sessions in this period{data.operationalSessions.total > data.operationalSessions.sessions.length ? " · Latest 20 shown" : ""}</p>
          {data.operationalSessions.sessions.length ? <div className="mt-2 divide-y divide-[#E2E8F0]">
            {data.operationalSessions.sessions.map(record => <div key={record.id} data-testid="profile-operational-session" className="flex min-w-0 flex-wrap items-start justify-between gap-3 py-2 text-[13px]">
              <div className="min-w-0">
                <AdminIdentityReference kind="session" id={record.id}/>
                <p className="mt-1 text-[12px] text-[#64748B]"><time dateTime={record.firstSeenAt.toISOString()}>{new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone }).format(record.firstSeenAt)}</time> · {record.searches.toLocaleString()} searches · {record.handoffs.toLocaleString()} handoffs</p>
              </div>
              <span className="shrink-0 text-[12px] text-[#475569]">{+record.expiresAt > +now ? "Active" : "Expired"}</span>
            </div>)}
          </div> : <p className="mt-2 text-[13px] text-[#64748B]">No verified search sessions recorded.</p>}
        </>}
      </section> : null}
      <AdminUnifiedActivityList events={recentEvents} timeZone={timeZone} environment={environment} identity={operational ? undefined : { kind, id }} now={now}
        overview pagesHref={!operational ? pagesHref : undefined}
        allHref={allHref} returnHref={activityReturn}/>
  </AdminCustomerActivityWorkspace>;
}

export default withAdminBehavioralPage("/admin/users/[kind]/[id]/activity", AdminIdentityActivityPage);
