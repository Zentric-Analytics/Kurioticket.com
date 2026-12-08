import { withAdminBehavioralPage } from "@/components/admin/withAdminBehavioralPage";
import { SearchDetailActivityPanel } from "@/components/admin/SearchDetailActivityPanel";
import { AdminNetworkLocationValue } from "@/components/admin/AdminNetworkLocationValue";
import { AdminSearchIpReveal } from "@/components/admin/AdminSearchIpReveal";
import { getSearchIpInvestigator } from "@/lib/adminSearchIpAccess.server";
import { getPublicEnvironment } from "@/lib/stagingSafety";
import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminRecordedIdentity } from "@/components/admin/AdminIdentityReference";

import { AdminPageShell } from "@/components/admin/AdminPageShell";
import { SearchWorkspaceBackLink } from "@/components/admin/SearchWorkspaceBackLink";
import { searchDetailReturn } from "@/lib/adminSearchActivityNavigation";
import {
  searchActivityIdentityLabels,
  searchActivityPlatformLabel,
  searchDetailDuration,
  searchDetailHeadline,
  searchDetailOutcomeLabel,
  searchDetailDiagnosisSummary,
  searchDetailNextChecks,
  searchDetailCrawlerName,
  searchDetailCrawlerEvidenceLabel,
} from "@/lib/adminSearchDetailPresentation";
import { AdminLocalTimestamp } from "@/components/admin/AdminLocalTimestamp";
import { getAdminViewerTimeZone } from "@/lib/adminViewerTimeZone.server";
import { formatViewerTimestamp } from "@/lib/adminLocalTime";
import type { AdminSearchActivityDetail } from "@/services/adminOperationalReadContract";
import { adminOperationalReads } from "@/services/adminOperationalReadService";

export const metadata = { title: "Admin Search Detail" };

async function AdminSearchDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const timeZone = await getAdminViewerTimeZone();
  const raw = await searchParams;
  const back = searchDetailReturn(raw);
  const query = new URLSearchParams();
  const environment = typeof raw.environment === "string" ? raw.environment : "";
  if (environment) query.set("environment", environment);
  const result = await adminOperationalReads.searchActivity.detail(id, query);
  if (result.status === "not_found") notFound();
  const canRevealIp = result.status === "ok" && result.data.environment === getPublicEnvironment()
    && Boolean(await getSearchIpInvestigator());

  return (
    <>
      <SearchWorkspaceBackLink href={back.href} label={back.label} />
      <AdminPageShell title="Search detail" hideHeader>
        {result.status === "ok" ? (
          <SearchDetailContent search={result.data} timeZone={timeZone} canRevealIp={canRevealIp} />
        ) : (
          <div className="border-y border-[#E5E7EB] py-8 text-[12px] text-[#6B7280]">
            This search record is unavailable for the requested admin scope.
          </div>
        )}
      </AdminPageShell>
    </>
  );
}

