import { reconcileOverviewTrend, type OverviewSearchTrends, type TrendCounts, type TrendSegment } from "@/lib/overviewSearchTrends";
import { OverviewTrendHover } from "./OverviewTrendHover";
import { needsNavyMarkerBorder } from "@/lib/adminSearchPalette";

const numberFormat = new Intl.NumberFormat("en-US");
const compactFormat = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const plotHeight = 80;
const plotWidth = 1000;

function axisLabel(value: number) {
  return value >= 1_000_000 ? compactFormat.format(value) : numberFormat.format(value);
}

function trendAxis(max: number) {
  const roughStep = Math.max(1, max / 4);
  const magnitude = 10 ** Math.floor(Math.log10(roughStep));
  const step = ([1, 2, 5, 10].find(value => value * magnitude >= roughStep) ?? 10) * magnitude;
  const divisions = Math.max(1, Math.ceil(max / step));
  const ceiling = divisions * step;
  const ticks = Array.from({ length: divisions + 1 }, (_, index) => index * step);
  return { ceiling, ticks };
}

/** Reserve the same numeric gutter in every plot, using the widest actual
 * formatted tick across the three breakdowns, not a fixed large blank space. */
export function overviewTrendAxisWidth(groups: readonly (readonly Pick<TrendSegment, "value">[])[]) {
  return Math.max(2, ...groups.flatMap(group => {
    const max = Math.max(0, ...group.map(item => item.value).filter(value => Number.isSafeInteger(value) && value >= 0));
    return trendAxis(max).ticks.map(tick => axisLabel(tick).length);
  }));
}

/** Choose readable labels from actual recorded boundaries. Use a regular
 * integer stride and always preserve the first and exact final boundary.
 * Width is the lower bound of the plot's active CSS container-query tier. */
export function overviewTrendTimeIndices(xs: readonly number[], labels: readonly string[], width: number, maxLabels: number) {
  const last = xs.length - 1;
  if (last <= 0) return last === 0 ? [0] : [];
  if (maxLabels <= 2) return [0, last];
  const stride = Math.ceil(last / (maxLabels - 1));
  const step = [1, 2, 3, 4, 6, 8, 12, 16, 24, 30, 48, 60, 90].find(value => value >= stride) ?? stride;
  const bounds = (index: number) => {
    // Conservative estimate for the existing 10px axis font, including
    // the full-width, inward-aligned labels at both edges.
    const size = Math.max(22, labels[index].length * 5.5);
    const center = xs[index] / plotWidth * width;
    const left = center - (index === 0 ? 0 : index === last ? size : size / 2);
    return { left, right: left + size };
  };
  const result = [0];
  for (let i = step; i < last; i += step) {
    const current = bounds(i);
    if (current.left >= bounds(result[result.length - 1]).right + 5
      && current.right + 5 <= bounds(last).left) result.push(i);
  }
  result.push(last);
  return result;
}

// Monotone cubic interpolation between exact cumulative observations.
function smoothPath(xs: readonly number[], ys: readonly number[]) {
  return "M " + xs[0] + " " + ys[0] + xs.slice(1).map((x, i) => {
    const middle = (xs[i] + x) / 2;
    return " C " + middle + " " + ys[i] + ", " + middle + " " + ys[i + 1] + ", " + x + " " + ys[i + 1];
  }).join("");
}

type CoincidentRun<T> = { from: number; to: number; members: T[] };

/** Equal counts at both ends of a bucket imply exactly the same cubic
 * segment. Group only those segments, not unrelated series with equal final
 * totals. Coalesce consecutive intervals so the color pattern does not reset
 * at every bucket boundary. All indices refer to the original observations. */
function coincidentTrendRuns<T extends { category: string; values: readonly number[] }>(
  items: readonly T[], startIndex: number, pointCount: number,
): CoincidentRun<T>[] {
  const runs: CoincidentRun<T>[] = [];
  const latest = new Map<string, CoincidentRun<T>>();
  for (let from = 0; from < pointCount - 1; from++) {
    const byEndpoints = new Map<string, T[]>();
    for (const item of items) {
      const before = item.values[startIndex + from];
      const after = item.values[startIndex + from + 1];
      // Active series may coincide at zero before their individual first
      // event. Keep those shared baseline portions distinguishable too.
      const key = before + ":" + after;
      const group = byEndpoints.get(key) ?? [];
      group.push(item);
      byEndpoints.set(key, group);
    }
    for (const members of byEndpoints.values()) {
      if (members.length < 2) continue;
      const key = members.map(item => item.category).join(" ");
      const previous = latest.get(key);
      if (previous && previous.to === from) {
        previous.to = from + 1;
      } else {
        const run = { from, to: from + 1, members };
        runs.push(run);
        latest.set(key, run);
      }
    }
  }
  return runs;
}

