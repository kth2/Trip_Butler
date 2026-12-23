/** When to buy: advice from Google's price history, how far off the trip is,
 * and sales that are known in advance. Plain arithmetic, so every line can say
 * what it rests on. It never claims to know a sale that nobody has announced.
 */
import { tk } from "./i18n";
import { daysUntil } from "./trip";
import type { BestCurrent, DailyPrice, PriceInsight } from "./types";

const DAY = 86400000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const ms = (day: string) => Date.parse(`${day.slice(0, 10)}T00:00:00Z`);

export const addDays = (day: string, n: number) => iso(ms(day) + n * DAY);
/** 0 Sunday to 6 Saturday, of a calendar date. */
export const weekdayOf = (day: string) => new Date(ms(day)).getUTCDay();
/** Today's date on this phone. */
export const todayIso = (now: Date = new Date()) => iso(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));

// -- Google's figures ----------------------------------------------------

/** 1, or the number of seats when Google's figures are per person: whichever
 * brings its lowest price nearer to the group total we stored. */
function groupScale(i: PriceInsight, seats: number): number {
  const ratio = Number(i.price) / Number(i.lowest_price);
  if (!(ratio > 0) || seats <= 1 || !Number.isFinite(ratio)) return 1;
  return Math.abs(Math.log(ratio)) <= Math.abs(Math.log(ratio / seats)) ? 1 : seats;
}

/** Google's daily prices as chart days (Malaysia dates), for the whole group. */
export function historyDays(i: PriceInsight, seats = 1): DailyPrice[] {
  const k = groupScale(i, seats);
  const byDay = new Map<string, number>();
  for (const p of i.price_history ?? []) {
    const [at, price] = [Number(p?.[0]), Number(p?.[1])];
    if (at > 0 && price > 0) byDay.set(iso(at * 1000 + 8 * 3600000), price * k);
  }
  return [...byDay].sort().map(([day_myt, min_price]) => ({ watch_id: i.watch_id, day_myt, min_price, currency: i.currency, fares: 1 }));
}

/** The insight for the fare on offer: same departure airport and dates, and recent. */
export function insightFor(best: BestCurrent | undefined, insights: PriceInsight[], now: Date = new Date()): PriceInsight | null {
  if (!best) return null;
  const hit = insights.find((i) => i.origin === best.origin && i.depart_date === best.depart_date && i.return_date === best.return_date);
  return hit && now.getTime() - Date.parse(hit.observed_at) < 7 * DAY ? hit : null;
}

export type Level = "low" | "usual" | "high";

/** Where a price sits against Google's usual range for the same dates. */
export function priceLevel(price: number, i: PriceInsight | null, seats = 1): { level: Level; low: number; high: number } | null {
  if (!i || !(Number(i.typical_low) > 0) || !(Number(i.typical_high) > 0)) return null;
  const k = groupScale(i, seats);
  const low = Number(i.typical_low) * k;
  const high = Number(i.typical_high) * k;
  return { level: price < low ? "low" : price > high ? "high" : "usual", low, high };
}

// -- weekdays --------------------------------------------------------------

export interface WeekdayPattern {
  /** Average difference from the same week's average, by weekday (0 Sunday). */
  diff: number[];
  weeks: number;
  /** The weekday that is clearly cheaper, or null when none stands out. */
  best: number | null;
}

const MIN_WEEKS = 4;
const MIN_SAVING = 0.02;

/** Is one weekday cheaper to buy on? Each day is compared with the average of
 * the 7 days around it, so a fare that climbs for weeks doesn't make a weekday
 * look good. Needs 4 weeks; a weekday counts only when it is at least 2%
 * cheaper on average and cheaper in two weeks out of three. */
export function weekdayPattern(series: DailyPrice[][]): WeekdayPattern | null {
  const byDate = new Map<string, number[]>();
  for (const s of series) {
    const price = new Map(s.map((d) => [d.day_myt, Number(d.min_price)]));
    for (const [day, p] of price) {
      const week = [-3, -2, -1, 0, 1, 2, 3].map((n) => price.get(addDays(day, n)));
      if (week.some((v) => v === undefined)) continue;
      const avg = (week as number[]).reduce((a, b) => a + b, 0) / 7;
      byDate.set(day, [...(byDate.get(day) ?? []), p / avg - 1]);
    }
  }
  const days: number[][] = [[], [], [], [], [], [], []];
  // Trips on different dates move together, so a date counts once however many trips saw it.
  for (const [day, v] of byDate) days[weekdayOf(day)].push(v.reduce((a, b) => a + b, 0) / v.length);
  const weeks = Math.min(...days.map((d) => d.length));
  if (weeks < MIN_WEEKS) return null;
  const diff = days.map((d) => d.reduce((a, b) => a + b, 0) / d.length);
  const i = diff.indexOf(Math.min(...diff));
  const steady = days[i].filter((v) => v < 0).length / days[i].length >= 2 / 3;
  return { diff, weeks, best: diff[i] <= -MIN_SAVING && steady ? i : null };
}

// -- sales known in advance --------------------------------------------------

export interface SaleDay {
  from: string;
  to: string;
  name: string;
  /** English text, to pass through t(). */
  note: string;
  big: boolean;
  url: string;
}

const MONTHLY = "https://www.traveloka.com/en-my/promotion/mega-sale";
const FAIRS = "https://matta.org.my/downloads/25737-matta-fair-dates-for-2027";
const MATTA_KL = ["2027-04-02", "2027-09-03"];

/** Sales in Malaysia between two dates, soonest first. Double dates and Black
 * Friday come back every year; fair dates are the published ones. */
