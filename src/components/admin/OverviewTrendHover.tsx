"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { overviewTrendTooltipBounds, overviewTrendTooltipPosition, selectOverviewTrendHover, type OverviewTrendHoverLine, type OverviewTrendHoverSelection } from "@/lib/overviewTrendHover";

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
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelHide = useCallback(() => {
    if (hideTimer.current !== null) clearTimeout(hideTimer.current);
    hideTimer.current = null;
  }, []);
  const clear = useCallback(() => {
    cancelHide();
    setHover(null);
  }, [cancelHide]);
  function dismiss() {
    // Only overflowing tooltips are interactive. Allow the pointer to cross
    // the small gap to their scrollable content; normal tooltips hide at once.
    const tooltip = tooltipRef.current;
    if (tooltip && (tooltip.scrollHeight > tooltip.clientHeight || tooltip.scrollWidth > tooltip.clientWidth)) {
      if (hideTimer.current === null) hideTimer.current = setTimeout(clear, 250);
    } else clear();
  }
  useEffect(() => {
    function onScroll(event: Event) {
      if (event.target instanceof Node && tooltipRef.current?.contains(event.target)) return;
      clear();
    }
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") clear(); };
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", clear);
    window.addEventListener("blur", clear);
    window.addEventListener("keydown", onKey);
    return () => {
      cancelHide();
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", clear);
      window.removeEventListener("blur", clear);
      window.removeEventListener("keydown", onKey);
    };
  }, [cancelHide, clear]);
  function handlePointerMove(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType === "touch") {
      clear();
      return;
    }
    const bounds = event.currentTarget.getBoundingClientRect();
    const selection = selectOverviewTrendHover(xs, lines, ceiling,
      { x: event.clientX - bounds.left, y: event.clientY - bounds.top },
      { width: bounds.width, height: bounds.height });
    if (!selection) { dismiss(); return; }
    cancelHide();
    setHover({ source: lines, times, selection, x: event.clientX, y: event.clientY });
  }
  const active = hover?.source === lines && hover.times === times ? hover : null;
  return (
    <>
      <div data-testid="overview-trend-hover-area" aria-hidden="true" className="absolute inset-0"
        onPointerMove={handlePointerMove} onPointerLeave={dismiss} onPointerCancel={clear} onPointerDown={clear} />
      {active && createPortal(
        <div data-testid="overview-trend-tooltip" data-trend-tooltip-time={times[active.selection.index]}
          role="tooltip" aria-hidden="true"
          className="pointer-events-none fixed left-0 top-0 z-[100] box-border w-max max-w-[calc(100vw-1rem)] max-h-[calc(100dvh-1rem)] overflow-auto overscroll-contain rounded-lg border border-[#334155] bg-[#0C1B2B] px-3 py-2 text-xs shadow-md"
          onPointerEnter={cancelHide}
          onPointerLeave={dismiss}
          onPointerCancel={clear}
          onClick={event => { event.preventDefault(); event.stopPropagation(); }}
          ref={element => {
            tooltipRef.current = element;
            if (!element) return;
            const viewport = { width: document.documentElement.clientWidth, height: document.documentElement.clientHeight };
            const available = overviewTrendTooltipBounds(viewport);
            element.style.maxWidth = available.width + "px";
            element.style.maxHeight = available.height + "px";
            // Constrain before measuring; allow scrolling only when needed.
            const bounds = element.getBoundingClientRect();
            element.style.pointerEvents = element.scrollHeight > element.clientHeight || element.scrollWidth > element.clientWidth ? "auto" : "none";
            const position = overviewTrendTooltipPosition({ x: active.x, y: active.y },
              { width: bounds.width, height: bounds.height }, viewport);
            element.style.left = position.left + "px";
            element.style.top = position.top + "px";
          }}>
          <p className="font-medium text-[#FFFFFF]">{timeLabels[active.selection.index]}</p>
          <p className="mt-0.5 text-[10px] text-[#CBD5E1]">Cumulative through this boundary</p>
          <div className="mt-1.5 space-y-1 border-t border-[#334155] pt-1.5">
            {active.selection.rows.map(item => (
              <div key={item.category} data-tooltip-category={item.category} className="flex items-baseline justify-between gap-4">
                <span className="flex min-w-0 items-center gap-1.5 text-[#E2E8F0]">
                  <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: item.color }} />
                  {item.label}
                </span>
                <strong className="shrink-0 font-semibold tabular-nums text-[#E2E8F0]">{numberFormat.format(item.value)}</strong>
              </div>
            ))}
          </div>
        </div>, document.body)}
    </>
  );
}
