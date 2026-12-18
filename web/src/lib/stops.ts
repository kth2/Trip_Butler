import type { BestByStops } from "./types";
import { duration, money } from "./format";

/** "Direct", "1 stop", "2+ stops": stops on the busier direction of the trip. */
export function stopGroupLabel(legStops: number): string {
  if (legStops <= 0) return "Direct";
  if (legStops === 1) return "1 stop";
  return "2+ stops";
}

export interface StopChoice {
  row: BestByStops;
  label: string;
  cheapest: boolean;
  fastest: boolean;
}

/** One line per stop count, fewest stops first, with the cheapest and the
 * fastest marked. Empty when the last check found only one kind, since then
 * there is nothing to choose between. */
export function stopChoices(rows: BestByStops[]): StopChoice[] {
  if (rows.length < 2) return [];
  const sorted = [...rows].sort((a, b) => a.leg_stops - b.leg_stops);
  const minPrice = Math.min(...sorted.map((r) => Number(r.price)));
  const timed = sorted.filter((r) => r.duration_minutes);
  const minTime = timed.length ? Math.min(...timed.map((r) => r.duration_minutes as number)) : null;
  return sorted.map((row) => ({
    row,
    label: stopGroupLabel(row.leg_stops),
    cheapest: Number(row.price) === minPrice,
    fastest: minTime !== null && row.duration_minutes === minTime,
  }));
}

/** "Direct costs RM110 more and saves 4h 25m", between the fewest-stops
 * choice and the cheapest one. Null when one fare is both. */
export function tradeOff(choices: StopChoice[]): string | null {
  if (choices.length < 2) return null;
  const quick = choices[0].row;
  const cheap = choices.reduce((a, b) => (Number(b.row.price) < Number(a.row.price) ? b : a)).row;
  if (quick === cheap) return `${stopGroupLabel(quick.leg_stops)} is also the cheapest.`;
  const more = Number(quick.price) - Number(cheap.price);
  const saved = quick.duration_minutes && cheap.duration_minutes ? cheap.duration_minutes - quick.duration_minutes : null;
  const cost = `${stopGroupLabel(quick.leg_stops)} costs ${money(more, quick.currency)} more`;
  if (saved === null) return `${cost}.`;
  if (saved <= 0) return `${cost} and isn't quicker.`;
  return `${cost} and saves ${duration(saved)}.`;
}

/** Stops on the busier direction of one fare, from its per-direction counts
 * when known, else its total. Two or more count as 2. */
export function fareLegStops(f: { stops: number | null; out_stops?: string | number | null; back_stops?: string | number | null }): number | null {
  const parts = [f.out_stops, f.back_stops].filter((x) => x !== null && x !== undefined && x !== "").map(Number);
  const n = parts.length ? Math.max(...parts) : f.stops;
  return n === null || n === undefined ? null : Math.min(2, n);
}

export interface FareGroup<T> {
  legStops: number;
  label: string;
  fares: T[];
  /** How many more fares of this kind the check found. */
  more: number;
}

/** The last check's fares in groups, fewest stops first, the cheapest few of
 * each kind, so a cheap 1-stop list can't push the direct flights out. */
export function groupFares<T extends { price: number; stops: number | null; out_stops?: string | number | null; back_stops?: string | number | null }>(
  fares: T[],
  perGroup = 3,
): FareGroup<T>[] {
  const groups = new Map<number, T[]>();
  for (const f of fares) {
    const k = fareLegStops(f) ?? 1;
    groups.set(k, [...(groups.get(k) ?? []), f]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a - b)
    .map(([legStops, list]) => {
      const sorted = [...list].sort((a, b) => Number(a.price) - Number(b.price));
      return { legStops, label: stopGroupLabel(legStops), fares: sorted.slice(0, perGroup), more: Math.max(0, sorted.length - perGroup) };
    });
}