export function saleDays(from: string, to: string): SaleDay[] {
  const out: SaleDay[] = [];
  for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) {
    for (let m = 1; m <= 12; m++) {
      const day = iso(Date.UTC(y, m - 1, m));
      const big = m >= 11;
      out.push({
        from: day,
        to: day,
        name: `${m}.${m}`,
        note: big ? tk("Airlines have run fare sales on this date, often for a few days.") : tk("Booking sites run monthly sales on this date, mostly vouchers."),
        big,
        url: big ? "https://www.batikair.com.my/my/promo" : MONTHLY,
      });
    }
    // The day after the fourth Thursday of November.
    const first = new Date(Date.UTC(y, 10, 1)).getUTCDay();
    const friday = iso(Date.UTC(y, 10, 1 + ((4 - first + 7) % 7) + 22));
    out.push({
      from: friday,
      to: addDays(friday, 3),
      name: tk("Black Friday"),
      note: tk("Airlines have run fare sales on this date, often for a few days."),
      big: true,
      url: "https://www.batikair.com.my/my/promo",
    });
  }
  for (const f of MATTA_KL) {
    out.push({ from: f, to: addDays(f, 2), name: tk("MATTA Fair Kuala Lumpur"), note: tk("Airlines cut fares around the fair, online too."), big: true, url: FAIRS });
  }
  return out.filter((s) => s.to >= from && s.from <= to).sort((a, b) => a.from.localeCompare(b.from));
}

// -- the advice ----------------------------------------------------------------

/** Google's 2026 averages: fares are usually lowest this many days before
 * departure. https://blog.google/products-and-platforms/products/search/holiday-travel-trends-2026/ */
export const BOOK_WINDOW = { abroad: [50, 133], home: [22, 57] } as const;

export type Advice = "buy" | "low_over_budget" | "soon" | "wait" | "watch";

export interface BuyAdvice {
  advice: Advice;
  level: ReturnType<typeof priceLevel>;
  daysLeft: number;
  window: readonly [number, number];
  /** Last day to keep waiting for a better price; null once it has passed. */
  buyBy: string | null;
  pattern: WeekdayPattern | null;
  /** Dates of the cheaper weekday in the next 30 days, within the time left to wait. */
  weekdayDates: string[];
  /** Known sales in the next 30 days. */
  sales: SaleDay[];
  /** The next big sale after those, if you can still wait for it. */
  later: SaleDay | null;
}

export function buyAdvice(o: {
  best: BestCurrent;
  insights: PriceInsight[];
  seats: number;
  budget: number | null;
  /** The flight stays in one country. */
  home?: boolean;
  /** Leaves from Malaysia, where the known sales are. */
  malaysia?: boolean;
  now?: Date;
}): BuyAdvice {
  const now = o.now ?? new Date();
  const today = todayIso(now);
  const daysLeft = daysUntil(o.best.depart_date, now);
  const window = o.home ? BOOK_WINDOW.home : BOOK_WINDOW.abroad;
  const level = priceLevel(Number(o.best.price), insightFor(o.best, o.insights, now), o.seats);
  // Compared as the collector does: with bags and stops counted in.
  const over = !!o.budget && Number(o.best.adjusted_price_myr ?? o.best.price) > Number(o.budget);
  const buyBy = daysLeft > window[0] ? addDays(o.best.depart_date, -window[0]) : null;
  const advice: Advice =
    o.best.verdict === "buy" ? "buy"
    : level?.level === "low" ? (over ? "low_over_budget" : "buy")
    : !buyBy ? "soon"
    : level?.level === "high" ? "wait"
    : "watch";

  const fresh = o.insights.filter((i) => now.getTime() - Date.parse(i.observed_at) < 30 * DAY);
  const pattern = weekdayPattern(fresh.map((i) => historyDays(i)));
  const month = addDays(today, 30);
  const lastDay = addDays(o.best.depart_date, -1);
  const until = lastDay < month ? lastDay : month;
  const weekdayDates: string[] = [];
  if (pattern?.best !== null && pattern) {
    const stop = buyBy && buyBy < until ? buyBy : until;
    for (let d = today; d <= stop; d = addDays(d, 1)) if (weekdayOf(d) === pattern.best) weekdayDates.push(d);
  }
  const known = o.malaysia === false ? [] : saleDays(today, addDays(today, 365));
  return {
    advice,
    level,
    daysLeft,
    window,
    buyBy,
    pattern,
    weekdayDates,
    sales: known.filter((s) => s.from <= until),
    later: known.find((s) => s.big && s.from > month && !!buyBy && s.from <= buyBy) ?? null,
  };
}

// -- one day on the chart ----------------------------------------------------

export interface DayChange {
  /** Difference from the checked day before; null on the first day. */
  diff: number | null;
  pct: number | null;
  /** Days since that check (1 = the day before). */
  gap: number;
  aboveLowest: number;
  /** The two days' cheapest fares are for different travel dates or airports. */
  otherTrip: boolean;
}

export function dayChange(daily: DailyPrice[], i: number): DayChange {
  const price = Number(daily[i].min_price);
  const aboveLowest = price - Math.min(...daily.map((d) => Number(d.min_price)));
  if (i === 0) return { diff: null, pct: null, gap: 0, aboveLowest, otherTrip: false };
  const [a, b] = [daily[i - 1], daily[i]];
  const diff = price - Number(a.min_price);
  return {
    diff,
    pct: Number(a.min_price) > 0 ? (diff / Number(a.min_price)) * 100 : null,
    gap: Math.round((ms(b.day_myt) - ms(a.day_myt)) / DAY),
    aboveLowest,
    otherTrip: !!a.depart_date && !!b.depart_date && (a.depart_date !== b.depart_date || a.return_date !== b.return_date || a.origin !== b.origin),
  };
}
