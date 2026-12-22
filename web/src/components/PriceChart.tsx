import { t } from "../lib/i18n";
import { buildChart } from "../lib/chart";
import { day, money } from "../lib/format";
import type { DailyPrice } from "../lib/types";

export function PriceChart({
  daily,
  budget,
  height = 160,
  compact = false,
}: {
  daily: DailyPrice[];
  budget?: number | null;
  height?: number;
  compact?: boolean;
}) {
  const width = 320;
  const prices = daily.map((d) => Number(d.min_price));
  const g = buildChart(prices, width, height, compact ? 4 : 20, compact ? null : budget ?? null);
  if (daily.length === 0) {
    return compact ? null : <p className="hint py-6 text-center">{t("No prices yet. The first check fills this in.")}</p>;
  }
  const last = g.points[g.points.length - 1];
  return (
    <figure className="w-full">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full overflow-visible"
        role="img"
        aria-label={t("Cheapest price per day, from {low} to {high}", { low: money(Math.min(...prices)), high: money(Math.max(...prices)) })}
      >
        {!compact && (
          <>
            <line x1="0" x2={width} y1={height - 1} y2={height - 1} className="stroke-slate-200 dark:stroke-slate-800" />
          </>
        )}
        {g.budgetY !== null && (
          <>
            <line x1="0" x2={width} y1={g.budgetY} y2={g.budgetY} strokeDasharray="4 4" className="stroke-amber-500" />
            <text x={width - 2} y={g.budgetY - 4} textAnchor="end" className="fill-amber-600 text-[10px]">
              {t("budget {price}", { price: money(budget) })}
            </text>
          </>
        )}
        {!compact && g.points.length > 1 && (
          <path d={`${g.path} L${last.x.toFixed(1)},${height - 1} L${g.points[0].x.toFixed(1)},${height - 1} Z`} className="fill-brand-600/10" />
        )}
        <path d={g.path} fill="none" strokeWidth={compact ? 2 : 2.5} strokeLinejoin="round" className="stroke-brand-600" />
        {!compact &&
          prices.length > 2 &&
          [prices.indexOf(Math.min(...prices)), prices.indexOf(Math.max(...prices))].map((i, k) => {
            const p = g.points[i];
            const edge = p.x < 40 ? "start" : p.x > width - 40 ? "end" : "middle";
            return (
              <g key={k}>
                <circle cx={p.x} cy={p.y} r="3" className="fill-brand-600" />
                <text x={p.x} y={k ? p.y - 7 : Math.min(height - 1, p.y + 14)} textAnchor={edge} className="fill-slate-600 text-[11px] font-semibold dark:fill-slate-300">
                  {money(prices[i])}
                </text>
              </g>
            );
          })}
        <circle cx={last.x} cy={last.y} r={compact ? 3 : 4.5} className="fill-brand-700 stroke-white dark:stroke-slate-900" strokeWidth="2" />
      </svg>
      {!compact && (
        <figcaption className="hint mt-1 flex justify-between">
          <span>{day(daily[0].day_myt, false)}</span>
          <span>{day(daily[daily.length - 1].day_myt, false)}</span>
        </figcaption>
      )}
    </figure>
  );
}
