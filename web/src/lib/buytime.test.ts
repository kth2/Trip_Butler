import { describe, expect, it } from "vitest";
import { addDays, buyAdvice, dayChange, historyDays, priceLevel, saleDays, weekdayOf, weekdayPattern } from "./buytime";
import { nearestPoint } from "./chart";
import type { BestCurrent, DailyPrice, PriceInsight } from "./types";

const now = new Date(2026, 11, 23, 12);
/** 60 days up to 22 Dec 2026; price from a function of the date and its index. */
const days = (f: (weekday: number, i: number) => number) =>
  Array.from({ length: 60 }, (_, i) => {
    const d = addDays("2026-10-24", i);
    return [Date.parse(`${d}T00:00:00+08:00`) / 1000, f(weekdayOf(d), i)] as [number, number];
  });
const insight = (o: Partial<PriceInsight> = {}): PriceInsight => ({
  watch_id: "w", origin: "KUL", depart_date: "2027-04-10", return_date: "2027-04-16", observed_at: "2026-12-22T04:00:00Z",
  price: 2000, currency: "MYR", lowest_price: 2000, typical_low: 1900, typical_high: 2600, price_history: days(() => 2000), ...o,
});
const best = (o: Partial<BestCurrent> = {}) =>
  ({ origin: "KUL", destination: "TPE", depart_date: "2027-04-10", return_date: "2027-04-16", price: 2000, adjusted_price_myr: 2000, verdict: "not_enough_data", ...o }) as BestCurrent;
const advise = (b: Partial<BestCurrent> = {}, i: Partial<PriceInsight> = {}, o: Partial<Parameters<typeof buyAdvice>[0]> = {}) =>
  buyAdvice({ best: best(b), insights: [insight(i)], seats: 2, budget: null, now, ...o });

describe("Google's figures", () => {
  it("become Malaysia dates, one price a day", () => {
    const h = historyDays(insight());
    expect(h).toHaveLength(60);
    expect(h[0].day_myt).toBe("2026-10-24");
    expect(h[59].day_myt).toBe("2026-12-22");
    expect(historyDays(insight({ price_history: null }))).toEqual([]);
  });
  it("are turned into group totals when they are per person", () => {
    expect(historyDays(insight({ lowest_price: 1000 }), 2)[0].min_price).toBe(4000);
    // A ruled-out cheaper airline makes our price a bit higher; that isn't "per person".
    expect(historyDays(insight({ lowest_price: 1700 }), 2)[0].min_price).toBe(2000);
    expect(priceLevel(1800, insight(), 2)?.level).toBe("low");
    expect(priceLevel(1900, insight(), 2)?.level).toBe("usual");
    expect(priceLevel(2700, insight(), 2)?.level).toBe("high");
    expect(priceLevel(2000, insight({ typical_low: null }), 2)).toBeNull();
  });
});

describe("weekday pattern", () => {
  const of = (f: (w: number, i: number) => number) => weekdayPattern([historyDays(insight({ price_history: days(f) }))]);
  it("finds a weekday that is really cheaper", () => {
    const p = of((w) => (w === 3 ? 1800 : 2000));
    expect(p?.best).toBe(3);
    expect(p!.diff[3]).toBeLessThan(-0.05);
    expect(p!.weeks).toBeGreaterThanOrEqual(7);
  });
  it("isn't fooled by a rising price, one big drop, or tiny differences", () => {
    expect(of((_, i) => 1000 + i * 20)?.best).toBeNull();
    expect(of((_, i) => (i === 25 ? 1000 : 2000))?.best).toBeNull();
    expect(of((w) => (w === 3 ? 1980 : 2000))?.best).toBeNull();
  });
  it("needs four weeks", () => {
    expect(weekdayPattern([historyDays(insight()).slice(0, 25)])).toBeNull();
    expect(weekdayPattern([])).toBeNull();
  });
});

describe("sale days", () => {
  it("lists double dates, Black Friday and the fair", () => {
    expect(saleDays("2026-12-23", "2027-01-22").map((s) => s.name)).toEqual(["1.1"]);
    const y = saleDays("2027-01-01", "2027-12-31");
    expect(y).toHaveLength(15);
    expect(y.find((s) => s.name === "Black Friday")?.from).toBe("2027-11-26");
    // A sale already running still counts.
    expect(saleDays("2027-04-03", "2027-04-03").map((s) => s.name)).toEqual(["MATTA Fair Kuala Lumpur"]);
  });
});

describe("advice", () => {
  it("says buy below the usual price, unless over budget", () => {
    expect(advise({ price: 1800, adjusted_price_myr: 1800 }).advice).toBe("buy");
    expect(advise({ price: 1800, adjusted_price_myr: 1800 }, {}, { budget: 1500 }).advice).toBe("low_over_budget");
    expect(advise({ verdict: "buy" }).advice).toBe("buy");
  });
  it("waits while there is time, and not after", () => {
    expect(advise({ price: 2700 }).advice).toBe("wait");
    expect(advise().advice).toBe("watch");
    expect(advise().buyBy).toBe("2027-02-19");
    const late = advise({ depart_date: "2027-01-10", price: 2700 }, { depart_date: "2027-01-10" });
    expect(late).toMatchObject({ advice: "soon", buyBy: null, daysLeft: 18 });
    expect(advise({ depart_date: "2027-01-20" }, {}, { home: true }).advice).toBe("watch");
  });
  it("ignores figures for other dates or a week old", () => {
    expect(advise({ depart_date: "2027-04-11" }).level).toBeNull();
    expect(advise({}, { observed_at: "2026-12-15T00:00:00Z" }).level).toBeNull();
  });
  it("lists the days to look, only while waiting makes sense", () => {
    const a = advise({}, { price_history: days((w) => (w === 3 ? 1800 : 2000)) });
    expect(a.weekdayDates).toEqual(["2026-12-23", "2026-12-30", "2027-01-06", "2027-01-13", "2027-01-20"]);
    expect(a.sales.map((s) => s.name)).toEqual(["1.1"]);
    expect(a.later).toBeNull(); // the fair is after the last sensible day
    expect(advise({ depart_date: "2027-07-01" }).later?.name).toBe("MATTA Fair Kuala Lumpur");
    expect(advise({}, {}, { malaysia: false }).sales).toEqual([]);
    expect(advise({ depart_date: "2026-12-30" }).sales).toEqual([]);
  });
});

describe("a day on the chart", () => {
  const d = (day_myt: string, min_price: number, depart_date?: string): DailyPrice => ({ watch_id: "w", day_myt, min_price, currency: "MYR", fares: 1, depart_date });
  it("says how it changed since the check before", () => {
    const s = [d("2026-12-15", 1000, "2027-04-10"), d("2026-12-18", 900, "2027-04-12"), d("2026-12-19", 990, "2027-04-12")];
    expect(dayChange(s, 0)).toMatchObject({ diff: null, aboveLowest: 100 });
    expect(dayChange(s, 1)).toMatchObject({ diff: -100, pct: -10, gap: 3, aboveLowest: 0, otherTrip: true });
    expect(dayChange(s, 2)).toMatchObject({ diff: 90, gap: 1, otherTrip: false });
  });
  it("is the one nearest the tap", () => {
    const pts = [10, 20, 30].map((x) => ({ x, y: 0 }));
    expect([0, 16, 24, 99].map((x) => nearestPoint(pts, x))).toEqual([0, 1, 1, 2]);
  });
});
