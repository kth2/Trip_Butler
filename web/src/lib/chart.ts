export interface Point {
  x: number;
  y: number;
}

export interface ChartGeometry {
  path: string;
  points: Point[];
  yMin: number;
  yMax: number;
  budgetY: number | null;
}

/** The point closest to an x position (where a finger landed). */
export function nearestPoint(points: Point[], x: number): number {
  return points.reduce((best, p, i) => (Math.abs(p.x - x) < Math.abs(points[best].x - x) ? i : best), 0);
}

/** Map daily prices to SVG coordinates. Pure, so it can be tested. */
export function buildChart(
  prices: number[],
  width: number,
  height: number,
  pad = 8,
  budget: number | null = null,
): ChartGeometry {
  if (prices.length === 0) return { path: "", points: [], yMin: 0, yMax: 0, budgetY: null };
  let lo = Math.min(...prices);
  let hi = Math.max(...prices);
  if (budget !== null && budget > 0) {
    lo = Math.min(lo, budget);
    hi = Math.max(hi, budget);
  }
  if (hi === lo) {
    hi += 1;
    lo -= 1;
  }
  const span = hi - lo;
  const innerW = width - pad * 2;
  const innerH = height - pad * 2;
  const y = (v: number) => pad + innerH - ((v - lo) / span) * innerH;
  const points = prices.map((p, i) => ({
    x: prices.length === 1 ? width / 2 : pad + (i / (prices.length - 1)) * innerW,
    y: y(p),
  }));
  const path = points.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  return { path, points, yMin: lo, yMax: hi, budgetY: budget !== null && budget > 0 ? y(budget) : null };
}
