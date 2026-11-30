import { reconcileOverviewTrend, type OverviewSearchTrends, type TrendCounts, type TrendSegment } from "@/lib/overviewSearchTrends";

const numberFormat = new Intl.NumberFormat("en-US");
const compactFormat = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const plotHeight = 80;
const plotWidth = 1000;
const labelGap = 13;

function axisLabel(value: number) {
  return value >= 1_000_000 ? compactFormat.format(value) : numberFormat.format(value);
}

// Monotone cubic interpolation between exact cumulative observations.
function smoothPath(xs: readonly number[], ys: readonly number[]) {
  return "M " + xs[0] + " " + ys[0] + xs.slice(1).map((x, i) => {
    const middle = (xs[i] + x) / 2;
    return " C " + middle + " " + ys[i] + ", " + middle + " " + ys[i + 1] + ", " + x + " " + ys[i + 1];
  }).join("");
}

/** Move only labels, not data. Leader lines keep tied endpoints identifiable. */
function labelPositions(ends: readonly number[]) {
  const ordered = ends.map((y, index) => ({ y, index })).sort((a, b) => a.y - b.y || a.index - b.index);
  const positions: number[] = [];
  for (let i = 0; i < ordered.length; i++) {
    positions[i] = Math.max(6, ordered[i].y, i ? positions[i - 1] + labelGap : 0);
  }
  for (let i = positions.length - 1; i >= 0; i--) {
    positions[i] = Math.min(positions[i], i === positions.length - 1 ? plotHeight - 6 : positions[i + 1] - labelGap);
  }
  const result: number[] = [];
  ordered.forEach((item, i) => { result[item.index] = positions[i]; });
  return result;
}