function SearchDetailContent({ search, timeZone, canRevealIp }: {
  search: AdminSearchActivityDetail; timeZone: string; canRevealIp: boolean;
}) {
  const diagnostic = search.diagnostic;
  const packageSearch = search.packageSearch;
  const stagedPending = Boolean(packageSearch?.components.some(part => part.outcome === "not_run"));
  const unavailableParts = packageSearch?.components.filter(part => part.outcome === "unavailable") ?? [];
  const degradedParts = packageSearch?.components.filter(part => part.outcome === "partial") ?? [];
  const packagePartialReason = unavailableParts.length
    ? unavailableParts.map(part => packageComponentName(part.product)).join(", ") + " unavailable."
    : degradedParts.length ? degradedParts.map(part => packageComponentName(part.product)).join(", ") + " returned partial results."
    : stagedPending ? "Waiting for the remaining package stages." : "Affected component and reason were not recorded.";
  const showProviderReasons = diagnostic.providers.some(provider => provider.status !== "SUCCESS");
  const identityKind = search.identity.kind;
  const isBot = identityKind === "bot";
  const accountName = identityKind === "registered" ? search.searcher.name : null;
  const accountEmail = identityKind === "registered" ? search.searcher.email : null;
  const searcherName = isBot ? searchDetailCrawlerName(search.crawler?.name) : accountName || accountEmail;
  const providerReasonCodes = diagnostic.providers
    .filter(provider => provider.reasonCode)
    .map(provider => provider.provider + ": " + provider.reasonCode);

  return (
    <div className="mx-auto w-full max-w-[1500px] text-[#374151]">
      <section className="border-b border-[#E5E7EB] px-2 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[14px] font-semibold text-[#111827]">Search overview</h2>
            <p className="mt-2 text-[18px] font-semibold tracking-tight text-[#111827]">
              {packageSearch
                ? [packageSearch.combination ?? "Package",
                    search.origin && search.destination && search.origin !== search.destination
                      ? search.origin + " → " + search.destination : search.destination || search.origin || "Route or destination not recorded"].join(" · ")
                : searchDetailHeadline(search)}
            </p>
            <p className="mt-1 text-[12px] font-medium text-[#6B7280]">
              Searched <AdminLocalTimestamp value={search.createdAt} timeZone={timeZone} />
            </p>
          </div>
          <StatusDot status={diagnostic.outcome === "ZERO_RESULTS" ? "ZERO_RESULTS" : search.status} label={stagedPending && !unavailableParts.length && !degradedParts.length ? "Stages pending" : diagnostic.outcome === "ZERO_RESULTS" && packageSearch ? "Zero results" : searchDetailOutcomeLabel(diagnostic.outcome)} />
        </div>
        <div className={"mt-4 grid grid-cols-2 gap-y-3 border-t border-[#E5E7EB] pt-3 " + (search.product === "HOTEL" ? "sm:grid-cols-4" : "sm:grid-cols-3")}>
          {search.product === "HOTEL" ? <>
            <Metric label="Property groups returned" value={search.hotelPropertyCount == null ? "Not recorded" : search.hotelPropertyCount.toLocaleString()} />
            <Metric label={search.hotelPropertyCount == null ? "Recorded results" : "Individual offers returned"} value={search.resultCount.toLocaleString()} />
          </> : <Metric label={packageSearch ? "Component results" : "Results found"} value={search.resultCount.toLocaleString()} />}
          <Metric label="Duration" value={searchDetailDuration(search.latencyMs)} />
          <Metric label="Providers" value={search.providerTelemetry ? String(search.providerTelemetry.total) : packageSearch ? "Not recorded" : "—"} />
        </div>
      </section>

      <section className="border-b border-[#E5E7EB] px-2 py-4">
        <h2 className="text-[14px] font-semibold text-[#111827]">Search information</h2>
        <div className="mt-3 grid grid-cols-2 gap-x-5 gap-y-3 md:grid-cols-3 lg:grid-cols-5">
          <Field label="Platform" value={packageSearch && (!search.applicationSource || search.applicationSource === "UNKNOWN") ? "Not recorded" : searchActivityPlatformLabel(search.applicationSource, search.webPlatform)} />
          {isBot ? <Field label="Verification" value={searchDetailCrawlerEvidenceLabel(search.crawler?.evidence)} /> : null}
          {search.appVersion?<Field label="App version" value={search.appVersion}/>:null}
          {packageSearch ? <>
            <Field label="Combination" value={packageSearch.combination ?? "Not recorded"} />
            {packageSearch.staged ? <Field label="Search flow" value="Staged search" /> : null}
          </> : null}
          {search.checkIn || search.checkOut || packageSearch ? (
            <Field
              label={search.product === "HOTEL" ? "Stay dates" : search.product === "CAR" ? "Rental dates" : "Travel dates"}
              value={search.checkIn || search.checkOut ? formatTravelDates(search.checkIn, search.checkOut) : "Not recorded"}
            />
          ) : null}
          {search.market ? <Field label="Market" value={search.market} /> : null}
          {search.currency ? <Field label="Currency" value={search.currency} /> : null}
          <Field label="Location" value={<AdminNetworkLocationValue
            observation={search.network?.observation} countryCode={search.network?.countryCode} timeZone={timeZone} />} />
          {canRevealIp ? <Field label="Recorded public IP" value={<AdminSearchIpReveal key={search.id}
            searchId={search.id} environment={search.environment} />} /> : null}
        </div>
        <div className="mt-4 border-t border-[#E5E7EB] pt-3">
          <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#6B7280]">Searched by</p>
          <div className="mt-2 min-w-0 space-y-2">
            <div className="min-w-0">
              <p className="text-[13px] font-semibold text-[#111827]">{searchActivityIdentityLabels[identityKind]}</p>
              {searcherName ? (
                <p className="mt-0.5 break-words text-[12px] text-[#6B7280]">{searcherName}</p>
              ) : null}
              {accountName && accountEmail ? (
                <p className="mt-0.5 break-words text-[12px] text-[#6B7280]">{accountEmail}</p>
              ) : null}
            </div>
            {!isBot ? <AdminRecordedIdentity identity={search.identity} /> : null}
          </div>
        </div>
      </section>

      {packageSearch ? (
        <section className="border-b border-[#E5E7EB] px-2 py-4">
          <h2 className="text-[14px] font-semibold text-[#111827]">Package components</h2>
          {packageSearch.components.length ? (
            <ul className="mt-2 divide-y divide-slate-200">
              {packageSearch.components.map(part => {
                const recordId = part.requestId ? search.packageComponentRecordIds?.[part.requestId] : null;
                return (
                <li key={part.product} className="py-2 text-[13px]">
                  <p className="font-semibold">{packageComponentName(part.product)} · {{
                    success: "Complete", partial: "Partial", empty: "Zero results", unavailable: "Unavailable", not_run: "Not run yet",
                  }[part.outcome]}{part.resultCount === null || part.outcome === "empty" ? "" : ` · ${part.resultCount.toLocaleString()} results`}</p>
                  <p>{[...new Set([part.origin, part.destination].filter(Boolean))].join(" → ") || "Route or destination not recorded"} · {part.start || part.end ? formatTravelDates(part.start, part.end) : "Dates not recorded"}</p>
                  {packageSearch.staged && part.outcome !== "not_run" ? (
                    <div className="mt-1 min-w-0">
                      <span className="block text-[11px] font-medium text-[#64748B]">Stage location</span>
                      <AdminNetworkLocationValue observation={search.packageStageLocations?.[part.product]?.observation}
                        countryCode={search.packageStageLocations?.[part.product]?.countryCode} timeZone={timeZone} />
                    </div>
                  ) : null}
                  {recordId ? <Link className="text-[#004BB8] underline" href={`/admin/searches/${encodeURIComponent(recordId)}?environment=${search.environment}`}>
                    View {packageComponentName(part.product).toLowerCase()} search record
                  </Link> : null}
                  {part.latencyMs != null ? <p>Search duration · {searchDetailDuration(part.latencyMs)}</p> : null}
                  {part.outcome === "unavailable" || part.outcome === "partial" ? <p>Reason · {part.reason ? packageReasonLabel(part.reason) : "Not recorded"}</p> : null}
                  {part.providers.map((provider, index) => (
                    <p className="break-words text-slate-600" key={provider.provider + index}>
                      {provider.provider} · {{ success: "Responded", failed: "Failed", skipped: "Skipped" }[provider.status]} · {searchDetailDuration(provider.latencyMs)}
                      {provider.errorReason ? " · " + packageReasonLabel(provider.errorReason) : provider.status !== "success" ? " · Reason not recorded" : ""}
                    </p>
                  ))}
                  {part.outcome !== "not_run" && !part.providers.length ? <p className="text-slate-600">Provider evidence · Not recorded</p> : null}
                </li>
              ); })}
            </ul>
          ) : <p className="mt-2 text-[13px] text-slate-600">Component outcomes · Not recorded</p>}
        </section>
      ) : null}

      {!packageSearch?.components.length ? <section className="border-b border-[#E5E7EB] px-2 py-4">
        <h2 className="text-[14px] font-semibold text-[#111827]">Provider outcomes</h2>
        {diagnostic.providers.length ? (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[740px] border-collapse text-left text-[13px]">
              <thead><tr className="border-b border-[#E5E7EB] text-[11px] uppercase tracking-[0.08em] text-[#6B7280]">
                <th className="px-2 py-3 font-semibold">Provider</th>
                <th className="px-2 py-3 font-semibold">Status</th>
                {showProviderReasons ? <th className="px-2 py-3 font-semibold">Reason</th> : null}
                <th className="px-2 py-3 text-right font-semibold">Duration</th>
              </tr></thead>
              <tbody>
                {diagnostic.providers.map((provider, index) => (
                  <tr key={provider.provider + "-" + provider.observedAt + "-" + index} className="border-b border-[#E5E7EB] text-[#374151] last:border-b-0">
                    <td className="px-2 py-3 align-top">
                      <p className="font-semibold text-[#111827]">{provider.provider}</p>
                    </td>
                    <td className="px-2 py-3 align-top"><StatusDot status={provider.status} /></td>
                    {showProviderReasons ? <td className="px-2 py-3 align-top">{provider.status === "SUCCESS" ? "—" : provider.reason}</td> : null}
                    <td className="whitespace-nowrap px-2 py-3 text-right align-top">{searchDetailDuration(provider.latencyMs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="mt-3 text-[13px] leading-5 text-[#6B7280]">
            No exact provider execution records are available for this search. A provider cause cannot be confirmed.
          </p>
        )}
      </section> : null}

      <SearchDetailActivityPanel
        packageSearch={Boolean(packageSearch)}
        key={search.environment + ":" + search.id}
        searchId={search.id}
        environment={search.environment}
        timeZone={timeZone}
      />

      {diagnostic.outcome !== "SUCCESS" ? (
        <section className="border-b border-[#E5E7EB] px-2 py-4">
          <h2 className="text-[14px] font-semibold text-[#111827]">Search diagnosis</h2>
          {packageSearch && (search.status === "PARTIAL" || search.status === "FAILED") ? (
            <p className="mt-2 text-[13px]">{packagePartialReason}</p>
          ) : searchDetailDiagnosisSummary(diagnostic) ? (
            <p className="mt-2 text-[13px] leading-5 text-[#374151]">{searchDetailDiagnosisSummary(diagnostic)}</p>
          ) : null}
          {searchDetailNextChecks(diagnostic.providers).length ? (
            <div className="mt-3 text-[13px] leading-5 text-[#374151]">
              <p className="font-semibold text-[#111827]">What to check</p>
              {searchDetailNextChecks(diagnostic.providers).map((check, index) => (
                <p key={check.provider + "-" + index} className="mt-1">
                  <span className="font-semibold">{check.provider}:</span> {check.guidance}
                </p>
              ))}
            </div>
          ) : null}
          {!packageSearch ? <div className="mt-3 grid grid-cols-2 gap-x-5 gap-y-3">
            <Field label="Retryable" value={diagnostic.retryable === null ? "Unknown" : diagnostic.retryable ? "Yes" : "No"} />
            <Field label="Provider evidence" value={diagnostic.correlation === "exact" ? "Exact provider records available" : "Exact provider records unavailable"} />
          </div> : null}
        </section>
      ) : null}

      <section className="border-b border-[#E5E7EB] px-2 py-4">
        <details data-admin-behavioral-disclosure="search-diagnostics" className="group">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-200 [&::-webkit-details-marker]:hidden">
            <h2 className="text-[14px] font-semibold text-[#111827]">Technical details</h2>
            <ChevronDown size={17} className="shrink-0 text-slate-500 transition-transform group-open:rotate-180" aria-hidden="true" />
          </summary>
          <div className="mt-4 grid grid-cols-2 gap-x-5 gap-y-3 border-t border-[#E5E7EB] pt-4 lg:grid-cols-3">
            <Field label="Search ID" value={search.id} />
            {search.requestId ? <Field label="Request ID" value={search.requestId} /> : null}
            {diagnostic.outcome !== "SUCCESS" ? <Field label="Reason code" value={diagnostic.reasonCode} /> : null}
            <Field
              label="Correlation"
              value={diagnostic.correlation === "exact" ? "Exact provider telemetry" : "Legacy / general fallback"}
            />
            <Field label="Environment" value={search.environment} />
            {providerReasonCodes.length ? <Field label="Provider reason codes" value={providerReasonCodes.join("; ")} /> : null}
            {diagnostic.providers.some(provider => Math.abs(Date.parse(provider.observedAt) - Date.parse(search.createdAt)) > 60_000) ? (
              <Field label="Provider observation times" value={diagnostic.providers.map(provider => provider.provider + ": " + formatViewerTimestamp(provider.observedAt, timeZone)).join("; ")} />
            ) : null}
          </div>
        </details>
      </section>
    </div>
  );
}

function packageComponentName(product: string) {
  return product[0].toUpperCase() + product.slice(1);
}

function packageReasonLabel(reason: string) {
  if (reason === "provider_unavailable") return "Search unavailable";
  return reason.replaceAll("_", " ").replace(/^./, letter => letter.toUpperCase());
}

function StatusDot({ status, label }: { status: "SUCCESS" | "PARTIAL" | "FAILED" | "DEGRADED" | "DISABLED" | "ZERO_RESULTS"; label?: string }) {
  const state = {
    SUCCESS: { label: "Complete", dot: "bg-emerald-500", text: "text-emerald-700" },
    PARTIAL: { label: "Partial", dot: "bg-amber-400", text: "text-amber-700" },
    FAILED: { label: "Failed", dot: "bg-rose-500", text: "text-rose-700" },
    DEGRADED: { label: "Degraded", dot: "bg-amber-400", text: "text-amber-700" },
    DISABLED: { label: "Disabled", dot: "bg-slate-400", text: "text-slate-600" },
    ZERO_RESULTS: { label: "No results", dot: "bg-amber-400", text: "text-amber-700" },
  }[status];
  return <span className={"inline-flex items-center gap-1.5 text-[13px] font-semibold " + state.text}>
    <span className={"h-1.5 w-1.5 shrink-0 rounded-full " + state.dot} />
    {label ?? state.label}
  </span>;
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] font-medium text-[#6B7280]">{label}</p>
      <p className="mt-1 break-words text-[24px] font-medium tabular-nums text-[#111827]">{value}</p>
    </div>
  );
}

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0 border-b border-[#E5E7EB] py-2">
      <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#6B7280]">{label}</p>
      <div className="mt-1 break-words text-[13px] font-medium text-[#111827]">{value}</div>
    </div>
  );
}

function formatTravelDates(checkIn: string | null, checkOut: string | null) {
  const format = (value: string) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? value
      : new Intl.DateTimeFormat("en", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(date);
  };
  return [checkIn, checkOut].filter((date): date is string => Boolean(date)).map(format).join(" → ");
}

export default withAdminBehavioralPage("/admin/searches/[id]", AdminSearchDetailPage);
