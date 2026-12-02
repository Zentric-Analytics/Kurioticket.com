"use client";

import Link from "next/link";
import React, { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";

import { AdminRecordedIdentity } from "@/components/admin/AdminIdentityReference";
import { SearchMonitorSelect } from "@/components/admin/SearchMonitorSelect";

import { handoffCorrelationReasonLabels } from "@/lib/adminHandoffPresentation";
import { formatAdminTimeZoneLabel, formatViewerTimestamp } from "@/lib/adminLocalTime";
import { referralHandoffDetailHref, referralUnlinkedRecordsParams, type ReferralHandoffRecordsState } from "@/lib/adminReferralHandoffNavigation";
import type {
  AdminHandoffRead,
  AdminHandoffScope,
  AdminOperationalList,
  AdminOperationalResult,
} from "@/services/adminOperationalReadContract";

type HandoffListResult = AdminOperationalResult<AdminOperationalList<AdminHandoffRead, AdminHandoffScope>>;
type LoadState = "loading" | "ready" | "error";

type Props = {
  window: { start: string; end: string; days: number };
  period: "today" | "rolling";
  initial: ReferralHandoffRecordsState;
  dataAvailable: boolean;
  totalCount: number;
  linkedCount: number;
  environment: "staging" | "production";
  unlinkedCount: number;
  providers: string[];
  timeZone?: string;
};

const PAGE_SIZE = 25;
const actionClass = "inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-lg border border-[#D8E1EC] bg-white px-3.5 text-[13px] font-medium text-[#004BB8] transition-colors hover:border-[#B8C9DF] hover:bg-[#F5F8FF] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#004BB8] disabled:cursor-not-allowed disabled:opacity-50";
const cellClass = "min-w-0 px-2 py-3 [overflow-wrap:anywhere] max-md:px-0 max-md:py-1 max-md:before:mr-2 max-md:before:font-medium max-md:before:text-[#475569] max-md:before:content-[attr(data-label)]";

export function ReferralUnlinkedHandoffs({ window, period, initial, environment, dataAvailable, totalCount, linkedCount, unlinkedCount, providers, timeZone = "UTC" }: Props) {
  const [state, setState] = useState(initial);
  const { provider, product, cursor, previousCursors, page } = state;
  const [reload, setReload] = useState(0);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [result, setResult] = useState<HandoffListResult | null>(null);

  const readScope = JSON.stringify([window.start, window.end, environment, provider, product, cursor]);
  const [previousReadScope, setPreviousReadScope] = useState(readScope);
  const [previousReload, setPreviousReload] = useState(reload);
  if (previousReadScope !== readScope || previousReload !== reload) {
    if (previousReadScope !== readScope) setResult(null);
    setPreviousReadScope(readScope);
    setPreviousReload(reload);
    setLoadState("loading");
  }

  useEffect(() => {
    if (!dataAvailable) return;
    const controller = new AbortController();
    let active = true;
    // Keep the current rows visible on an explicit refresh; filters and page
    // navigation clear stale rows synchronously before triggering the read.

    const params = referralUnlinkedRecordsParams({
      start: window.start,
      end: window.end,
      environment,
      provider: provider || undefined,
      product: product || undefined,
      cursor,
      limit: PAGE_SIZE,
    });

    void (async () => {
      try {
        const response = await fetch("/api/admin/provider-handoffs?" + params.toString(), {
          method: "GET",
          credentials: "include",
          cache: "no-store",
          signal: controller.signal,
        });
        const read = await response.json() as HandoffListResult;
        if (!active) return;
        if (!read || !["ok", "invalid", "forbidden", "not_found", "unavailable"].includes(read.status)) {
          throw new Error("Unexpected handoff response");
        }
        setResult(read);
        setLoadState("ready");
      } catch {
        if (!active || controller.signal.aborted) return;
        setResult(null);
        setLoadState("error");
      }
    })();

    return () => {
      active = false;
      controller.abort();
    };
  }, [window.start, window.end, environment, provider, product, cursor, reload, dataAvailable]);

  const list = result?.status === "ok" ? result.data : null;
  const providerOptions = [
    { value: "", label: "All providers" },
    ...[...new Set(provider ? [...providers, provider] : providers)].sort((a, b) => a.localeCompare(b)).map(name => ({ value: name, label: name })),
  ];
  const failure = result?.status === "forbidden"
    ? "You do not have permission to view these handoff records."
    : result?.status === "invalid"
      ? result.issues.map(issue => issue.field + ": " + issue.message).join(" ")
      : "The handoff records are unavailable. No empty or zero result is assumed.";

  return (
    <section aria-labelledby="unlinked-handoffs" className="w-full min-w-0 bg-white text-[#0F172A]">
      <header className="border-b border-[#D8E1EC] pb-4 pt-1">
        <h1 id="unlinked-handoffs" className="text-[20px] font-semibold leading-7 tracking-[-0.02em] text-[#020617]">Unlinked Handoffs</h1>
        <p className="mt-1 text-[12px] leading-5 text-[#64748B]">
          Provider referrals without a verified search link in the selected reporting window.
        </p>
      </header>
      <form action="/admin/redirects" method="get" role="search" aria-label="Filter unlinked handoff records"
        className="flex min-w-0 flex-wrap items-end gap-3 border-b border-[#D8E1EC] py-4">
        <input type="hidden" name="view" value="unlinked" />
        <div className="min-w-0 flex-[1_1_160px]">
          <SearchMonitorSelect label="Date range" name="days" appearance="fare"
            value={period === "today" ? "today" : String(window.days)}
            timeZoneLabel={formatAdminTimeZoneLabel(timeZone)}
            options={[
              { value: "today", label: "Today" },
              { value: "7", label: "Last 7 days" },
              { value: "30", label: "Last 30 days" },
              ...(period === "rolling" && ![7, 30].includes(window.days) ? [{ value: String(window.days), label: window.days === 1 ? "Last 24 hrs (legacy)" : "Last " + window.days + " days (legacy)" }] : []),
            ]} />
        </div>
        <div className="min-w-0 flex-[1_1_160px]">
          <SearchMonitorSelect label="Provider" name="recordProvider" appearance="fare" value={provider} options={providerOptions} truncateLabel />
        </div>
        <div className="min-w-0 flex-[1_1_140px]">
          <SearchMonitorSelect label="Product" name="recordProduct" appearance="fare" value={product} options={[
            { value: "", label: "All products" },
            { value: "FLIGHT", label: "Flights" },
            { value: "HOTEL", label: "Hotels" },
            { value: "CAR", label: "Cars" },
          ]} />
        </div>
        <button type="submit" className="inline-flex h-10 shrink-0 items-center justify-center rounded-lg bg-[#004BB8] px-5 text-[13px] font-semibold text-white hover:bg-[#003F9D] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#004BB8]">Apply filters</button>
      </form>
      <dl aria-label="Reporting window totals across all providers and products" className="grid grid-cols-3 gap-2 border-b border-[#D8E1EC] py-5">
        {([["Total handoffs", totalCount], ["Linked to search", linkedCount], ["Unlinked handoffs", unlinkedCount]] as const).map(([label, count]) => (
          <div key={label} className="min-w-0 px-2 first:pl-0 last:pr-0 md:border-r md:border-[#E7ECF5] last:border-r-0">
            <dt className="text-[12px] text-[#64748B]">{label}</dt>
            <dd className="mt-1 text-[20px] font-semibold tabular-nums">{dataAvailable ? count.toLocaleString() : "—"}</dd>
          </div>
        ))}
      </dl>
      {!dataAvailable ? <p role="alert" className="py-6 text-[13px] text-[#9A3412]">Attribution data is unavailable for this reporting window. No zero result is assumed.</p> :
      <div role="region" aria-label="Unlinked provider handoff records" aria-busy={loadState === "loading"}
        className="mt-3 min-w-0">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <span className="text-[12px] tabular-nums text-[#64748B]">
              {unlinkedCount.toLocaleString()} recorded in this reporting window across all providers and products
            </span>
            <button type="button" className={actionClass}
              disabled={loadState === "loading"}
              onClick={() => {
                setLoadState("loading");
                setReload(value => value + 1);
              }}>
              <RefreshCw size={15} aria-hidden="true" className={loadState === "loading" ? "animate-spin" : ""} />
              {loadState === "loading" ? "Refreshing…" : "Refresh records"}
            </button>
          </div>
          {loadState === "loading" && list ? (
            <p role="status" className="mt-2 text-[12px] text-[#64748B]">
              Refreshing current records; existing results remain visible.
            </p>
          ) : null}
          {loadState === "loading" && !list ? (
            <p role="status" className="py-6 text-[13px] text-[#64748B]">Loading provider handoffs…</p>
          ) : loadState === "error" || !list && result?.status !== "ok" ? (
            <p role="alert" className="py-6 text-[13px] text-[#9A3412]">
              {loadState === "error" ? "Unable to load handoff records. Try refreshing." : failure}
            </p>
          ) : list && list.items.length === 0 ? (
            <p role="status" className="py-6 text-[13px] text-[#64748B]">
              No unlinked provider handoffs match these filters in the selected window.
            </p>
          ) : list ? (
            <>
              <div role="region" aria-label="Unlinked handoff records table" className="mt-4 min-w-0">
                <table className="w-full table-fixed text-[12px] leading-5 max-md:block">
                  <caption className="sr-only">Unlinked provider handoffs</caption>
                  <colgroup className="max-md:hidden">
                    <col className="w-[13%]" />
                    <col className="w-[7%]" />
                    <col className="w-[11%]" />
                    <col className="w-[12%]" />
                    <col className="w-[8%]" />
                    <col className="w-[10%]" />
                    <col className="w-[10%]" />
                    <col className="w-[14%]" />
                    <col className="w-[8%]" />
                    <col className="w-[7%]" />
                  </colgroup>
                  <thead className="border-y border-[#D8E1EC] text-left text-[#475569] max-md:sr-only">
                    <tr>{["Created", "Product", "Provider", "Route / property", "Price", "Source page", "Destination", "Identity", "Search link", "Action"].map(heading => (
                      <th key={heading} scope="col" className="px-2 py-2.5 font-medium [overflow-wrap:anywhere]">{heading}</th>
                    ))}</tr>
                  </thead>
                  <tbody className="divide-y divide-[#E7ECF5] max-md:block">
                    {list.items.map(handoff => (
                      <tr key={handoff.id} className="align-top hover:bg-[#FAFBFD] max-md:grid max-md:grid-cols-2 max-md:gap-x-3 max-md:py-3">
                        <td data-label="Created" className={cellClass + " tabular-nums"}>{formatViewerTimestamp(handoff.createdAt, timeZone)}</td>
                        <td data-label="Product" className={cellClass}>{handoff.product}</td>
                        <th scope="row" data-label="Provider" className={cellClass + " text-left"}>{handoff.provider}</th>
                        <td data-label="Route / property" className={cellClass}>{handoff.route || "—"}</td>
                        <td data-label="Price" className={cellClass + " tabular-nums"}>{handoff.price ? handoff.currency + " " + handoff.price : "—"}</td>
                        <td data-label="Source page" className={cellClass}>{handoff.sourcePage || "—"}</td>
                        <td data-label="Destination" className={cellClass}>{handoff.destinationDomain || "—"}</td>
                        <td className="min-w-0 px-2 py-3 max-md:px-0 max-md:py-1">
                          <AdminRecordedIdentity identity={handoff.identity} />
                        </td>
                        <td data-label="Search link" className={cellClass + " text-[#64748B]"}>
                          <span>Unavailable</span>
                          {handoff.searchCorrelation.kind === "unavailable" ? (
                            <span className="block">{handoffCorrelationReasonLabels[handoff.searchCorrelation.reason]}</span>
                          ) : null}
                        </td>
                        <td className="px-1 py-3 max-md:col-span-full max-md:px-0 max-md:py-1">
                          <Link href={referralHandoffDetailHref({
                            id: handoff.id, environment: handoff.environment,
                            asOf: window.end, period, days: window.days, state,
                          })} prefetch={false}
                            aria-label={`Open ${handoff.provider} ${handoff.product.toLowerCase()} handoff`}
                            className="inline-flex min-h-8 items-center rounded-md px-1 text-[12px] font-semibold text-[#004BB8] hover:bg-[#EAF2FF] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#004BB8]">
                            Open
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <nav aria-label="Unlinked handoff pagination" className="mt-2 flex flex-wrap items-center justify-end gap-4 border-t border-[#E7ECF5] py-3">
                <span className="text-[12px] tabular-nums text-[#64748B]">Page {page}</span>
                <button type="button" className={actionClass} disabled={!previousCursors.length || loadState === "loading"}
                  onClick={() => setState({
                    ...state, cursor: previousCursors.at(-1) ?? null, previousCursors: previousCursors.slice(0, -1), page: page - 1,
                  })}>Previous</button>
                <button type="button" className={actionClass} disabled={!list.nextCursor || loadState === "loading"}
                  onClick={() => {
                    if (!list.nextCursor) return;
                    setState({ ...state, cursor: list.nextCursor, previousCursors: [...previousCursors, cursor], page: page + 1 });
                  }}>Next</button>
              </nav>
            </>
          ) : null}
      </div>}
    </section>
  );
}
