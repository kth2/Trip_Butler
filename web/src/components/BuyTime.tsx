import type { ReactNode } from "react";
import { buyAdvice, type Advice, type SaleDay } from "../lib/buytime";
import { day, dayWithWeekday, money, weekdayName } from "../lib/format";
import { getLang, t, tk } from "../lib/i18n";
import { countryOf } from "../lib/names";
import type { BestCurrent, PriceInsight } from "../lib/types";
import { Icon, type IconName } from "./icons";
import { Section } from "./ui";

const HEAD: Record<Advice, string> = {
  buy: tk("Good time to buy"),
  low_over_budget: tk("Below the usual price, but over your budget"),
  soon: tk("Buy soon, don't hold out for a sale"),
  wait: tk("Wait: it's dearer than usual"),
  watch: tk("No rush, keep watching"),
};

/** Which day to buy: now or later, which weekday, and sales in the next 30 days. */
export function BuyTime({
  best,
  insights,
  seats,
  budget,
  alertsOn,
}: {
  best: BestCurrent;
  insights: PriceInsight[];
  seats: number;
  budget: number | null;
  alertsOn: boolean;
}) {
  const [from, to] = [countryOf(best.origin), countryOf(best.destination)];
  const a = buyAdvice({ best, insights, seats, budget, home: !!from && from === to, malaysia: !from || from === "MY" });
  const p = a.pattern;
  // Monday first, as calendars in the region mostly show it.
  const order = [1, 2, 3, 4, 5, 6, 0];
  const [min, max] = a.window;
  return (
    <Section title={t("When to buy")}>
      <div>
        <p className={`text-xl font-bold ${a.advice === "buy" ? "text-brand-700 dark:text-brand-500" : ""}`}>{t(HEAD[a.advice])}</p>
        <p className="mt-1 text-sm">
          {a.level
            ? t("{price} now. Google's usual range for these dates is {low} to {high}.", { price: money(best.price), low: money(a.level.low), high: money(a.level.high) })
            : t("{price} now. Google hasn't given a usual range for these dates yet.", { price: money(best.price) })}
        </p>
      </div>

      <Fact icon="calendar" title={a.buyBy ? t("Buy by {day}", { day: day(a.buyBy) }) : t("{n} days until you fly", { n: a.daysLeft })}>
        {t("Google's figures for all routes: fares are usually lowest {min} to {max} days before departure.", { min, max })}
      </Fact>

      <Fact
        icon="clock"
        title={
          !p ? t("Best weekday: not enough history yet")
          : p.best === null ? t("No weekday is clearly cheaper to buy on")
          : t("{weekday} is usually cheapest to buy on", { weekday: weekdayName(p.best) })
        }
      >
        {!p
          ? t("I need at least 4 weeks of daily prices from Google for this route.")
          : t("Each weekday against its week's average, over {n} weeks.", { n: p.weeks })}
        {p && (
          <span className="mt-2 grid grid-cols-7 gap-1 text-center">
            {order.map((d) => (
              <span key={d} className={`rounded-lg py-1.5 ${d === p.best ? "bg-brand-700 text-white" : "bg-slate-50 text-slate-600 dark:bg-slate-950 dark:text-slate-300"}`}>
                <span className="block text-xs">{weekdayName(d, true)}</span>
                <span className="block text-xs font-semibold tabular-nums">{percent(p.diff[d])}</span>
              </span>
            ))}
          </span>
        )}
      </Fact>

      <Fact icon="tag" title={t("Days to look in the next 30 days")}>
        {a.weekdayDates.length > 0 && <span className="block">{a.weekdayDates.map((d) => dayWithWeekday(d)).join(getLang() === "en" ? ", " : "、")}</span>}
        {a.sales.map((s) => <Sale key={s.name + s.from} s={s} />)}
        {a.sales.length === 0 && a.weekdayDates.length === 0 && <span className="block">{t("No known sale in this time.")}</span>}
        {a.later && (
          <span className="mt-2 block">
            {t("Next big one:")} <Sale s={a.later} />
          </span>
        )}
      </Fact>

      <p className="hint">
        {alertsOn
          ? t("Most special offers aren't announced ahead. When a check finds a fare below its usual price and within your budget, I send you an alert.")
          : t("Most special offers aren't announced ahead. Turn on alerts in Settings and I'll tell you when a check finds one.")}
      </p>
    </Section>
  );
}

function percent(v: number): string {
  const n = Math.round(v * 1000) / 10;
  return `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n)}%`;
}

function Fact({ icon, title, children }: { icon: IconName; title: string; children: ReactNode }) {
  return (
    <div className="flex gap-3">
      <Icon name={icon} className="mt-0.5 h-5 w-5 text-brand-700 dark:text-brand-500" />
      <div className="min-w-0 flex-1">
        <div className="text-[15px] font-semibold">{title}</div>
        <div className="hint mt-0.5">{children}</div>
      </div>
    </div>
  );
}

function Sale({ s }: { s: SaleDay }) {
  return (
    <span className="mt-1 block">
      <a className="link" href={s.url} target="_blank" rel="noreferrer">
        {s.from === s.to ? dayWithWeekday(s.from) : `${day(s.from, false)} – ${day(s.to, false)}`} · {t(s.name)}
      </a>
      <span className="block">{t(s.note)}</span>
    </span>
  );
}
