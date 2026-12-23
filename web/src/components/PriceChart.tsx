import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { t } from "../lib/i18n";
import { dayChange } from "../lib/buytime";
import { buildChart, nearestPoint } from "../lib/chart";
import { airlinesLabel, day, dayWithWeekday, money, stopsLabel, tripDates } from "../lib/format";
import type { DailyPrice } from "../lib/types";
import { Icon } from "./icons";

/** Price per day. Tap or drag to a day to see its price and how it changed. */
export function PriceChart({ daily, budget, height = 160 }: { daily: DailyPrice[]; budget?: number | null; height?: number }) {
  const width = 320;
  // The day picked, by date, so it survives a refresh; the latest until you pick one.
  const [picked, setPicked] = useState<string | null>(null);
  const prices = daily.map((d) => Number(d.min_price));
  const g = buildChart(prices, width, height, 20, budget ?? null);
  if (daily.length === 0) return <p className="hint py-6 text-center">{t("No prices yet. The first check fills this in.")}</p>;
  const last = daily.length - 1;
  const found = daily.findIndex((d) => d.day_myt === picked);
  const at = found < 0 ? last : found;
  const pick = (i: number) => setPicked(daily[Math.max(0, Math.min(last, i))].day_myt);
  const onPointer = (e: PointerEvent<SVGSVGElement>) => {
    if (e.type === "pointermove" && !e.buttons) return;
    const box = e.currentTarget.getBoundingClientRect();
    pick(nearestPoint(g.points, ((e.clientX - box.left) / box.width) * width));
  };
  const onKey = (e: KeyboardEvent) => {
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: last }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    pick(to);
  };
  const p = g.points[at];
  const marks = prices.length > 2 ? [prices.indexOf(Math.min(...prices)), prices.indexOf(Math.max(...prices))] : [];
  return (
    <figure className="w-full">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full cursor-pointer touch-pan-y select-none overflow-visible"
        role="slider"
        tabIndex={0}
        aria-label={t("Cheapest price per day, from {low} to {high}", { low: money(Math.min(...prices)), high: money(Math.max(...prices)) })}
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuenow={at}
        aria-valuetext={`${dayWithWeekday(daily[at].day_myt)}: ${money(prices[at])}`}
        // A tap picks a day; the focus outline is for keyboards.
        onMouseDown={(e) => e.preventDefault()}
        onPointerDown={onPointer}
        onPointerMove={onPointer}
        onKeyDown={onKey}
      >
        <rect width={width} height={height} fill="transparent" />
        <line x1="0" x2={width} y1={height - 1} y2={height - 1} className="stroke-slate-200 dark:stroke-slate-800" />
        {g.budgetY !== null && (
          <>
            <line x1="0" x2={width} y1={g.budgetY} y2={g.budgetY} strokeDasharray="4 4" className="stroke-amber-500" />
            <text x={width - 2} y={g.budgetY - 4} textAnchor="end" className="fill-amber-600 text-[10px]">
              {t("budget {price}", { price: money(budget) })}
            </text>
          </>
        )}
        {g.points.length > 1 && (
          <path d={`${g.path} L${g.points[last].x.toFixed(1)},${height - 1} L${g.points[0].x.toFixed(1)},${height - 1} Z`} className="fill-brand-600/10" />
        )}
        <line x1={p.x} x2={p.x} y1="0" y2={height - 1} className="stroke-slate-300 dark:stroke-slate-700" />
        <path d={g.path} fill="none" strokeWidth="2.5" strokeLinejoin="round" className="stroke-brand-600" />
        {daily.length <= 31 && g.points.map((q, i) => <circle key={i} cx={q.x} cy={q.y} r="2.5" className="fill-brand-600" />)}
        {marks.map((i, k) => {
          const q = g.points[i];
          const edge = q.x < 40 ? "start" : q.x > width - 40 ? "end" : "middle";
          return (
            <text key={k} x={q.x} y={k ? q.y - 9 : Math.min(height - 3, q.y + 16)} textAnchor={edge} className="fill-slate-600 text-[11px] font-semibold dark:fill-slate-300">
              {money(prices[i])}
            </text>
          );
        })}
        <circle cx={p.x} cy={p.y} r="5.5" className="fill-brand-700 stroke-white dark:stroke-slate-900" strokeWidth="2" />
      </svg>
      <figcaption className="hint mt-1 flex justify-between">
        <span>{day(daily[0].day_myt, false)}</span>
        {last > 0 && <span>{t("Tap a day to see its price")}</span>}
        {last > 0 && <span>{day(daily[last].day_myt, false)}</span>}
      </figcaption>
      <DayDetail daily={daily} at={at} onPick={pick} />
    </figure>
  );
}

function DayDetail({ daily, at, onPick }: { daily: DailyPrice[]; at: number; onPick: (i: number) => void }) {
  const d = daily[at];
  const c = dayChange(daily, at);
  const diff = c.diff === null ? null : Math.round(c.diff);
  const step = "flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-brand-700 active:bg-slate-200 disabled:opacity-25 dark:text-brand-500 dark:active:bg-slate-800";
  const since = c.gap === 1 ? t("than the day before") : t("than {day}", { day: at > 0 ? day(daily[at - 1].day_myt, false) : "" });
  return (
    <div className="mt-3 flex items-center gap-1 rounded-2xl bg-slate-50 px-1 py-3 text-sm dark:bg-slate-950">
      <button type="button" className={step} disabled={at === 0} aria-label={t("Earlier day")} onClick={() => onPick(at - 1)}>
        <Icon name="back" />
      </button>
      <div className="min-w-0 flex-1 text-center" aria-live="polite">
        <div className="hint">{dayWithWeekday(d.day_myt)}</div>
        <div className="text-2xl font-bold tabular-nums">{money(d.min_price, d.currency)}</div>
        {diff === null ? (
          <div className="hint">{t("First day with a price")}</div>
        ) : diff === 0 ? (
          <div className="hint">{c.gap === 1 ? t("Same as the day before") : t("Same as {day}", { day: day(daily[at - 1].day_myt, false) })}</div>
        ) : (
          <div className={`font-semibold ${diff < 0 ? "text-brand-700 dark:text-brand-500" : "text-red-700 dark:text-red-300"}`}>
            {t(diff < 0 ? "↓ {price} ({pct}%) cheaper {since}" : "↑ {price} ({pct}%) dearer {since}", {
              price: money(Math.abs(diff)),
              pct: Math.abs(c.pct ?? 0).toFixed(1).replace(/\.0$/, ""),
              since,
            })}
          </div>
        )}
        {daily.length > 1 && (
          <div className="hint">{c.aboveLowest < 0.5 ? t("The lowest on this chart") : t("{price} above the lowest on this chart", { price: money(c.aboveLowest) })}</div>
        )}
        {d.depart_date && (
          <div className="hint mt-1">
            {t("Flying {dates}", { dates: tripDates(d.depart_date, d.return_date ?? null) })}
            {" · "}
            {[d.origin, airlinesLabel(d), stopsLabel(d.stops)].filter(Boolean).join(" · ")}
          </div>
        )}
        {c.otherTrip && diff !== 0 && <div className="hint mt-1">{t("The day before's cheapest fare was for other travel dates, so part of the change comes from that.")}</div>}
      </div>
      <button type="button" className={step} disabled={at === daily.length - 1} aria-label={t("Later day")} onClick={() => onPick(at + 1)}>
        <Icon name="next" />
      </button>
    </div>
  );
}
