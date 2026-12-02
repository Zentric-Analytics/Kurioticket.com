import { withAdminBehavioralPage } from "@/components/admin/withAdminBehavioralPage";
import Link from "next/link";
import { redirect } from "next/navigation";

import { AdminButton, AdminDataTable, AdminEmptyState, AdminFilterBar, AdminInput, AdminSelect, AdminStatusBadge } from "@/components/admin/AdminPageShell";
import { ProviderHandoffFilters } from "@/components/admin/ProviderHandoffFilters";
import { AdminRecordedIdentity } from "@/components/admin/AdminIdentityReference";
import { requireAdminApiSession } from "@/lib/admin";
import { activityCalendarRangeIssue } from "@/lib/adminActivityDateQuery";
import { resetStaleHandoffDateCursor, resolveHandoffDateRange, withHandoffDateScope } from "@/lib/adminHandoffDateRange";
import { buildHandoffProviderOptions } from "@/lib/adminHandoffProviderOptions";
import { getProviderIntegrationStatuses } from "@/services/travel/providerIntegrationStatus";
import { SearchMonitorSelect } from "@/components/admin/SearchMonitorSelect";
import { SearchWorkspacePanelFrame } from "@/components/admin/SearchWorkspacePanelFrame";
import { getAdminViewerTimeZone } from "@/lib/adminViewerTimeZone.server";
import { formatViewerTimestamp } from "@/lib/adminLocalTime";
import { handoffDetailHref, legacyUnlinkedHandoffsHref } from "@/lib/adminReferralHandoffNavigation";
import { handoffCorrelationReasonLabels } from "@/lib/adminHandoffPresentation";
import { providerHandoffCorrelationOptions } from "@/lib/adminProviderHandoffFilterUrl";
import { adminHandoffRoutePreview } from "@/lib/adminHandoffRoutePreview";
import { handoffNextPageHref, handoffPreviousPageHref } from "@/lib/adminHandoffPagination";
import { adminOperationalReads } from "@/services/adminOperationalReadService";

