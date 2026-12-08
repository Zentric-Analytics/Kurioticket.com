import { withAdminBehavioralPage } from "@/components/admin/withAdminBehavioralPage";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ChevronLeft, ChevronRight, Clock3 } from "lucide-react";
import { getAdminViewerTimeZone } from "@/lib/adminViewerTimeZone.server";
import { formatAdminTimeZoneLabel } from "@/lib/adminLocalTime";
import { requireAdminSession } from "@/lib/auth-guards";
import { validActivityIdentity } from "@/lib/adminIdentityActivity";
import { historyDirectoryReturnHref } from "@/lib/adminHistoryDirectory";
import { AdminGuestAccessHistory } from "@/components/admin/AdminGuestAccessHistory";
import { activityJourneyReturnHref } from "@/lib/adminActivityJourneyNavigation";
import { deviceHistoryHref, parseDeviceHistoryQuery, DEVICE_HISTORY_PAGE_SIZE } from "@/lib/adminDeviceHistory";
import { loadAdminFullDeviceHistory, type AdminDeviceSession } from "@/services/adminDeviceSessionsService";
import { AdminDeviceHistoryAutoRefresh } from "@/components/admin/AdminDeviceHistoryAutoRefresh";
import { platformLabel, sourceIcon, deviceValue } from "@/components/admin/AdminIdentityDeviceAccess";
import { AdminEmptyState } from "@/components/admin/AdminPageShell";
import { AdminDeviceHistoryFilters } from "@/components/admin/AdminDeviceHistoryFilters";
import { recordedDeviceSessionStatus, recordedDeviceSignOutReason } from "@/lib/adminDeviceSessionStatus";
import { AdminIdentityReference } from "@/components/admin/AdminIdentityReference";
import { AdminNetworkLocation } from "@/components/admin/AdminNetworkLocation";
import { AdminIpAddressField } from "@/components/admin/AdminNetworkIpAccess";

export const metadata = { title: "Admin Device & Access History" };
type RawQuery = Record<string, string | string[] | undefined>;
type Props = { params: Promise<{ kind: string; id: string }>; searchParams: Promise<RawQuery> };
const linkClass = "focus-ring inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 text-[12px] font-medium text-[#004BB8] hover:bg-[#F8FAFC]";
const format = (date: Date, timeZone: string) => new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
  hour12: false, timeZone,
}).format(date);

