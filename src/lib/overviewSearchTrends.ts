import { adminLocalDate, adminStartOfLocalDay, resolveAdminTimeZone, shiftAdminCalendarDate } from "./adminLocalTime";
import { applicationMetadata, type ApplicationSource } from "./application-source";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
export type TrendBucket = { from: string; to: string };
export type OverviewTrendCategory = ApplicationSource | "SUCCESS" | "FAILED" | "PARTIAL" | "FLIGHT" | "HOTEL" | "CAR";
export type TrendCounts = Readonly<Record<string, readonly number[]>>;
export type TrendWindow = {
  from: string;
  to: string;
  timeZone: string;
  granularity: "hour" | "day";
  buckets: TrendBucket[];
};
export type OverviewSearchTrends = {
  environment: string;
  window: TrendWindow;
  times: string[];
  platforms: TrendCounts;
  performance: TrendCounts | null;
  handoffs: TrendCounts | null;
};
export type TrendAggregateRow = {
  bucket: number;
  kind: string;
  source: string | null;
  status: string | null;
  count: bigint | number;
};
export const overviewVisitorTrendCategories = ["SEARCH_COMPLETED", "RESULTS_VIEWED", "OFFER_SELECTED", "PROVIDER_HANDOFF_STARTED"] as const;
export type VisitorTrendCategory = (typeof overviewVisitorTrendCategories)[number];
export type TrendSegment = { category: OverviewTrendCategory | VisitorTrendCategory; label: string; color: string; value: number };
export type VisitorTrendAggregateRow = { bucket: number; category: string; count: bigint | number };
export type OverviewVisitorTrend = {
  environment: string;
  window: TrendWindow;
  times: string[];
  series: TrendCounts;
};

/** Cover the exact half-open reporting window, including a partial last bucket.
 * Short windows use elapsed hours (including both repeated DST hours); longer
 * windows use the viewer's local calendar day boundaries. */
export function overviewTrendWindow(from: Date, to: Date, timeZone: string): TrendWindow {
  const start = from.getTime(), end = to.getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end || end - start > 91 * DAY) {
    throw new Error("Invalid trend window");
  }
  const zone = resolveAdminTimeZone(timeZone);
  const granularity = end - start <= 25 * HOUR ? "hour" : "day";
  const buckets: TrendBucket[] = [];
  for (let cursor = start; cursor < end;) {
    let next = cursor + HOUR;
    if (granularity === "day") {
      const day = shiftAdminCalendarDate(adminLocalDate(new Date(cursor), zone), 1);
      const midnight = day && adminStartOfLocalDay(day, zone);
      if (!midnight) throw new Error("Invalid calendar boundary");
      next = midnight.getTime();
    }
    next = Math.min(end, next);
    if (next <= cursor || buckets.length >= 92) throw new Error("Invalid trend bucket");
    buckets.push({ from: new Date(cursor).toISOString(), to: new Date(next).toISOString() });
    cursor = next;
  }
  return { from: from.toISOString(), to: to.toISOString(), timeZone: zone, granularity, buckets };
}

function counts(keys: string[], length: number): Record<string, number[]> {
  return Object.fromEntries(keys.map(key => [key, Array<number>(length).fill(0)]));
}
function add(series: Record<string, number[]>, key: string, index: number, value: number) {
  const next = series[key][index] + value;
  if (!Number.isSafeInteger(next)) throw new Error("Invalid trend count");
  series[key][index] = next;
}
function accumulate(series: Record<string, number[]>) {
  for (const values of Object.values(series)) {
    for (let i = 1; i < values.length; i++) {
      values[i] += values[i - 1];
      if (!Number.isSafeInteger(values[i])) throw new Error("Invalid cumulative count");
    }
  }
  return series;
}

/** SQL supplies grouped canonical records only. Missing buckets are zero only
 * after a successful complete read; point zero is the start of the window. */
export function buildOverviewSearchTrends(environment: string, window: TrendWindow, rows: TrendAggregateRow[]): OverviewSearchTrends {
  const times = [window.from, ...window.buckets.map(bucket => bucket.to)];
  const platforms = counts(["WEB", "IOS", "ANDROID", "BOT", "UNKNOWN"], times.length);
  const performance = counts(["SUCCESS", "FAILED", "PARTIAL"], times.length);
  const handoffs = counts(["FLIGHT", "HOTEL", "CAR"], times.length);
  let validPerformance = true, validHandoffs = true;
  for (const row of rows) {
    const value = Number(row.count);
    if (!Number.isSafeInteger(row.bucket) || row.bucket < 0 || row.bucket >= window.buckets.length
      || !Number.isSafeInteger(value) || value < 0) throw new Error("Invalid trend aggregate");
    const index = row.bucket + 1;
    if (row.kind === "searches") {
      const source = applicationMetadata({ applicationSource: row.source as ApplicationSource }).applicationSource;
      add(platforms, source, index, value);
      if (row.status && Object.hasOwn(performance, row.status)) add(performance, row.status, index, value);
      else validPerformance = false;
    } else if (row.kind === "handoffs") {
      if (row.source && Object.hasOwn(handoffs, row.source)) add(handoffs, row.source, index, value);
      else validHandoffs = false;
    } else throw new Error("Unknown trend aggregate kind");
  }
  return { environment, window, times, platforms: accumulate(platforms),
    performance: validPerformance ? accumulate(performance) : null,
    handoffs: validHandoffs ? accumulate(handoffs) : null };
}

/** Same four eligible journey action-event counts as Visitor Activity, not
 * unique visitors, all operational searches, or a conversion funnel. */
export function buildOverviewVisitorTrend(environment: string, window: TrendWindow, rows: VisitorTrendAggregateRow[]): OverviewVisitorTrend {
  const times = [window.from, ...window.buckets.map(bucket => bucket.to)];
  const series = counts([...overviewVisitorTrendCategories], times.length);
  for (const row of rows) {
    const value = Number(row.count);
    if (!Number.isSafeInteger(row.bucket) || row.bucket < 0 || row.bucket >= window.buckets.length
      || !Object.hasOwn(series, row.category) || !Number.isSafeInteger(value) || value < 0) {
      throw new Error("Invalid visitor trend aggregate");
    }
    add(series, row.category, row.bucket + 1, value);
  }
  return { environment, window, times, series: accumulate(series) };
}

/** Independent reads can race. Never show a trend that disagrees with the
 * adjacent canonical donut, including omitted or unverified categories. */
export function reconcileOverviewTrend(total: number, segments: readonly TrendSegment[], series: TrendCounts | null, times: readonly string[]) {
  if (!series || !Number.isSafeInteger(total) || total < 0 || segments.length === 0
    || segments.reduce((sum, item) => sum + item.value, 0) !== total || times.length < 2) return null;
  if (!times.every((time, i) => Number.isFinite(Date.parse(time)) && (i === 0 || Date.parse(time) > Date.parse(times[i - 1])))) return null;
  const keys = new Set(segments.map(item => item.category));
  if (keys.size !== segments.length) return null;
  for (const values of Object.values(series)) {
    if (values.length !== times.length || values[0] !== 0 || !values.every((value, i) =>
      Number.isSafeInteger(value) && value >= 0 && (i === 0 || value >= values[i - 1]))) return null;
  }
  if (Object.values(series).reduce((sum, values) => sum + values[values.length - 1], 0) !== total) return null;
  const result = segments.map(segment => ({ ...segment, values: series[segment.category] }));
  if (result.some(item => !item.values || !Number.isSafeInteger(item.value) || item.value < 0 || item.values[item.values.length - 1] !== item.value)) return null;
  return result;
}
