export type OverviewTrendHoverLine = {
  category: string;
  label: string;
  color: string;
  values: readonly number[];
};
type Point = { x: number; y: number };
type Size = { width: number; height: number };
type Cubic = readonly [Point, Point, Point, Point];
export type OverviewTrendHoverSelection = {
  index: number;
  rows: { category: string; label: string; color: string; value: number }[];
};

const hitRadius = 7;
const flatness = 0.01;
const lerp = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

function curvePoint([a, b, c, d]: Cubic, t: number): Point {
  const ab = lerp(a, b, t), bc = lerp(b, c, t), cd = lerp(c, d, t);
  return lerp(lerp(ab, bc, t), lerp(bc, cd, t), t);
}

function splitCurve([a, b, c, d]: Cubic): [Cubic, Cubic] {
  const ab = lerp(a, b, 0.5), bc = lerp(b, c, 0.5), cd = lerp(c, d, 0.5);
  const left = lerp(ab, bc, 0.5), right = lerp(bc, cd, 0.5);
  const middle = lerp(left, right, 0.5);
  return [[a, ab, left, middle], [middle, right, cd, d]];
}

/** Screen-space closest point on a cubic. The control hull gives a lower
 * distance bound; adaptively subdivide until the chord differs from the
 * curve by at most 0.01 CSS pixels in linear parameterization. This works
 * for short, nearly vertical segments as well as broad horizontal ones.
 * Report actual points on the cubic, not points on an approximating chord.
 */
function closestCurvePoint(curve: Cubic, target: Point, limit: number) {
  let best: { t: number; point: Point; distance: number } | null = null;
  function consider(t: number) {
    const point = curvePoint(curve, t);
    const d = distance(point, target);
    if (d <= limit && (!best || d < best.distance)) best = { t, point, distance: d };
  }
  // An exact x-aligned candidate also preserves equality at crossings.
  const [a, , , d] = curve;
  if (target.x >= a.x && target.x <= d.x && d.x > a.x) {
    if (target.x === a.x) consider(0);
    else if (target.x === d.x) consider(1);
    else {
      let low = 0, high = 1;
      for (let i = 0; i < 48; i++) {
        const mid = (low + high) / 2;
        const x = curvePoint(curve, mid).x;
        if (x === target.x) { low = high = mid; break; }
        if (x < target.x) low = mid;
        else high = mid;
      }
      consider((low + high) / 2);
    }
  }
  function visit(segment: Cubic, from: number, to: number, depth: number) {
    const [a, b, c, d] = segment;
    // Monotone controls stay inside the rectangle of their endpoints.
    const dx = Math.max(a.x - target.x, target.x - d.x, 0);
    const dy = Math.max(Math.min(a.y, d.y) - target.y, target.y - Math.max(a.y, d.y), 0);
    if (Math.hypot(dx, dy) > Math.min(limit, best?.distance ?? limit)) return;
    if (depth >= 24 || Math.max(distance(b, lerp(a, d, 1 / 3)), distance(c, lerp(a, d, 2 / 3))) <= flatness) {
      const vx = d.x - a.x, vy = d.y - a.y;
      const squaredLength = vx * vx + vy * vy;
      const u = squaredLength === 0 ? 0 : Math.max(0, Math.min(1, ((target.x - a.x) * vx + (target.y - a.y) * vy) / squaredLength));
      consider(from + (to - from) * u);
      consider(from);
      consider(to);
      return;
    }
    const [left, right] = splitCurve(segment);
    const mid = (from + to) / 2;
    visit(left, from, mid, depth + 1);
    visit(right, mid, to, depth + 1);
  }
  visit(curve, 0, 1, 0);
  return best as { t: number; point: Point; distance: number } | null;
}

/** Find the nearest visible cubic stroke in screen coordinates. Only
 * matching strokes at the same curve position share a tooltip. Snap the
 * displayed counts to a real observation, never an interpolated count. */
export function selectOverviewTrendHover(
  xs: readonly number[], lines: readonly OverviewTrendHoverLine[],
  ceiling: number, point: Point, size: Size,
): OverviewTrendHoverSelection | null {
  if (xs.length < 2 || size.width <= 0 || size.height <= 0 || ceiling <= 0
    || ![size.width, size.height, ceiling, point.x, point.y].every(Number.isFinite)
    || point.x < 0 || point.x > size.width || point.y < 0 || point.y > size.height
    || !xs.every((x, i) => Number.isFinite(x) && (i === 0 || x > xs[i - 1]))) return null;
  const active = lines.filter(line => (line.values.at(-1) ?? 0) > 0 && line.values.length === xs.length);
  if (!active.length) return null;
  const width = xs[xs.length - 1] - xs[0];
  const screenXs = xs.map(x => (x - xs[0]) / width * size.width);
  const toY = (value: number) => size.height * (1 - value / ceiling);
  const cubic = (line: OverviewTrendHoverLine, index: number): Cubic => {
    const a = { x: screenXs[index], y: toY(line.values[index]) };
    const d = { x: screenXs[index + 1], y: toY(line.values[index + 1]) };
    const middle = (a.x + d.x) / 2;
    return [a, { x: middle, y: a.y }, { x: middle, y: d.y }, d];
  };
  let best: { line: OverviewTrendHoverLine; segment: number; t: number; point: Point; distance: number } | null = null;
  for (let segment = 0; segment < screenXs.length - 1; segment++) {
    if (screenXs[segment] > point.x + hitRadius || screenXs[segment + 1] < point.x - hitRadius) continue;
    for (const line of active) {
      const hit = closestCurvePoint(cubic(line, segment), point, best?.distance ?? hitRadius);
      if (hit && (!best || hit.distance < best.distance)) best = { ...hit, line, segment };
    }
  }
  if (!best) return null;
  const { segment, t, point: hit } = best;
  const index = hit.x <= (screenXs[segment] + screenXs[segment + 1]) / 2 + 1e-9 ? segment : segment + 1;
  // Use the same cubic parameter for every category. A tiny numeric
  // tolerance handles arithmetic at an exact crossing, not nearby lines.
  const rows = active.filter(line => distance(curvePoint(cubic(line, segment), t), hit) <= 1e-6)
    .map(line => ({ category: line.category, label: line.label, color: line.color, value: line.values[index] }));
  return { index, rows };
}

export function overviewTrendTooltipBounds(viewport: Size): Size {
  return { width: Math.max(0, viewport.width - 16), height: Math.max(0, viewport.height - 16) };
}

/** Flip and clamp the already constrained box within the viewport. */
export function overviewTrendTooltipPosition(point: Point, box: Size, viewport: Size): { left: number; top: number } {
  const margin = 8, gap = 12;
  const available = overviewTrendTooltipBounds(viewport);
  const width = Math.min(box.width, available.width), height = Math.min(box.height, available.height);
  const left = point.x + gap + width <= viewport.width - margin ? point.x + gap : point.x - gap - width;
  const top = point.y + gap + height <= viewport.height - margin ? point.y + gap : point.y - gap - height;
  return {
    left: Math.max(margin, Math.min(left, viewport.width - width - margin)),
    top: Math.max(margin, Math.min(top, viewport.height - height - margin)),
  };
}
