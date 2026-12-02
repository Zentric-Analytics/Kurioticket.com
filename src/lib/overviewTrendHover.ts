export type OverviewTrendHoverLine = {
  category: string;
  label: string;
  color: string;
  values: readonly number[];
};
type Point = { x: number; y: number };
type Size = { width: number; height: number };
export type OverviewTrendHoverSelection = {
  index: number;
  rows: { category: string; label: string; color: string; value: number }[];
};

const hitRadius = 7;

// Invert the exact x-coordinate of OverviewCumulativeTrend's cubic
// (control points at the midpoint). Use the same smoothstep y-coordinate.
// Interpolation is used only for hit testing, never for displayed counts.
function curveAt(xs: readonly number[], x: number) {
  let index = 0;
  while (index < xs.length - 2 && x > xs[index + 1]) index++;
  const fraction = (x - xs[index]) / (xs[index + 1] - xs[index]);
  if (fraction <= 0) return { index, blend: 0 };
  if (fraction >= 1) return { index, blend: 1 };
  let low = 0, high = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (low + high) / 2;
    if (1.5 * mid - 1.5 * mid * mid + mid * mid * mid < fraction) low = mid;
    else high = mid;
  }
  const t = (low + high) / 2;
  return { index, blend: t * t * (3 - 2 * t) };
}

/** Find the closest plotted stroke in screen pixels, not just the closest
 * time column. Include truly coincident series, not merely nearby colors.
 * Return the exact nearest recorded boundary and its integer counts. */
export function selectOverviewTrendHover(
  xs: readonly number[], lines: readonly OverviewTrendHoverLine[],
  ceiling: number, point: Point, size: Size,
): OverviewTrendHoverSelection | null {
  if (xs.length < 2 || size.width <= 0 || size.height <= 0 || ceiling <= 0
    || !Number.isFinite(point.x) || !Number.isFinite(point.y)
    || point.x < 0 || point.x > size.width || point.y < 0 || point.y > size.height) return null;
  const active = lines.filter(line => (line.values.at(-1) ?? 0) > 0);
  const width = xs[xs.length - 1] - xs[0];
  if (!active.length || width <= 0) return null;
  const toScreen = (x: number) => (x - xs[0]) / width * size.width;
  const toPlot = (x: number) => xs[0] + x / size.width * width;
  // Nearby horizontal samples also pick up steep strokes. Actual bucket
  // boundaries are candidates, including a short final partial bucket.
  const samples = [point.x, ...[-2, 2, -4, 4, -6, 6].map(dx => point.x + dx),
    ...xs.map(toScreen).filter(x => Math.abs(x - point.x) <= hitRadius)];
  let best: { x: number; distance: number; rows: OverviewTrendHoverLine[] } | null = null;
  for (const x of samples) {
    if (x < 0 || x > size.width) continue;
    const { index, blend } = curveAt(xs, toPlot(x));
    const at = active.map(line => {
      const before = line.values[index];
      const value = before + (line.values[index + 1] - before) * blend;
      return { line, y: size.height * (1 - value / ceiling) };
    });
    for (const item of at) {
      const distance = Math.hypot(x - point.x, item.y - point.y);
      if (distance > hitRadius || (best && distance >= best.distance)) continue;
      best = { x, distance, rows: at.filter(other => Math.abs(other.y - item.y) < 0.000001).map(other => other.line) };
    }
  }
  if (!best) return null;
  const hitX = best.x;
  let index = 0;
  for (let i = 1; i < xs.length; i++) {
    if (Math.abs(toScreen(xs[i]) - hitX) < Math.abs(toScreen(xs[index]) - hitX)) index = i;
  }
  return { index, rows: best.rows.map(line => ({ category: line.category, label: line.label, color: line.color, value: line.values[index] })) };
}

/** Prefer the space beside the hovered line; flip and clamp at viewport edges. */
export function overviewTrendTooltipPosition(point: Point, box: Size, viewport: Size): { left: number; top: number } {
  const margin = 8, gap = 12;
  const left = point.x + gap + box.width <= viewport.width - margin ? point.x + gap : point.x - gap - box.width;
  const top = point.y + gap + box.height <= viewport.height - margin ? point.y + gap : point.y - gap - box.height;
  return {
    left: Math.max(margin, Math.min(left, viewport.width - box.width - margin)),
    top: Math.max(margin, Math.min(top, viewport.height - box.height - margin)),
  };
}