export function OverviewCumulativeTrend({ total, segments, trends, series, label }: {
  total: number;
  segments: readonly TrendSegment[];
  trends: OverviewSearchTrends | null;
  series: TrendCounts | null;
  label: string;
}) {
  const lines = trends && reconcileOverviewTrend(total, segments, series, trends.times);
  if (!lines || !trends) {
    return <p role="status" className="text-xs text-slate-600">Trend unavailable.</p>;
  }
  const times = trends.times;
  const start = Date.parse(times[0]), end = Date.parse(times[times.length - 1]);
  const xs = times.map(time => (Date.parse(time) - start) / (end - start) * plotWidth);
  const max = Math.max(...lines.map(item => item.value));
  const roughStep = Math.max(1, max / 4);
  const magnitude = 10 ** Math.floor(Math.log10(roughStep));
  const step = ([1, 2, 5, 10].find(value => value * magnitude >= roughStep) ?? 10) * magnitude;
  const divisions = Math.max(1, Math.ceil(max / step));
  const ceiling = divisions * step;
  const ticks = Array.from({ length: divisions + 1 }, (_, index) => index * step);
  const y = (value: number) => plotHeight * (1 - value / ceiling);
  const ends = lines.map(item => y(item.value));
  const labels = labelPositions(ends);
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
  const description = label + ": " + lines.map(item => item.label + " " + numberFormat.format(item.value)).join(", ") + "; total " + numberFormat.format(total);
  const axisIndices = [0];
  for (const fraction of [0.25, 0.5, 0.75]) {
    const nearest = xs.reduce((best, x, i) => Math.abs(x - fraction * plotWidth) < Math.abs(xs[best] - fraction * plotWidth) ? i : best, 0);
    if (xs[nearest] - xs[axisIndices[axisIndices.length - 1]] >= 190 && plotWidth - xs[nearest] >= 190) axisIndices.push(nearest);
  }
  axisIndices.push(times.length - 1);
  const markerIndices = new Set(times.length <= 26 ? times.map((_, i) => i) : axisIndices);
  const plotLines = lines.map((item, i) => {
    const ys = item.values.map(y);
    return { ...item, index: i, ys, path: smoothPath(xs, ys) };
  });
  const paintOrder = [...plotLines].sort((a, b) => b.value - a.value || a.index - b.index);
  return (
    <figure data-testid="overview-cumulative-trend" className="min-w-0">
      <figcaption className="mb-2 text-xs font-medium text-slate-600">{label}</figcaption>
      <div role="img" aria-label={description} className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] gap-x-1 gap-y-1">
        <div aria-hidden="true" className="relative h-20 text-right text-[10px] leading-3 tabular-nums text-slate-500"
          style={{ width: Math.max(...ticks.map(tick => axisLabel(tick).length)) + "ch" }}>
          {ticks.map(tick => <span key={tick} className="absolute right-0 -translate-y-1/2" style={{ top: y(tick) }}>{axisLabel(tick)}</span>)}
        </div>
        <div aria-hidden="true" className="relative h-20 min-w-0">
          <svg viewBox="0 0 1000 80" preserveAspectRatio="none" className="h-full w-full overflow-visible">
            <defs>
              {plotLines.map(item => (
                <linearGradient key={item.category} id={id + "-" + item.index} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor={item.color} stopOpacity="0.16" />
                  <stop offset="100%" stopColor={item.color} stopOpacity="0.015" />
                </linearGradient>
              ))}
            </defs>
            {ticks.map(tick => <line key={tick} x1="0" x2="1000" y1={y(tick)} y2={y(tick)} stroke="#E2E8F0" strokeWidth="1" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />)}
            {paintOrder.filter(item => item.value > 0).map(item => <path key={item.category} d={item.path + " L 1000 80 L 0 80 Z"} fill={"url(#" + id + "-" + item.index + ")"} />)}
            {paintOrder.map(item => (
              <path key={item.category} data-trend-category={item.category} data-trend-final={item.value}
                d={item.path} fill="none" stroke={item.color} strokeWidth={item.value === 0 ? 1.5 : 2}
                strokeDasharray={item.value === 0 || item.index % 2 === 1 ? "5 4" : undefined}
                strokeDashoffset={item.index * 3} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
            ))}
          </svg>
          {plotLines.flatMap(item => item.ys.map((value, i) => markerIndices.has(i) ? (
            <span key={item.category + "-" + i} className="pointer-events-none absolute size-[5px] -translate-x-1/2 -translate-y-1/2 rounded-full border bg-white"
              style={{ left: xs[i] / 10 + "%", top: value, borderColor: item.color }} />
          ) : null))}
          {times.map((time, i) => {
            const left = i === 0 ? 0 : (xs[i - 1] + xs[i]) / 2;
            const right = i === times.length - 1 ? plotWidth : (xs[i] + xs[i + 1]) / 2;
            const tooltip = exactTime.format(new Date(time)) + " · cumulative through this boundary\n"
              + lines.map(item => item.label + ": " + numberFormat.format(item.values[i])).join("\n");
            return <span key={time} title={tooltip} className="absolute inset-y-0" style={{ left: left / 10 + "%", width: (right - left) / 10 + "%" }} />;
          })}
        </div>
        <div aria-hidden="true" className="relative h-20 flex min-w-0 items-start">
          <svg viewBox="0 0 12 80" preserveAspectRatio="none" className="h-20 w-3 shrink-0 overflow-visible">
            {plotLines.map((item, i) => <path key={item.category} d={"M 0 " + ends[i] + " L 9 " + labels[i] + " L 12 " + labels[i]} stroke={item.color} strokeWidth="1" fill="none" vectorEffect="non-scaling-stroke" />)}
          </svg>
          <div className="relative h-20" style={{ width: Math.max(...lines.map(item => item.label.length)) + "ch", fontSize: "10px" }}>
            {lines.map((item, i) => <span key={item.category} data-trend-label={item.category} className="absolute left-0 -translate-y-1/2 font-medium leading-3" style={{ color: item.color, top: labels[i] }}>{item.label}</span>)}
          </div>
        </div>
        <div aria-hidden="true" className="relative col-start-2 h-4 text-[10px] leading-3 text-slate-500">
          {axisIndices.map((index, i) => <span key={times[index]}
            className={"absolute whitespace-nowrap " + (i === 0 ? "" : i === axisIndices.length - 1 ? "-translate-x-full" : "-translate-x-1/2") + (i > 0 && i < axisIndices.length - 1 && i !== Math.floor(axisIndices.length / 2) ? " hidden xl:block" : "")}
            style={{ left: xs[index] / 10 + "%" }}>{formatShort(times[index])}</span>)}
        </div>
      </div>
      <table className="sr-only">
        <caption>{label} — accumulated counts at bucket boundaries</caption>
        <thead><tr><th scope="col">Through (local time)</th>{lines.map(item => <th key={item.category} scope="col">{item.label}</th>)}</tr></thead>
        <tbody>{times.map((time, i) => <tr key={time}><th scope="row">{exactTime.format(new Date(time))}</th>{lines.map(item => <td key={item.category}>{numberFormat.format(item.values[i])}</td>)}</tr>)}</tbody>
      </table>
    </figure>
  );
}
