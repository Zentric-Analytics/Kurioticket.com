import type { ReactNode } from "react";

type DonutSegment = {
  label: string;
  value: number;
  color: string;
  labelContent?: ReactNode;
};
type SupplementaryMetric = { label: string; value: number };
const numberFormat = new Intl.NumberFormat("en-US");

function MetricRow({ label, value, color, labelContent }: DonutSegment | SupplementaryMetric & { color?: string; labelContent?: ReactNode }) {
  return (
    <div className="flex min-w-0 items-baseline justify-between gap-2">
      <dt className="flex min-w-0 items-baseline gap-1.5 break-words text-xs leading-4 text-slate-600">
        {color && <span aria-hidden="true" className="inline-block size-2 shrink-0 self-center rounded-full" style={{ backgroundColor: color }} />}
        <span className="min-w-0 break-words">{labelContent ?? label}</span>
      </dt>
      <dd className="shrink-0 text-xs font-semibold leading-4 tabular-nums text-slate-950">{numberFormat.format(value)}</dd>
    </div>
  );
}

/** A display-only chart over the existing canonical totals. Keep the chart at
 * 116px, let the legend wrap on narrow cards, and never scale a partial or
 * inconsistent breakdown into a misleading full ring. */
export function OverviewDonut({ total, totalLabel, totalLabelContent, segments, supplementary = [] }: {
  total: number;
  totalLabel: string;
  totalLabelContent?: ReactNode;
  segments: readonly DonutSegment[];
  supplementary?: readonly SupplementaryMetric[];
}) {
  const valid = Number.isSafeInteger(total) && total >= 0
    && segments.every(item => Number.isSafeInteger(item.value) && item.value >= 0)
    && segments.reduce((sum, item) => sum + item.value, 0) === total;
  const formattedTotal = numberFormat.format(total);
  const arcs = valid && total > 0 ? segments.map((segment, index) => ({
    ...segment,
    length: 100 * segment.value / total,
    offset: 100 * segments.slice(0, index).reduce((sum, item) => sum + item.value, 0) / total,
  })).filter(segment => segment.value > 0) : [];
  return (
    <div data-testid="overview-donut" className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
      <div className="relative size-[116px] shrink-0">
        <svg width="116" height="116" viewBox="0 0 116 116" aria-hidden="true" data-testid="overview-donut-ring">
          <circle cx="58" cy="58" r="45" fill="none" stroke="#E2E8F0" strokeWidth="15" />
          {arcs.map(segment => (
            <circle key={segment.label} data-donut-segment={segment.label}
              cx="58" cy="58" r="45" fill="none" stroke={segment.color} strokeWidth="15" pathLength="100"
              strokeDasharray={segment.length + " " + (100 - segment.length)}
              strokeDashoffset={-segment.offset} transform="rotate(-90 58 58)" />
          ))}
        </svg>
        <dl className="absolute inset-0 flex flex-col items-center justify-center text-center">
          <dt className="order-2 max-w-[72px] text-[10px] font-medium leading-3 text-slate-600">{totalLabelContent ?? totalLabel}</dt>
          <dd className="order-1 font-semibold leading-none tabular-nums text-slate-950"
            style={{ fontSize: Math.min(24, 124 / Math.max(1, formattedTotal.length)) + "px" }}>{formattedTotal}</dd>
        </dl>
      </div>
      <div className="min-w-0 flex-[1_1_8rem]">
        <dl className="space-y-1">
          {segments.map(segment => <MetricRow key={segment.label} {...segment} />)}
        </dl>
        {supplementary.length > 0 && (
          <dl className="mt-1 space-y-0.5 border-t border-slate-200 pt-1">
            {supplementary.map(metric => <MetricRow key={metric.label} {...metric} />)}
          </dl>
        )}
        {!valid && <p role="status" className="mt-1 text-xs leading-4 text-slate-600">Breakdown unavailable</p>}
      </div>
    </div>
  );
}