/** Render the same verified session status on desktop and mobile. */
function VerifiedDeviceStatus({ session, observedAt, onlineSessionIds, validSessionIds }: {
  session: AdminDeviceSession; observedAt: Date;
  onlineSessionIds: ReadonlySet<string> | null; validSessionIds: ReadonlySet<string> | null;
}) {
  const presence = onlineSessionIds === null || validSessionIds === null || !validSessionIds.has(session.id)
    ? "unavailable" : onlineSessionIds.has(session.id) ? "online" : "offline";
  const status = recordedDeviceSessionStatus(session, observedAt, presence);
  const explanation = status === "Active" ? "Verified online in the last 90 seconds"
    : status === "Inactive" ? "No verified online presence in the last 90 seconds"
    : status === "Unknown" ? "Live device presence could not be verified"
    : status === "Expired" ? "Session expired" : "Session signed out or ended by a security action";
  return <span title={explanation}
    className={"inline-flex items-center gap-1.5 font-medium " +
      (status === "Active" ? "text-[#15803D]" : "text-[#334155]")}>
    {status === "Active" ? <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-[#16A34A]" /> : null}
    {status}
  </span>;
}

async function AdminDeviceHistoryPage({ params, searchParams }: Props) {
  const { kind, id } = await params;
  if (!validActivityIdentity(kind, id)) notFound();
  const path = "/admin/users/" + kind + "/" + encodeURIComponent(id);
  const session = await requireAdminSession(path + "/devices");
  const timeZone = await getAdminViewerTimeZone(session.user.id);
  const observedAt = new Date();
  const raw = await searchParams;
  const activityPath = path + "/activity";
  const incoming = typeof raw.activityReturn === "string" ? raw.activityReturn : "";
  const directoryReturn = historyDirectoryReturnHref("devices", incoming);
  const safeActivity = activityJourneyReturnHref(incoming);
  const activityReturn = safeActivity && (safeActivity === activityPath || safeActivity.startsWith(activityPath + "?") || safeActivity === activityPath + "/all" || safeActivity.startsWith(activityPath + "/all?"))
    ? safeActivity : activityPath;
  const backHref = directoryReturn ?? activityReturn;
  const backLabel = directoryReturn ? "Back to Device & Access" : "Back to Activity";
  const parsed = parseDeviceHistoryQuery(raw);
  if (!parsed.ok) return <div className="min-w-0 space-y-4 bg-white">
    <Link href={backHref} className={linkClass}><ArrowLeft size={15} aria-hidden="true"/> {backLabel}</Link>
    <AdminEmptyState title="Invalid device history filters" message={parsed.error}
      action={<Link href={path + "/devices?" + new URLSearchParams({ activityReturn: backHref }).toString()} className={linkClass}>Reset device filters</Link>} />
  </div>;
  const query = parsed.query;
  if (kind === "guest") return <AdminGuestAccessHistory timeZone={timeZone} now={observedAt} id={id} query={query} path={path + "/devices"} backHref={backHref} backLabel={backLabel}/>;
  // Only authenticated accounts enter the canonical account session reader.
  const result = await loadAdminFullDeviceHistory(id, query, timeZone, observedAt);
  if (result.status === "not_found") notFound();
  if (result.status === "unavailable") return <div className="min-w-0 space-y-4">
    <Link href={backHref} className={linkClass}><ArrowLeft size={15} aria-hidden="true"/> {backLabel}</Link>
    <AdminEmptyState title="Device history unavailable"
      message="Stored device sessions could not be loaded. This does not mean that the account has no history."
      action={<Link href={deviceHistoryHref(path + "/devices", query, {}, backHref)} className={linkClass}>Retry</Link>} />
  </div>;

  const totalPages = Math.max(1, Math.ceil(result.total / DEVICE_HISTORY_PAGE_SIZE));
  const pagePath = path + "/devices";
  const onlineSessionIds = result.onlineSessionIds === null ? null : new Set(result.onlineSessionIds);
  const validSessionIds = result.validSessionIds === null ? null : new Set(result.validSessionIds);
  return <div className="min-w-0 space-y-5 bg-white pb-6 text-[#0F172A]">
    <AdminDeviceHistoryAutoRefresh />
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2 text-[13px]">
      <Link href={backHref} className="focus-ring inline-flex items-center gap-1.5 text-[#004BB8] hover:underline">
        <ArrowLeft size={15} aria-hidden="true"/> {backLabel}
      </Link>
    </nav>
    <section className="min-w-0 space-y-4 rounded-xl border border-[#E2E8F0] bg-white p-3 sm:p-5"
      aria-label="Full device and access history">
      <header className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-[19px] font-semibold">Device &amp; Access History</h1>
          <p className="mt-1 break-words text-[13px] font-medium text-[#334155]">{result.owner.name || result.owner.email || "Registered account"}</p>
          {result.owner.name && result.owner.email ? <p className="mt-1 break-all text-[12px] text-[#64748B]">{result.owner.email}</p> : null}
          <div className="mt-1"><AdminIdentityReference kind="user" id={id} href={directoryReturn ? activityReturn : null} /></div>
          <p className="mt-1 text-[12px] text-[#64748B]">Recorded sessions · {formatAdminTimeZoneLabel(timeZone, observedAt)} · Online status updates automatically</p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-md bg-[#F8FAFC] px-2.5 py-1.5 text-[12px] text-[#475569]">
          <Clock3 size={14} aria-hidden="true"/>{result.total.toLocaleString()} matching sessions
        </span>
      </header>
      <AdminDeviceHistoryFilters timeZone={timeZone} key={query.range + ":" + (query.from ?? "") + ":" + (query.to ?? "") + ":" + (query.platform ?? "all")}
        path={pagePath} query={query} returnHref={backHref}/>
      {result.sessions.length === 0 ? <p role="status" className="rounded-lg bg-[#F8FAFC] px-4 py-7 text-center text-[13px] text-[#64748B]">
        {result.total === 0 ? "No device history matches this date range." : "No records on this page. Go to a previous page."}
      </p> : <>
        <div className="space-y-2 md:hidden" aria-label="Device history mobile records">
          {result.sessions.map(session => {
            const Icon = sourceIcon(session);
            return <article key={session.id} data-users-refresh-anchor={session.id} data-testid="device-history-row"
              className="space-y-1 rounded-lg border border-[#E2E8F0] p-3 text-[12px]">
              <p className="flex items-center gap-2 font-semibold"><Icon size={15} aria-hidden="true"/>{platformLabel(session)}</p>
              <p className="break-words text-[#475569]">{deviceValue(session.deviceLabel)} · {deviceValue(session.os)}</p>
              <p className="break-words text-[#64748B]">{session.client === "MOBILE" ? "In-app" : deviceValue(session.browser)}</p>
              <p className="break-words text-[#64748B]">
                <AdminNetworkLocation label={session.locationLabel} observedAt={session.locationObservedAt} timeZone={timeZone}
                  caption="Country"/>
                <AdminIpAddressField reference={session.ipReference}/>
              </p>
              <p className="tabular-nums text-[#64748B]">Last seen <time dateTime={session.lastSeenAt.toISOString()}>{format(session.lastSeenAt, timeZone)}</time></p>
              <p className="text-[#475569]">Status: <VerifiedDeviceStatus session={session} observedAt={observedAt} onlineSessionIds={onlineSessionIds} validSessionIds={validSessionIds} /></p>
              {session.revokedAt && recordedDeviceSignOutReason(session.revokeReason) ? <p className="text-[#64748B]">
                Reason: {recordedDeviceSignOutReason(session.revokeReason)}
              </p> : null}
            </article>;
          })}
        </div>
        <div className="admin-responsive-records hidden min-w-0 md:block"
          role="region" aria-label="Full device history table" tabIndex={0}>
          <table className="w-full min-w-0 table-fixed text-left text-[12px]">
            <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] uppercase text-[11px] text-[#64748B]">
              <tr>
                <th scope="col" className="w-[15%] px-3 py-3 font-medium">Platform</th>
                <th scope="col" className="w-[18%] px-3 py-3 font-medium">Device</th>
                <th scope="col" className="w-[10%] px-3 py-3 font-medium">OS</th>
                <th scope="col" className="w-[12%] px-3 py-3 font-medium">Browser</th>
                <th scope="col" className="w-[13%] px-3 py-3 font-medium">Country</th>
                <th scope="col" className="w-[17%] px-3 py-3 font-medium">Last seen</th>
                <th scope="col" className="w-[15%] px-3 py-3 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {result.sessions.map(session => {
                const Icon = sourceIcon(session);
                return <tr key={session.id} data-users-refresh-anchor={session.id} data-testid="device-history-row">
                  <td data-label="Platform" className="px-3 py-3"><span className="inline-flex items-center gap-1.5 font-medium"><Icon size={15} aria-hidden="true"/>{platformLabel(session)}</span></td>
                  <td data-label="Device" className="break-words px-3 py-3">{deviceValue(session.deviceLabel)}</td>
                  <td data-label="OS" className="px-3 py-3">{deviceValue(session.os)}</td>
                  <td data-label="Browser" className="px-3 py-3">{session.client === "MOBILE" ? "In-app" : deviceValue(session.browser)}</td>
                  <td data-label="Country" className="break-words px-3 py-3">
                    <AdminNetworkLocation label={session.locationLabel} observedAt={session.locationObservedAt} timeZone={timeZone}/>
                    <AdminIpAddressField reference={session.ipReference}/>
                  </td>
                  <td data-label="Last seen" className="break-words px-3 py-3 tabular-nums"><time dateTime={session.lastSeenAt.toISOString()}>{format(session.lastSeenAt, timeZone)}</time></td>
                  <td data-label="Status" className="px-3 py-3">
                    <VerifiedDeviceStatus session={session} observedAt={observedAt} onlineSessionIds={onlineSessionIds} validSessionIds={validSessionIds} />
                    {session.revokedAt && recordedDeviceSignOutReason(session.revokeReason) ? <span className="mt-1 block break-words text-[11px] leading-4 text-[#64748B]">
                      {recordedDeviceSignOutReason(session.revokeReason)}
                    </span> : null}
                  </td>
                </tr>;
              })}
            </tbody>
          </table>
        </div>
      </>}
      <nav aria-label="Device history pagination" className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] pt-3">
        <span className="text-[12px] text-[#64748B]">Page {query.page.toLocaleString()} of {totalPages.toLocaleString()}</span>
        <div className="flex gap-2">
          {query.page > 1 ? <Link href={deviceHistoryHref(pagePath, query, { page: query.page - 1 }, backHref)} className={linkClass}>
            <ChevronLeft size={14} aria-hidden="true"/>Previous</Link> : null}
          {result.hasNext ? <Link href={deviceHistoryHref(pagePath, query, { page: query.page + 1 }, backHref)} className={linkClass}>
            Next<ChevronRight size={14} aria-hidden="true"/></Link> : null}
        </div>
      </nav>
    </section>
  </div>;
}

export default withAdminBehavioralPage("/admin/users/[kind]/[id]/devices", AdminDeviceHistoryPage);
