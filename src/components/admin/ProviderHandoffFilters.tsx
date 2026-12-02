"use client";

import { ActivityDataInfo } from "@/components/admin/ActivityDataInfo";
import { SearchMonitorSelect } from "@/components/admin/SearchMonitorSelect";
import { AdminOperationalDateRangeFields } from "@/components/admin/AdminOperationalDateRangeFields";
import type { HandoffDateRange } from "@/lib/adminHandoffDateRange";
import {
  providerHandoffCorrelationOptions,
  type ProviderHandoffFilterScope,
  type ProviderHandoffFilterValues,
} from "@/lib/adminProviderHandoffFilterUrl";
import type { HandoffProviderOption } from "@/lib/adminHandoffProviderOptions";

const productOptions = [
  { value: "", label: "All products" },
  { value: "FLIGHT", label: "Flights" },
  { value: "HOTEL", label: "Hotels" },
  { value: "CAR", label: "Cars" },
];
const identityOptions = [
  { value: "all", label: "All identities" },
  { value: "registered", label: "Registered" },
  { value: "guest", label: "Guest" },
  { value: "unattributed", label: "Unattributed" },
];
/**
 * The standalone handoffs workspace has one explicit apply action: choosing
 * a dropdown edits only its form field, not the active record query. Existing
 * deep-linked customer/date/environment scope stays in hidden form controls.
 * Backend authorization and strict query validation remain unchanged.
 */
export function ProviderHandoffFilters({
  initial,
  scope,
  range,
  providerOptions,
  now,
  timeZone,
}: {
  initial: ProviderHandoffFilterValues;
  scope: ProviderHandoffFilterScope;
  range: HandoffDateRange;
  providerOptions: readonly HandoffProviderOption[];
  now: string;
  timeZone: string;
}) {

  return (
    <form
      action="/admin/redirects"
      method="get"
      role="search"
      aria-label="Filter provider handoffs"
      className="min-w-0"
    >
      <header className="border-b border-[#D8E1EC] pb-4 pt-1">
        <h1 className="text-[20px] font-semibold leading-7 tracking-[-0.02em] text-[#020617]">
          Provider Handoffs
        </h1>
      </header>

      {/* These scopes are intentional backend context, not user-facing filters. */}
      {initial.environment ? <input type="hidden" name="environment" value={initial.environment} /> : null}
      {scope.userId ? <input type="hidden" name="userId" value={scope.userId} /> : null}
      {scope.visitorId ? <input type="hidden" name="visitorId" value={scope.visitorId} /> : null}
      {scope.sourcePage ? <input type="hidden" name="sourcePage" value={scope.sourcePage} /> : null}

      <div data-testid="provider-handoffs-filter-row" className="grid min-w-0 grid-cols-1 items-center gap-2 border-b border-[#D8E1EC] py-4 text-[13px] sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-[repeat(4,minmax(0,1fr))_minmax(180px,1.25fr)_104px] lg:gap-1.5 lg:[&_[aria-haspopup=listbox]]:px-2">
        <AdminOperationalDateRangeFields
          testId="provider-handoffs-date-range"
          initialRange={range}
          initialFrom={scope.from || ""}
          initialTo={scope.to || ""}
          now={now} timeZone={timeZone}
          legacyOptions={range === "24h" ? [{ value: "24h", label: "Last 24 hrs (legacy)" }] : []}
        />
        <div className="min-w-0">
          <SearchMonitorSelect label="Provider" name="provider"
            value={initial.provider} options={providerOptions} appearance="fare"
            truncateLabel />
        </div>
        <div className="min-w-0">
          <SearchMonitorSelect label="Product" name="product"
            value={initial.product} options={productOptions} appearance="fare" truncateLabel />
        </div>
        <div className="min-w-0">
          <SearchMonitorSelect label="Identity" name="identity"
            value={initial.identity} options={identityOptions} appearance="fare"
            clearFieldNamesOnChange={["userId", "visitorId"]} truncateLabel />
        </div>
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-1">
          <SearchMonitorSelect label="Search link" name="correlation"
            value={initial.correlation} options={providerHandoffCorrelationOptions} appearance="fare" align="end"
            truncateLabel />
          <ActivityDataInfo label="Search correlation information" align="end" pinOnClick={false}>
            <p className="mb-1 font-semibold text-[#020617]">Search correlation</p>
            <div className="space-y-1">
              <p><strong>All correlations</strong> — Shows all recorded provider handoffs, whether linked or unlinked.</p>
              <p><strong>Linked to search</strong> — Handoffs with a verified connection to the original search that generated them.</p>
              <p><strong>Unlinked to search</strong> — Recorded handoffs whose connection to the original search could not be verified.</p>
            </div>
          </ActivityDataInfo>
        </div>
        <button
          type="submit"
          className="inline-flex h-10 w-full min-w-0 items-center justify-center whitespace-nowrap rounded-lg bg-[#004BB8] px-3 text-[13px] font-medium text-white transition-colors hover:bg-[#003D97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#004BB8]"
        >
          Apply filters
        </button>
      </div>
    </form>
  );
}