type TrendBreakdown = {
  total: number;
  segments: readonly TrendSegment[];
  series: TrendCounts | null;
};

export function OverviewCumulativeTrend({ total, segments, trends, series, label, heading = label, comparison, fullWidth = false, axisWidth = overviewTrendAxisWidth([segments, comparison?.segments ?? []]) }: {
  total: number;
  segments: readonly TrendSegment[];
  trends: OverviewSearchTrends | null;
  series: TrendCounts | null;
  label: string;
  heading?: string;
  axisWidth?: number;
  comparison?: TrendBreakdown;
  fullWidth?: boolean;
}) {
  const primary = trends && reconcileOverviewTrend(total, segments, series, trends.times);
  const secondary = trends && comparison && reconcileOverviewTrend(comparison.total, comparison.segments, comparison.series, trends.times);
  // Both search partitions describe the same records, not additive totals.
  // Require agreement at every real bucket boundary, not just the endpoint.
  const consistent = !comparison || (primary && secondary && total === comparison.total
    && new Set([...primary, ...secondary].map(item => item.category)).size === primary.length + secondary.length
    && trends?.times.every((_, i) =>
      primary.reduce((sum, item) => sum + item.values[i], 0) === secondary.reduce((sum, item) => sum + item.values[i], 0)));
  const lines = primary && consistent ? [...primary, ...(secondary || [])] : null;
  if (!lines || !trends) {
    return <p role="status" className="text-xs text-[#CBD5E1]">Trend unavailable.</p>;
  }
  // Reconcile the complete reporting window before cropping the visual domain.
  // Keep the zero boundary immediately before the first positive observation;
  // never trim internal or trailing idle periods or shift recorded timestamps.
  const allTimes = trends.times;
  const firstActiveIndex = allTimes.findIndex((_, index) => lines.some(item => item.values[index] > 0));
  const startIndex = Math.max(0, firstActiveIndex - 1);
  const times = allTimes.slice(startIndex);
  const start = Date.parse(times[0]), end = Date.parse(times[times.length - 1]);
  const xs = times.map(time => (Date.parse(time) - start) / (end - start) * plotWidth);
  const max = Math.max(...lines.map(item => item.value));
  const { ceiling, ticks } = trendAxis(max === 0 ? 5 : max);
  const height = fullWidth ? (comparison ? 144 : 96) : (comparison ? 208 : plotHeight);
  const y = (value: number) => height * (1 - value / ceiling);
  const id = "overview-trend-" + label.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const hour = trends.window.granularity === "hour";
  const timeZone = trends.window.timeZone;
  const shortTime = new Intl.DateTimeFormat("en-US", hour
    ? { timeZone, hour: "numeric", minute: "2-digit" }
    : { timeZone, month: "short", day: "numeric" });
  const exactTime = new Intl.DateTimeFormat("en-US", {
    timeZone, month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "shortOffset",
  });
  const formatShort = (time: string) => shortTime.format(new Date(time)).replace(/:00(?=\s)/, "");
  const describe = (items: readonly TrendSegment[]) => items.map(item => item.label + " " + numberFormat.format(item.value)).join(", ");
  const description = comparison
    ? label + ": By Platform: " + describe(segments) + "; By Performance: " + describe(comparison.segments) + "; total searches " + numberFormat.format(total)
    : label + ": " + describe(lines) + "; total " + numberFormat.format(total);
  const timeLabels = times.map(formatShort);
  // Base density on actual plot width, not the viewport or the number of
  // observations. On a wide plot a partial final hour remains legible.
  const timeAxisLayouts = [
    { density: "compact", className: "block @min-[16rem]:hidden", indices: [0, times.length - 1] },
    { density: "small", className: "hidden @min-[16rem]:block @min-[24rem]:hidden", indices: overviewTrendTimeIndices(xs, timeLabels, 256, 4) },
    { density: "medium", className: "hidden @min-[24rem]:block @min-[42rem]:hidden", indices: overviewTrendTimeIndices(xs, timeLabels, 384, 6) },
    { density: "wide", className: "hidden @min-[42rem]:block", indices: overviewTrendTimeIndices(xs, timeLabels, 672, 6) },
  ];
  // Full search charts display all eight categories, including zero-valued ones.
  // Other product charts retain their existing inactive-series behavior.
  const plotLines = lines.flatMap((item, i) => {
    if (item.value === 0) return [];
    const ys = item.values.slice(startIndex).map(y);
    // Crop only the common reporting axis. Every active category must start
    // at that same boundary, including its real zero values before activity.
    return [{ ...item, index: i, ys, path: smoothPath(xs, ys) }];
  });
  // Zero is plotted at the true baseline, never raised to imply activity.
  // Marked dash slots make overlapping zero categories distinguishable on navy.
  const zeroLines = comparison && firstActiveIndex >= 0 ? lines.flatMap((item, i) =>
    item.value === 0 ? [{ ...item, index: i, ys: times.map(() => height), path: `M 0 ${height} H ${plotWidth}` }] : [],
  ) : [];
  const paintOrder = [...plotLines].sort((a, b) => b.value - a.value || a.index - b.index);
  const coincidentRuns = coincidentTrendRuns(paintOrder, startIndex, times.length);
  const endpointGroups = new Map<number, typeof plotLines>();
  for (const item of [...plotLines, ...zeroLines]) {
    const group = endpointGroups.get(item.value) ?? [];
    group.push(item);
    endpointGroups.set(item.value, group);
  }
  return (
    <figure data-testid="overview-cumulative-trend" className="relative min-w-0">
      <figcaption className={fullWidth ? "sr-only" : "mb-2 text-xs font-medium text-[#CBD5E1]"}>{heading}</figcaption>
      {startIndex > 0 && <p className="sr-only">No recorded activity before {exactTime.format(new Date(times[0]))} in the selected period.</p>}
      <div role="img" aria-label={description} data-trend-start={times[0]} data-trend-end={times[times.length - 1]} className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-1 gap-y-1">
        <div aria-hidden="true" data-testid="overview-trend-axis-gutter" className="relative text-right text-[10px] leading-3 tabular-nums text-[#CBD5E1]"
          style={{ width: axisWidth + "ch", height }}>
          {ticks.map(tick => <span key={tick} className="absolute right-0 -translate-y-1/2" style={{ top: y(tick) }}>{axisLabel(tick)}</span>)}
        </div>
        <div aria-hidden="true" className="relative min-w-0" style={{ height }}>
          <svg viewBox={"0 0 1000 " + height} preserveAspectRatio="none" className="h-full w-full overflow-visible">
            <defs>
              {plotLines.map(item => (
                <linearGradient key={item.category} id={id + "-" + item.index} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor={item.color} stopOpacity="0.08" />
                  <stop offset="100%" stopColor={item.color} stopOpacity="0.008" />
                </linearGradient>
              ))}
            </defs>
            {ticks.map(tick => <line key={tick} x1="0" x2="1000" y1={y(tick)} y2={y(tick)} stroke={comparison ? "#273749" : "#334155"} strokeWidth="1" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />)}
            {paintOrder.map(item => <path key={item.category} d={item.path + " L 1000 " + height + " L 0 " + height + " Z"} fill={"url(#" + id + "-" + item.index + ")"} />)}
            <path data-trend-axes="true" d={`M 0 0 V ${height} H ${plotWidth}`} fill="none"
              stroke="#94A3B8" strokeWidth="1" vectorEffect="non-scaling-stroke" />
            {firstActiveIndex < 0 && <path data-trend-zero-baseline="true" d={`M 0 ${height} H ${plotWidth}`} fill="none" stroke="#94A3B8" strokeWidth="2" vectorEffect="non-scaling-stroke" />}
            {zeroLines.map((item, index) => {
              const slot = 100 / (8 * zeroLines.length);
              return <path key={"zero-" + item.category} data-trend-zero-category={item.category} data-trend-final={0}
                d={item.path} fill="none" stroke={item.color} strokeWidth={2} pathLength={100}
                strokeDasharray={zeroLines.length === 1 ? "2 4" : slot + " " + slot * (zeroLines.length - 1)}
                strokeDashoffset={zeroLines.length === 1 ? 0 : -slot * index}
                vectorEffect="non-scaling-stroke" />;
            })}
            {paintOrder.map(item => (
              <path key={item.category} data-trend-category={item.category} data-trend-final={item.value}
                d={item.path} fill="none" stroke={item.color} strokeWidth={2}
                strokeLinecap="round" vectorEffect="non-scaling-stroke" />
            ))}
            {/* The last-painted member is the solid base. Each other member
                owns a disjoint dash slot on the exact same path, including
                three-way and larger overlaps. Normalize the dash cycle to
                the actual run so even a short partial bucket gets a cycle. */}
            {coincidentRuns.flatMap(({ from, to, members }) => {
              const categories = members.map(item => item.category).join(" ");
              const repetitions = Math.max(1, Math.round((xs[to] - xs[from]) / 80));
              const slot = 100 / (repetitions * members.length);
              return members.slice(0, -1).map((item, index) => (
                <path key={categories + ":" + from + ":" + item.category}
                  data-trend-overlap={categories} data-trend-overlap-category={item.category}
                  data-trend-overlap-from={startIndex + from} data-trend-overlap-to={startIndex + to}
                  d={smoothPath(xs.slice(from, to + 1), item.ys.slice(from, to + 1))}
                  pathLength={100} fill="none" stroke={item.color} strokeWidth={2}
                  strokeDasharray={slot + " " + slot * (members.length - 1)} strokeDashoffset={-slot * index}
                  strokeLinecap="butt" vectorEffect="non-scaling-stroke" />
              ));
            })}
          </svg>
          {/* Pixel-sized points remain legible at small chart widths. No change
              to the curve coordinates, approved colors or 2px line strokes. */}
          {plotLines.filter(item => needsNavyMarkerBorder(item.color)).flatMap(item => {
            const first = item.values.slice(startIndex).findIndex(value => value > 0);
            const middle = Math.floor((first + times.length - 1) / 2);
            return [...new Set([first, middle])].filter(index => index > 0 && index < times.length - 1)
              .map(index => <span key={item.category + ":" + index} data-trend-contrast-point={item.category}
                className="pointer-events-none absolute size-[7px] -translate-x-1/2 -translate-y-1/2 rounded-full border"
                style={{ left: xs[index] / plotWidth * 100 + "%", top: item.ys[index], backgroundColor: item.color, borderColor: "#94A3B8" }} />);
          })}
          {/* The zero dots sit at the actual baseline, with fixed pixel sizing
              and alternate category colors when several zero trends coincide. */}
          {Array.from({ length: zeroLines.length ? Math.max(6, zeroLines.length * 2) : 0 }, (_, index) => {
            const item = zeroLines[index % zeroLines.length];
            const count = Math.max(6, zeroLines.length * 2);
            return <span key={"zero-point-" + index} data-trend-zero-point={item.category}
              className="pointer-events-none absolute size-[7px] -translate-x-1/2 -translate-y-1/2 rounded-full border"
              style={{ left: (index + 1) / (count + 1) * 100 + "%", top: height, backgroundColor: item.color, borderColor: "#94A3B8" }} />;
          })}
          {/* One marker at each exact final value. Coincident endpoints share
              a segmented ring instead of painting one marker over another. */}
          {Array.from(endpointGroups.values()).map(group => {
            const item = group[0];
            const categories = group.map(member => member.category).join(" ");
            const top = item.ys[item.ys.length - 1];
            if (group.length === 1) return (
              <span key={categories} data-trend-marker={categories} className="pointer-events-none absolute size-[10px] -translate-x-1/2 -translate-y-1/2 rounded-full border"
                style={{ left: "100%", top, backgroundColor: item.color, borderColor: needsNavyMarkerBorder(item.color) ? "#64748B" : item.color }} />
            );
            const stops = group.map((member, index) => member.color + " " + 360 * index / group.length + "deg " + 360 * (index + 1) / group.length + "deg");
            return (
              <span key={categories} data-trend-marker={categories} data-trend-shared-endpoint="true"
                className="pointer-events-none absolute flex size-[10px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full"
                style={{ left: "100%", top, background: "conic-gradient(" + stops.join(", ") + ")" }}>
                <span className="size-[3px] rounded-full bg-[#0C1B2B]" />
              </span>
            );
          })}
          {firstActiveIndex < 0 ? <p className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-[#CBD5E1]">No recorded activity.</p> : <OverviewTrendHover xs={xs} times={times}
            timeLabels={times.map(time => exactTime.format(new Date(time)))}
            ceiling={ceiling}
            lines={plotLines.map(item => ({
              category: item.category, label: item.label, color: item.color, values: item.values.slice(startIndex),
            }))} />}
        </div>
        <div aria-hidden="true" className="relative col-start-2 h-4 @container text-[10px] leading-3 text-[#CBD5E1]">
          {timeAxisLayouts.map(layout => (
            <div key={layout.density} data-trend-axis-density={layout.density} className={layout.className}>
              {layout.indices.map(index => <span key={times[index]} data-trend-time-index={startIndex + index}
                className={"absolute whitespace-nowrap " + (index === 0 ? "" : index === times.length - 1 ? "-translate-x-full" : "-translate-x-1/2")}
                style={{ left: xs[index] / 10 + "%" }}>{timeLabels[index]}</span>)}
            </div>
          ))}
        </div>
      </div>
      {/* Clip the entire table wrapper, including the CSS table caption box. Keep the full selected reporting window. */}
      <div className="sr-only" data-testid="overview-trend-accessible-data">
        <table>
          <caption>{label} — accumulated counts at bucket boundaries</caption>
          <thead><tr><th scope="col">Through (local time)</th>{lines.map(item => <th key={item.category} scope="col">{item.label}</th>)}</tr></thead>
          <tbody>{allTimes.map((time, i) => <tr key={time}><th scope="row">{exactTime.format(new Date(time))}</th>{lines.map(item => <td key={item.category}>{numberFormat.format(item.values[i])}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </figure>
  );
}
