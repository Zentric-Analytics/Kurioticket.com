import { parseAttributionDays, referralAttributionWindow } from "./adminReportingRanges";

type Raw = Record<string, string | string[] | undefined>;

/** Only known list-query fields return to the records page from a detail.
 * Never accept a caller-supplied URL or redirect destination. */
const listKeys = ["environment", "product", "identity", "userId", "visitorId", "provider", "correlation", "from", "to", "cursor", "limit", "sourcePage", "pageTrail", "range"] as const;
export function handoffListParams(raw: Raw) {
  const result = new URLSearchParams();
  for (const key of listKeys) {
    const value = raw[key];
    if (typeof value === "string" && value.length > 0 && value.length <= (key === "pageTrail" ? 8192 : 2048)) result.set(key, value);
  }
  return result;
}
export function handoffReturnHref(raw: Raw) {
  const params = handoffListParams(raw);
  return "/admin/redirects" + (params.size ? "?" + params.toString() : "");
}

/** Detail routes inherit only validated list-state keys; the environment is
 * forced from the record, and no caller-controlled redirect URL is accepted. */
export function handoffDetailHref(id: string, environment: "staging" | "production", raw: Raw) {
  const params = handoffListParams(raw);
  params.set("environment", environment);
  return "/admin/redirects/" + encodeURIComponent(id) + "?" + params.toString();
}

export function referralReportingAsOf(raw: Raw, now: Date): Date | undefined {
  const value = raw.asOf;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return undefined;
  const at = new Date(value);
  return Number.isFinite(at.getTime()) && at <= now && at.toISOString() === value ? at : undefined;
}

/** Keep the exact report bounds, map legacy filters, and start at page one. */
export function unlinkedHandoffsHref(raw: Raw, window?: { start: string; end: string }): string {
  const params = handoffListParams(raw);
  params.set("correlation", "unavailable");
  params.delete("cursor");
  params.delete("pageTrail");
  params.delete("limit");
  if (window) {
    params.set("range", "custom");
    params.set("from", window.start);
    params.set("to", window.end);
  }
  const provider = typeof raw.recordProvider === "string" ? raw.recordProvider.trim() : "";
  const product = raw.recordProduct;
  if (!params.has("provider") && provider && provider.length <= 100 && !/[\u0000-\u001f\u007f]/.test(provider)) {
    params.set("provider", provider);
  }
  if (!params.has("product") && (product === "FLIGHT" || product === "HOTEL" || product === "CAR")) {
    params.set("product", product);
  }
  return "/admin/redirects?" + params.toString();
}

/** Translate bookmarked Referral windows to the same absolute bounds used by the report. */
export function legacyUnlinkedHandoffsHref(raw: Raw, now: Date, timeZone: string): string | null {
  if ([raw.range, raw.from, raw.to].some(value => typeof value === "string" && value)
      || (raw.asOf === undefined && raw.period === undefined && raw.days === undefined)) return unlinkedHandoffsHref(raw);

  const daysValue = typeof raw.days === "string" ? raw.days : null;
  const period = raw.period === "today" || daysValue === "today" || (daysValue === null && raw.period === undefined)
    ? "today" : "rolling";
  const days = parseAttributionDays(daysValue === "today" ? null : daysValue);
  if (days === null) return null;
  return unlinkedHandoffsHref(raw, referralAttributionWindow(days, period, timeZone, referralReportingAsOf(raw, now) ?? now));
}

/** Detail bookmarks from the retired view keep their reporting context. */
export function referralHandoffReturnHref(raw: Raw, now: Date, timeZone: string): string | null {
  if (raw.origin !== "unlinked-handoffs" && raw.origin !== "providers-attribution" && raw.origin !== "referral-attribution") return null;
  const today = raw.period === "today" && raw.days === undefined;
  const rolling = raw.period === undefined && typeof raw.days === "string" && parseAttributionDays(raw.days) !== null;
  if ((!today && !rolling) || !referralReportingAsOf(raw, now)) return null;
  return legacyUnlinkedHandoffsHref(raw, now, timeZone);
}
