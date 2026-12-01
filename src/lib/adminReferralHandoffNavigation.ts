/** Use the server-generated attribution boundaries, not an independently
 * recomputed "last N days" window, when drilling into handoff records. */
export function referralHandoffHref(input: {
  start: string;
  end: string;
  environment: "staging" | "production";
  provider?: string;
  product?: "flight" | "hotel" | "car";
  correlation?: "exact" | "unavailable";
  sourcePage?: string;
}) {
  const params = new URLSearchParams({
    environment: input.environment,
    from: input.start,
    to: input.end,
  });
  if (input.provider) params.set("provider", input.provider);
  if (input.product) params.set("product", input.product.toUpperCase());
  if (input.correlation) params.set("correlation", input.correlation);
  if (input.sourcePage) params.set("sourcePage", input.sourcePage);
  return "/admin/redirects?" + params.toString();
}


/** Build a read-only, in-place Providers query. No navigation destination is
 * returned: the existing protected handoff API serves the records inside
 * Referral Attribution. The correlation and reporting window cannot drift. */
export function referralUnlinkedRecordsParams(input: {
  start: string;
  end: string;
  environment: "staging" | "production";
  provider?: string;
  product?: "FLIGHT" | "HOTEL" | "CAR";
  cursor?: string | null;
  limit?: number;
}) {
  const params = new URLSearchParams({
    environment: input.environment,
    from: input.start,
    to: input.end,
    correlation: "unavailable",
    limit: String(input.limit ?? 25),
  });
  if (input.provider) params.set("provider", input.provider);
  if (input.product) params.set("product", input.product);
  if (input.cursor) params.set("cursor", input.cursor);
  return params;
}

/** Only known list-query fields return to the records page from a detail.
 * Never accept a caller-supplied URL or redirect destination. */
const listKeys = ["environment", "product", "identity", "userId", "visitorId", "provider", "correlation", "from", "to", "cursor", "limit", "sourcePage", "pageTrail", "range"] as const;
export function handoffListParams(raw: Record<string, string | string[] | undefined>) {
  const result = new URLSearchParams();
  for (const key of listKeys) {
    const value = raw[key];
    if (typeof value === "string" && value.length > 0 && value.length <= (key === "pageTrail" ? 8192 : 2048)) result.set(key, value);
  }
  return result;
}
export function handoffReturnHref(raw: Record<string, string | string[] | undefined>) {
  const params = handoffListParams(raw);
  return "/admin/redirects" + (params.size ? "?" + params.toString() : "");
}

/** Detail routes inherit only validated list-state keys; the environment is
 * forced from the record, and no caller-controlled redirect URL is accepted. */
export function handoffDetailHref(id: string, environment: "staging" | "production", raw: Record<string, string | string[] | undefined>) {
  const params = handoffListParams(raw);
  params.set("environment", environment);
  return "/admin/redirects/" + encodeURIComponent(id) + "?" + params.toString();
}

type Raw = Record<string, string | string[] | undefined>;
type ProductFilter = "" | "FLIGHT" | "HOTEL" | "CAR";
type ReferralPeriod = "today" | "rolling";

export type ReferralHandoffRecordsState = {
  provider: string;
  product: ProductFilter;
  cursor: string | null;
  previousCursors: Array<string | null>;
  page: number;
};

const cursorPattern = /^[A-Za-z0-9_-]{1,2048}$/;
const firstPage = ".";

export function referralReportingAsOf(raw: Raw, now: Date): Date | undefined {
  const value = raw.asOf;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return undefined;
  const at = new Date(value);
  return Number.isFinite(at.getTime()) && at <= now && at.toISOString() === value ? at : undefined;
}

export function referralHandoffRecordsState(raw: Raw): ReferralHandoffRecordsState {
  const provider = typeof raw.recordProvider === "string" ? raw.recordProvider.trim() : "";
  const product = raw.recordProduct;
  const cursor = typeof raw.recordCursor === "string" && cursorPattern.test(raw.recordCursor) ? raw.recordCursor : null;
  const trail = typeof raw.recordTrail === "string" && raw.recordTrail.length <= 4096
    ? raw.recordTrail.split(",") : [];
  const previousCursors = cursor && trail.every(token => token === firstPage || cursorPattern.test(token))
    ? trail.map(token => token === firstPage ? null : token) : [];
  const page = typeof raw.recordPage === "string" && /^[1-9]\d{0,8}$/.test(raw.recordPage) ? Number(raw.recordPage) : 1;
  return {
    provider: provider.length <= 100 && !/[\u0000-\u001f\u007f]/.test(provider) ? provider : "",
    product: product === "FLIGHT" || product === "HOTEL" || product === "CAR" ? product : "",
    cursor,
    previousCursors,
    page: cursor ? Math.max(2, page, previousCursors.length + 1) : 1,
  };
}

function referralContextParams(
  asOf: string,
  period: ReferralPeriod,
  days: number,
  state: ReferralHandoffRecordsState,
) {
  const params = new URLSearchParams({ asOf });
  if (period === "today") params.set("period", "today");
  else params.set("days", String(days));
  if (state.provider) params.set("recordProvider", state.provider);
  if (state.product) params.set("recordProduct", state.product);
  if (state.cursor) {
    params.set("recordCursor", state.cursor);
    params.set("recordPage", String(state.page));
    const previous = state.previousCursors.map(cursor => cursor ?? firstPage);
    while (previous.join(",").length > 4096) previous.shift();
    if (previous.length) params.set("recordTrail", previous.join(","));
  }
  return params;
}

export function referralHandoffDetailHref(input: {
  id: string;
  environment: "staging" | "production";
  embedded: boolean;
  asOf: string;
  period: ReferralPeriod;
  days: number;
  state: ReferralHandoffRecordsState;
}) {
  const params = referralContextParams(input.asOf, input.period, input.days, input.state);
  params.set("environment", input.environment);
  params.set("origin", input.embedded ? "providers-attribution" : "referral-attribution");
  return "/admin/redirects/" + encodeURIComponent(input.id) + "?" + params.toString();
}

/** Only the two authorized Referral Attribution surfaces can receive this return context. */
export function referralHandoffReturnHref(raw: Raw, now = new Date()): string | null {
  const embedded = raw.origin === "providers-attribution";
  if (!embedded && raw.origin !== "referral-attribution") return null;
  const asOf = referralReportingAsOf(raw, now);
  const days = typeof raw.days === "string" && /^[1-9]\d?$/.test(raw.days) ? Number(raw.days) : 0;
  const period = raw.period === "today" && raw.days === undefined ? "today" : days >= 1 && days <= 90 && raw.period === undefined ? "rolling" : null;
  if (!asOf || !period) return null;
  const params = referralContextParams(asOf.toISOString(), period, days, referralHandoffRecordsState(raw));
  if (embedded) params.set("view", "attribution");
  const path = embedded ? "/admin/providers" : "/admin/referral-attribution";
  return path + "?" + params.toString() + "#unlinked-handoffs";
}
