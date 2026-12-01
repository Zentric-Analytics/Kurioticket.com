import Link from "next/link";
import type { ReactNode } from "react";

type DonutSegment = {
  label: string;
  value: number;
  color: string;
  labelContent?: ReactNode;
};
type SupplementaryMetric = { label: string; value: number };
const numberFormat = new Intl.NumberFormat("en-US");

function MetricRow({ label, value, color, labelContent, inline = false }: SupplementaryMetric & { color?: string; labelContent?: ReactNode; inline?: boolean }) {
  return (
    <div className={inline ? "flex min-w-0 max-w-full items-baseline gap-1" : "flex min-w-0 items-baseline justify-between gap-2"}>
      <dt className="flex min-w-0 items-baseline gap-1.5 break-words text-xs leading-4 text-slate-600">
        {color && <span aria-hidden="true" className="inline-block size-2 shrink-0 self-center rounded-full" style={{ backgroundColor: color }} />}
        <span className="min-w-0 break-words">{labelContent ?? label}</span>
      </dt>
      <dd className="shrink-0 text-xs font-semibold leading-4 tabular-nums text-slate-950">{inline && <span aria-hidden="true" className="mr-1">=</span>}{numberFormat.format(value)}</dd>
    </div>
  );
}

/** A display-only chart over the existing canonical totals. Keep the chart at
 * 88px, let the legend wrap on narrow cards, and never scale a partial or
 * inconsistent breakdown into a misleading full ring. */
export function OverviewDonut({ total, totalLabel, chartLink, segments, supplementary = [], legendPosition = "side", sideLegendWidth = "full" }: {
  total: number;
  totalLabel: string;
  chartLink?: { href: string; label: string };
  segments: readonly DonutSegment[];
  supplementary?: readonly SupplementaryMetric[];
  legendPosition?: "side" | "below";
  sideLegendWidth?: "full" | "medium";
}) {
  const below = legendPosition === "below";
  const valid = Number.isSafeInteger(total) && total >= 0
    && segments.every(item => Number.isSafeInteger(item.value) && item.value >= 0)
    && segments.reduce((sum, item) => sum + item.value, 0) === total;
  const formattedTotal = numberFormat.format(total);
  const arcs = valid && total > 0 ? segments.map((segment, index) => ({
    ...segment,
    length: 100 * segment.value / total,
    offset: 100 * segments.slice(0, index).reduce((sum, item) => sum + item.value, 0) / total,
  })).filter(segment => segment.value > 0) : [];
  const ring = (
    <div className="relative size-[88px] shrink-0">
      <svg width="88" height="88" viewBox="0 0 88 88" aria-hidden="true" data-testid="overview-donut-ring">
        <circle cx="44" cy="44" r="35" fill="none" stroke="#E2E8F0" strokeWidth="12" />
        {arcs.map(segment => (
          <circle key={segment.label} data-donut-segment={segment.label}
            cx="44" cy="44" r="35" fill="none" stroke={segment.color} strokeWidth="12" pathLength="100"
            strokeDasharray={segment.length + " " + (100 - segment.length)}
            strokeDashoffset={-segment.offset} transform="rotate(-90 44 44)" />
        ))}
      </svg>
      <dl className="absolute inset-0 flex flex-col items-center justify-center text-center">
        <dt className="order-2 max-w-[56px] text-[10px] font-medium leading-3 text-slate-600">{totalLabel}</dt>
        <dd className="order-1 font-semibold leading-none tabular-nums text-slate-950"
          style={{ fontSize: Math.min(20, 88 / Math.max(1, formattedTotal.length)) + "px" }}>{formattedTotal}</dd>
      </dl>
    </div>
  );
  return (
    <div data-testid="overview-donut" className={below ? "flex min-w-0 flex-col items-start gap-1" : "flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1"}>
      {chartLink ? (
        <Link href={chartLink.href} prefetch={false}
          aria-label={chartLink.label + ": " + formattedTotal + " " + totalLabel.toLowerCase()}
          className="block shrink-0 cursor-pointer rounded-full outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#004BB8]">
          {ring}
        </Link>
      ) : ring}
      <div className={below ? "min-w-0 max-w-full" : sideLegendWidth === "medium" ? "min-w-0 flex-[1_1_8rem] max-w-[180px]" : "min-w-0 flex-[1_1_8rem]"}>
        <dl className={below ? "flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5" : "space-y-0.5"}>
          {segments.map(segment => <MetricRow key={segment.label} {...segment} inline={below} />)}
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
