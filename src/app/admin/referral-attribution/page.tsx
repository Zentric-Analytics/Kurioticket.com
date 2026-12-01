import { withAdminBehavioralPage } from "@/components/admin/withAdminBehavioralPage";
import Link from "next/link";
import { ReferralUnlinkedHandoffs } from "@/components/admin/ReferralUnlinkedHandoffs";
import { AdminEmptyState } from "@/components/admin/AdminPageShell";
import { ReferralWindowFilter } from "@/components/admin/ReferralWindowFilter";
import { SearchWorkspaceBackLink } from "@/components/admin/SearchWorkspaceBackLink";
import { referralHandoffRecordsState, referralReportingAsOf, referralUnlinkedHandoffsHref, referralUnlinkedRecordsParams } from "@/lib/adminReferralHandoffNavigation";
import { getAdminViewerTimeZone } from "@/lib/adminViewerTimeZone.server";
import { requireAdminApiSession } from "@/lib/admin";
import { parseAdminHandoffQuery } from "@/services/adminOperationalReadContract";
import {
  currentReferralAttributionEnvironment,
  getReferralAttributionSummary,
  parseAttributionDays,
} from "@/services/referralAttributionService";

export const metadata = { title: "Admin Referral Attribution" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

async function AdminReferralAttributionPage({
  searchParams,
  embedded = false,
  unlinked = false,
}: { embedded?: boolean; unlinked?: boolean; searchParams: SearchParams }) {
  const auth = await requireAdminApiSession();
  if (auth.response) {
    return <section className="min-w-0 bg-white py-4">
      {!embedded ? <SearchWorkspaceBackLink href="/admin/searches/activity" label="Search Records" /> : null}
      <AdminEmptyState title="Admin access required"
        message="Referral attribution is restricted to configured ADMIN accounts." />
    </section>;
  }

  const [raw, timeZone] = await Promise.all([searchParams, getAdminViewerTimeZone(auth.session?.user?.id)]);
  const daysValue = typeof raw.days === "string" ? raw.days : null;
  const period = raw.period === "today" || daysValue === "today" || (daysValue === null && raw.period === undefined) ? "today" : "rolling";
  const days = parseAttributionDays(daysValue === "today" ? null : daysValue);
  if (days === null) {
    return <section className="min-w-0 bg-white py-4">
      {!embedded ? <SearchWorkspaceBackLink href="/admin/searches/activity" label="Search Records" /> : null}
      <AdminEmptyState title="Invalid date window"
        message="Choose a reporting window from 1 to 90 days." />
    </section>;
  }

  const environment = currentReferralAttributionEnvironment();
  const asOf = referralReportingAsOf(raw, new Date());
  const summary = await getReferralAttributionSummary(days, environment, period, timeZone, asOf);
  const records = referralHandoffRecordsState(raw);
  const recordsQuery = referralUnlinkedRecordsParams({
    ...summary.window, environment,
    provider: records.provider || undefined, product: records.product || undefined, cursor: records.cursor,
  });
  const validCursor = records.cursor && asOf && parseAdminHandoffQuery(recordsQuery, environment).status === "ok";
  const initial = validCursor ? records : { ...records, cursor: null, previousCursors: [], page: 1 };
  const unlinkedHref = referralUnlinkedHandoffsHref({ asOf: summary.window.end, period, days: summary.window.days, state: initial });

  if (unlinked) return (
    <ReferralUnlinkedHandoffs
      key={JSON.stringify([summary.environment, summary.window, timeZone, initial, summary.dataAvailable])}
      window={summary.window}
      period={period}
      initial={initial}
      environment={summary.environment}
      timeZone={timeZone}
      dataAvailable={summary.dataAvailable}
      totalCount={summary.handoffs.total}
      linkedCount={summary.handoffs.linkedToSearch}
      unlinkedCount={summary.handoffs.notLinkedToSearch}
      providers={summary.providers.map(item => item.provider)}
    />
  );

  return (
    <section aria-label="Referral Attribution" className="w-full min-w-0 bg-white text-[#0F172A]">
      {!embedded ? (
        <div className="mb-4">
          <SearchWorkspaceBackLink href="/admin/searches/activity" label="Search Records" />
          <header className="border-b border-[#D8E1EC] pb-4 pt-1">
            <h1 className="text-[20px] font-semibold leading-7 tracking-[-0.02em] text-[#020617]">
              Referral Attribution
            </h1>
          </header>
        </div>
      ) : null}

      {!embedded ? (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 border-b border-[#D8E1EC] pb-2">
          <ReferralWindowFilter days={days} embedded={false} period={period} timeZone={timeZone} />
        </div>
      ) : null}

      <dl className="grid grid-cols-2 gap-x-4 gap-y-4 border-b border-[#D8E1EC] py-4 lg:grid-cols-4">
        <div className="min-w-0 px-2 first:pl-0 lg:border-r lg:border-[#E7ECF5]">
          <dt className="text-[12px] text-[#64748B]">Provider handoffs</dt>
          <dd className="mt-1 text-[20px] font-semibold tabular-nums">
            {summary.dataAvailable ? summary.handoffs.total.toLocaleString() : "—"}
          </dd>
        </div>
        <div className="min-w-0 px-2 lg:border-r lg:border-[#E7ECF5]">
          <dt className="text-[12px] text-[#64748B]">Linked to search</dt>
          <dd className="mt-1 text-[20px] font-semibold tabular-nums">
            {summary.dataAvailable ? summary.handoffs.linkedToSearch.toLocaleString() : "—"}
          </dd>
        </div>
        <div className="min-w-0 px-2 lg:border-r lg:border-[#E7ECF5]">
          <dt className="text-[12px] text-[#64748B]">Not linked to search</dt>
          <dd className="mt-1 text-[20px] font-semibold tabular-nums">
            {summary.dataAvailable ? <Link id="unlinked-handoffs" href={unlinkedHref} className="text-[#004BB8] hover:underline focus-visible:outline-2 focus-visible:outline-[#004BB8]" aria-label={`View ${summary.handoffs.notLinkedToSearch.toLocaleString()} unlinked handoffs`}>{summary.handoffs.notLinkedToSearch.toLocaleString()}</Link> : "—"}
          </dd>
        </div>
        <div className="min-w-0 px-2 last:pr-0">
          <dt className="text-[12px] text-[#64748B]">Data state</dt>
          <dd className={"mt-1 text-[15px] font-medium " +
            (summary.dataAvailable ? "text-emerald-700" : "text-amber-700")}>
            {summary.dataAvailable ? "Available" : "Unavailable"}
          </dd>
        </div>
      </dl>
      <p className="mt-2 text-[12px] leading-5 text-[#64748B]">
        Handoffs are outbound provider referrals, not confirmed bookings or payments.
        Unlinked records have no verified search correlation.
      </p>

      {!summary.dataAvailable ? (
        <div className="py-5">
          <AdminEmptyState title="Attribution data unavailable"
            message="The referral reader could not verify attribution data for this window. No zero-performance claim is being made." />
        </div>
      ) : (
        <div className="mt-5 grid min-w-0 items-start gap-x-8 gap-y-6 lg:grid-cols-2">
          <section aria-labelledby="handoffs-by-provider" className="min-w-0">
            <h2 id="handoffs-by-provider" className="mb-2 text-[15px] font-semibold">
              Handoffs by provider
            </h2>
            {summary.providers.length ? (
              <table className="w-full table-fixed text-[13px]">
                <caption className="sr-only">Provider handoffs by product in the selected window</caption>
                <colgroup>
                  <col className="w-[52%]" />
                  <col className="w-[25%]" />
                  <col className="w-[23%]" />
                </colgroup>
                <thead className="border-y border-[#D8E1EC] text-[12px] text-[#475569]">
                  <tr>
                    <th scope="col" className="py-2.5 pr-3 text-left font-medium">Provider</th>
                    <th scope="col" className="px-2 py-2.5 text-left font-medium">Product</th>
                    <th scope="col" className="py-2.5 pl-2 text-right font-medium">Handoffs</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E7ECF5]">
                  {summary.providers.map(item => (
                    <tr key={item.provider + "-" + item.product}>
                      <th scope="row" className="break-words py-3 pr-3 text-left font-medium">{item.provider}</th>
                      <td className="px-2 py-3 text-[#475569]">{item.product}</td>
                      <td className="py-3 pl-2 text-right tabular-nums">{item.handoffs.toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <AdminEmptyState title="No provider handoffs"
              message="No provider handoffs were recorded in this reporting window." />}
          </section>

          <section aria-labelledby="handoffs-by-source" className="min-w-0">
            <h2 id="handoffs-by-source" className="mb-2 text-[15px] font-semibold">
              Handoffs by source page
            </h2>
            {summary.sourcePages.length ? (
              <table className="w-full table-fixed text-[13px]">
                <caption className="sr-only">Provider handoffs by source page in the selected window</caption>
                <colgroup>
                  <col className="w-[77%]" />
                  <col className="w-[23%]" />
                </colgroup>
                <thead className="border-y border-[#D8E1EC] text-[12px] text-[#475569]">
                  <tr>
                    <th scope="col" className="py-2.5 pr-3 text-left font-medium">Source page</th>
                    <th scope="col" className="py-2.5 pl-3 text-right font-medium">Handoffs</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E7ECF5]">
                  {summary.sourcePages.map(item => (
                    <tr key={item.sourcePage}>
                      <th scope="row" className="break-all py-3 pr-3 text-left font-medium">{item.sourcePage}</th>
                      <td className="py-3 pl-3 text-right tabular-nums">{item.handoffs.toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <AdminEmptyState title="No source-page attribution"
              message="No source-page handoffs were recorded in this reporting window." />}
          </section>
        </div>
      )}
    </section>
  );
}

export default withAdminBehavioralPage("/admin/referral-attribution", AdminReferralAttributionPage);
