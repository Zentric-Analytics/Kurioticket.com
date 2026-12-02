"use client";

import { useEffect, useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { overviewTrendTooltipPosition, selectOverviewTrendHover, type OverviewTrendHoverLine, type OverviewTrendHoverSelection } from "@/lib/overviewTrendHover";

const numberFormat = new Intl.NumberFormat("en-US");
type Props = {
  xs: readonly number[];
  times: readonly string[];
  timeLabels: readonly string[];
  lines: readonly OverviewTrendHoverLine[];
  ceiling: number;
};
type HoverState = {
  source: readonly OverviewTrendHoverLine[];
  times: readonly string[];
  selection: OverviewTrendHoverSelection;
  x: number;
  y: number;
};

/** Small client-only pointer layer. The server-rendered graph, all counts
 * and its accessible table remain independent of this enhancement. */
export function OverviewTrendHover({ xs, times, timeLabels, lines, ceiling }: Props) {
  const [hover, setHover] = useState<HoverState | null>(null);
  useEffect(() => {
    const clear = () => setHover(null);
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") clear(); };
    window.addEventListener("scroll", clear, true);
    window.addEventListener("resize", clear);
    window.addEventListener("blur", clear);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("scroll", clear, true);
      window.removeEventListener("resize", clear);
      window.removeEventListener("blur", clear);
      window.removeEventListener("keydown", onKey);
    };
  }, []);
  function handlePointerMove(event: PointerEvent<HTMLDivElement>) {
    // Do not swallow taps or clicks on the existing graph details link.
    if (event.pointerType === "touch") {
      setHover(null);
      return;
    }
    const bounds = event.currentTarget.getBoundingClientRect();
    const selection = selectOverviewTrendHover(xs, lines, ceiling,
      { x: event.clientX - bounds.left, y: event.clientY - bounds.top },
      { width: bounds.width, height: bounds.height });
    setHover(selection ? { source: lines, times, selection, x: event.clientX, y: event.clientY } : null);
  }
  const active = hover?.source === lines && hover.times === times ? hover : null;
  return (
    <div data-testid="overview-trend-hover-area" aria-hidden="true" className="absolute inset-0"
      onPointerMove={handlePointerMove}
      onPointerLeave={() => setHover(null)}
      onPointerCancel={() => setHover(null)}
      onPointerDown={() => setHover(null)}>
      {active && createPortal(
        <div data-testid="overview-trend-tooltip" data-trend-tooltip-time={times[active.selection.index]}
          role="tooltip" aria-hidden="true"
          className="pointer-events-none fixed left-0 top-0 z-[100] w-max max-w-[calc(100vw-1rem)] rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-md"
          ref={element => {
            if (!element) return;
            const bounds = element.getBoundingClientRect();
            const position = overviewTrendTooltipPosition({ x: active.x, y: active.y },
              { width: bounds.width, height: bounds.height },
              { width: document.documentElement.clientWidth, height: document.documentElement.clientHeight });
            element.style.left = position.left + "px";
            element.style.top = position.top + "px";
          }}>
          <p className="font-medium text-slate-700">{timeLabels[active.selection.index]}</p>
          <p className="mt-0.5 text-[10px] text-slate-500">Cumulative through this boundary</p>
          <div className="mt-1.5 space-y-1 border-t border-slate-200 pt-1.5">
            {active.selection.rows.map(item => (
              <div key={item.category} data-tooltip-category={item.category} className="flex items-baseline justify-between gap-4">
                <span className="flex min-w-0 items-center gap-1.5 text-slate-700">
                  <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: item.color }} />
                  {item.label}
                </span>
                <strong className="shrink-0 font-semibold tabular-nums text-slate-950">{numberFormat.format(item.value)}</strong>
              </div>
            ))}
          </div>
        </div>, document.body)}
    </div>
  );
}