export const metadata = { title: "Admin Provider Handoffs" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

async function AdminRedirectsPage({ searchParams, embedded = false }: { embedded?: boolean; searchParams: SearchParams }) {
  const supplied = await searchParams;
  const now = new Date();
  if (!embedded && supplied.view === "unlinked") {
    const auth = await requireAdminApiSession();
    if (auth.response) return <AdminEmptyState title="Admin access required"
      message="Provider handoffs are restricted to configured ADMIN accounts." />;
    const timeZone = await getAdminViewerTimeZone(auth.session.user.id);
    const href = legacyUnlinkedHandoffsHref(supplied, now, timeZone);
    if (href) redirect(href);
    return <AdminEmptyState title="Invalid date window" message="Choose a reporting window from 1 to 90 days." />;
  }
  const timeZone = await getAdminViewerTimeZone();
  const dateWindow = resolveHandoffDateRange(supplied, now, timeZone);
  const raw = embedded ? supplied : resetStaleHandoffDateCursor(supplied, dateWindow);
  const backendRaw = embedded ? raw : withHandoffDateScope(raw, now, timeZone);
  const scopedRaw = dateWindow.range === "custom" ? { ...raw, range: "custom" } : backendRaw;
  const params = toParams(backendRaw);
  const unlinkedOnly = !embedded && params.get("correlation") === "unavailable";
  if (!params.has("limit")) params.set("limit", "50");
  const rangeIssue = dateWindow.range === "custom" ? activityCalendarRangeIssue(supplied, now, timeZone) : null;
  const result = rangeIssue
    ? { status: "invalid" as const, issues: [rangeIssue] }
    : await adminOperationalReads.handoffs.list(params);

  if (embedded) return (
    <>
      <SearchWorkspacePanelFrame embedded={embedded}
        title="Provider Handoffs"
        description="Review verified outbound provider handoffs. A handoff records leaving Kurioticket for a provider; it is not proof of a completed booking or payment."
      >
      <div className="space-y-4">
        <AdminFilterBar action={embedded ? "/admin/searches/activity" : "/admin/redirects"}>
          {embedded ? <input type="hidden" name="tab" value="handoffs" /> : null}
          {one(raw.userId) ? <input type="hidden" name="userId" value={one(raw.userId)} /> : null}
          {one(raw.visitorId) ? <input type="hidden" name="visitorId" value={one(raw.visitorId)} /> : null}
          {one(raw.from) ? <input type="hidden" name="from" value={one(raw.from)} /> : null}
          {one(raw.to) ? <input type="hidden" name="to" value={one(raw.to)} /> : null}
          <AdminSelect name="product" defaultValue={one(raw.product)}>
            <option value="">All products</option><option value="FLIGHT">Flights</option><option value="HOTEL">Hotels</option><option value="CAR">Cars</option>
          </AdminSelect>
          <SearchMonitorSelect
            label="Identity"
            name="identity"
            value={one(raw.identity) || "all"}
            appearance="plain"
            clearFieldNamesOnChange={["userId", "visitorId"]}
            options={[
              { value: "all", label: "All identities" },
              { value: "registered", label: "Registered" },
              { value: "guest", label: "Guest" },
              { value: "unattributed", label: "Unattributed" },
            ]}
          />
          <AdminSelect name="correlation" defaultValue={one(raw.correlation)}>
            {providerHandoffCorrelationOptions.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
          </AdminSelect>
          <AdminInput name="provider" defaultValue={one(raw.provider)} placeholder="Provider" />
          <AdminSelect name="environment" defaultValue={one(raw.environment)}>
            <option value="">Current environment</option><option value="staging">Staging</option><option value="production">Production</option>
          </AdminSelect>
          <AdminButton type="submit">Apply filters</AdminButton>
        </AdminFilterBar>

        {result.status === "ok" ? (
          result.data.items.length === 0 ? (
            <AdminEmptyState title="No provider handoffs found" message="No recorded provider handoffs match this environment and filter set." />
          ) : (
            <>
              <AdminDataTable
                columns={["Created", "Product", "Provider", "Route", "Price", "Source", "Destination", "Identity", "Search link", "Action"]}
                rows={result.data.items.map((handoff) => ({
                  id: handoff.id,
                  cells: [
                    formatViewerTimestamp(handoff.createdAt, timeZone),
                    <AdminStatusBadge key="product" tone="info">{handoff.product}</AdminStatusBadge>,
                    <span key="provider" className="font-semibold text-slate-950">{handoff.provider}</span>,
                    <span key="route-preview" title={handoff.route || undefined} aria-label={handoff.route || "No route recorded"}>{adminHandoffRoutePreview(handoff.route)}</span>,
                    handoff.price ? handoff.currency + " " + handoff.price : "—",
                    handoff.sourcePage || "—",
                    handoff.destinationDomain || "—",
                    <AdminRecordedIdentity key="identity" identity={handoff.identity} />,
                    <AdminStatusBadge key="correlation" tone={handoff.searchCorrelation.kind === "exact" ? "good" : "neutral"}>{handoff.searchCorrelation.kind === "exact" ? "Exact" : "Unavailable"}</AdminStatusBadge>,
                    <Link key="action" href={"/admin/redirects/" + handoff.id + "?environment=" + handoff.environment} className="font-black text-indigo-700 hover:text-indigo-900">Open</Link>,
                  ],
                }))}
              />
              {result.data.nextCursor ? <div className="flex justify-end"><Link href={cursorHref(embedded ? "/admin/searches/activity" : "/admin/redirects", embedded ? { ...raw, tab: "handoffs" } : raw, result.data.nextCursor)} className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-black text-slate-700 hover:bg-slate-50">Next page</Link></div> : null}
            </>
          )
        ) : (
          <AdminEmptyState title={result.status === "invalid" ? "Invalid filters" : result.status === "forbidden" ? "Admin access required" : "Handoff data unavailable"} message={"issues" in result ? result.issues.map((issue) => issue.field + ": " + issue.message).join(" ") : "The safe admin reader could not return handoff data. No empty result was invented."} />
        )}
      </div>
      </SearchWorkspacePanelFrame>
    </>
  );
  return (
    <section className="w-full min-w-0 bg-white text-[#0F172A]">
      {one(scopedRaw.sourcePage) ? (
        <p className="mb-2 text-[12px] text-[#475569]">Source page: <span className="font-semibold text-[#020617]">{one(scopedRaw.sourcePage)}</span> <Link href={"/admin/redirects?" + (() => { const params = toParams(scopedRaw); if (one(scopedRaw.range)) params.set("range", one(scopedRaw.range)); params.delete("sourcePage"); params.delete("cursor"); return params.toString(); })()} className="ml-2 font-medium text-[#004BB8] hover:underline">Clear source</Link></p>
      ) : null}
      <ProviderHandoffFilters
        key={JSON.stringify([
          dateWindow.range, one(raw.range), one(raw.product), one(raw.identity),
          one(raw.correlation), one(raw.provider), one(raw.environment),
          one(raw.userId), one(raw.visitorId), one(raw.from), one(raw.to), one(raw.sourcePage),
        ])}
        initial={{
          product: one(scopedRaw.product),
          identity: one(scopedRaw.identity) || "all",
          correlation: one(scopedRaw.correlation),
          provider: one(scopedRaw.provider),
          environment: one(scopedRaw.environment),
        }}
        scope={{
          userId: one(scopedRaw.userId),
          visitorId: one(scopedRaw.visitorId),
          from: one(raw.from),
          to: one(raw.to),
          sourcePage: one(scopedRaw.sourcePage),
        }}
        range={dateWindow.range}
        timeZone={timeZone}
        now={now.toISOString()}
        providerOptions={buildHandoffProviderOptions(getProviderIntegrationStatuses(), one(scopedRaw.provider) || null)}
      />
      {result.status === "ok" ? (
        result.data.items.length === 0 ? (
          <div className="py-5">
            {unlinkedOnly ? (
              <AdminEmptyState title="No unlinked provider handoffs found"
                message="No unlinked provider handoffs match these filters in the selected window." />
            ) : (
              <AdminEmptyState title="No provider handoffs found"
                message="No recorded provider handoffs match this environment and filter set." />
            )}
          </div>
        ) : (
          <>
            <div className="admin-handoff-records mt-3 w-full min-w-0 max-w-full" role="region"
              aria-label="Provider handoff records" tabIndex={0}>
              <table className="w-full min-w-0 table-fixed text-[12px] leading-5">
                <caption className="sr-only">
                  Recorded provider handoffs including the recorded time, product,
                  provider, route, price, source, destination, identity, search correlation and record action.
                </caption>
                <colgroup>
                  <col className="w-[12%]" />
                  <col className="w-[7%]" />
                  <col className="w-[10%]" />
                  <col className="w-[14%]" />
                  <col className="w-[8%]" />
                  <col className="w-[10%]" />
                  <col className="w-[10%]" />
                  <col className="w-[13%]" />
                  <col className="w-[9%]" />
                  <col className="w-[7%]" />
                </colgroup>
                <thead className="border-y border-[#D8E1EC] text-[#475569]">
                  <tr>
                    {["Created", "Product", "Provider", "Route / property", "Price", "Source", "Destination", "Identity", "Search link", "Action"].map(label => (
                      <th key={label} scope="col" className="px-1.5 py-3 text-left font-medium first:pl-0">
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E7ECF5]">
                  {result.data.items.map(handoff => (
                    <tr key={handoff.id} className="align-top hover:bg-[#FAFBFD]">
                      <td data-label="Created" className="py-3 pr-1.5 tabular-nums">{formatViewerTimestamp(handoff.createdAt, timeZone)}</td>
                      <td data-label="Product" className="px-1.5 py-3 font-medium">{handoff.product}</td>
                      <th scope="row" data-label="Provider" className="px-1.5 py-3 text-left font-medium">{handoff.provider}</th>
                      <td data-label="Route / property" className="min-w-0 px-1.5 py-3">
                        <span data-handoff-route-preview className="block min-w-0 max-w-full overflow-hidden text-ellipsis whitespace-nowrap"
                          title={handoff.route || undefined} aria-label={handoff.route || "No route recorded"}>
                          {adminHandoffRoutePreview(handoff.route)}
                        </span>
                      </td>
                      <td data-label="Price" className="px-1.5 py-3 tabular-nums">
                        {handoff.price ? handoff.currency + " " + handoff.price : "—"}
                      </td>
                      <td data-label="Source" className="min-w-0 px-1 py-3 text-[#475569]"><span data-handoff-compact title={handoff.sourcePage || undefined}>{handoff.sourcePage || "—"}</span></td>
                      <td data-label="Destination" className="min-w-0 px-1 py-3 text-[#475569]"><span data-handoff-compact title={handoff.destinationDomain || undefined}>{handoff.destinationDomain || "—"}</span></td>
                      <td data-label="Identity" className="min-w-0 px-1.5 py-3">
                        <AdminRecordedIdentity identity={handoff.identity} />
                      </td>
                      <td data-label="Search link" className="px-1.5 py-3">
                        <span className={handoff.searchCorrelation.kind === "exact"
                          ? "font-medium text-emerald-700" : "text-[#64748B]"}>
                          {handoff.searchCorrelation.kind === "exact" ? "Exact" : "Unavailable"}
                        </span>
                        {unlinkedOnly && handoff.searchCorrelation.kind === "unavailable" ? (
                          <span className="block text-[#64748B]">{handoffCorrelationReasonLabels[handoff.searchCorrelation.reason]}</span>
                        ) : null}
                      </td>
                      <td data-label="Action" className="py-3 pl-1.5 pr-1">
                        <Link href={handoffDetailHref(handoff.id, handoff.environment, scopedRaw)}
                          className="font-medium text-[#004BB8] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#004BB8]">
                          Open
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {handoffPreviousPageHref(scopedRaw) || result.data.nextCursor ? (
              <nav aria-label="Provider handoff pagination" className="flex justify-end gap-5 border-t border-[#E7ECF5] py-3">
                {handoffPreviousPageHref(scopedRaw) ? (
                  <Link href={handoffPreviousPageHref(scopedRaw)!}
                    className="text-[13px] font-medium text-[#004BB8] hover:underline">‹ Previous page</Link>
                ) : null}
                {result.data.nextCursor ? (
                  <Link href={handoffNextPageHref(scopedRaw, result.data.nextCursor)}
                    className="text-[13px] font-medium text-[#004BB8] hover:underline">Next page ›</Link>
                ) : null}
              </nav>
            ) : null}
          </>
        )
      ) : (
        <div className="py-5">
          <AdminEmptyState
            title={result.status === "invalid" ? "Invalid filters"
              : result.status === "forbidden" ? "Admin access required" : "Handoff data unavailable"}
            message={"issues" in result
              ? result.issues.map(issue => issue.field + ": " + issue.message).join(" ")
              : "The safe admin reader could not return handoff data. No empty result was invented."}
          />
        </div>
      )}
    </section>
  );

}

function one(value: string | string[] | undefined) { return typeof value === "string" ? value : ""; }
function toParams(raw: Record<string, string | string[] | undefined>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(raw)) {
    if (key === "pageTrail" || key === "range" || key === "view") continue;
    if (Array.isArray(value)) value.forEach((item) => params.append(key, item));
    else if (value) params.set(key, value);
  }
  return params;
}


/** Embedded Search Activity handoffs retain their existing cursor links.
 * Standalone Handoff Records use the separate previous/next cursor history. */
function cursorHref(path: string, raw: Record<string, string | string[] | undefined>, cursor: string) {
  const params = toParams(raw);
  params.set("cursor", cursor);
  params.set("limit", "50");
  return path + "?" + params.toString();
}

export default withAdminBehavioralPage("/admin/redirects", AdminRedirectsPage);
