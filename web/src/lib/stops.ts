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
