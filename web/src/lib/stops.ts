import type { BestByStops } from "./types";
import { duration, money } from "./format";
import { t, tn } from "./i18n";

/** "Direct", "1 stop", "2+ stops": stops on the busier direction of the trip. */
export function stopGroupLabel(legStops: number): string {
  if (legStops <= 0) return t("Direct");
  if (legStops === 1) return t("1 stop");
  return t("2+ stops");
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
  const kind = stopGroupLabel(quick.leg_stops);
  if (quick === cheap) return t("{kind} is also the cheapest.", { kind });
  const more = Number(quick.price) - Number(cheap.price);
  const saved = quick.duration_minutes && cheap.duration_minutes ? cheap.duration_minutes - quick.duration_minutes : null;
  const vars = { kind, more: money(more, quick.currency), saved: duration(saved) };
  if (saved === null) return t("{kind} costs {more} more.", vars);
  if (saved <= 0) return t("{kind} costs {more} more and isn't quicker.", vars);
  return t("{kind} costs {more} more and saves {saved}.", vars);
}

/** Stops on the busier direction of one fare, from its per-direction counts
 * when known, else its total. Two or more count as 2. */
export function fareLegStops(f: { stops: number | null; out_stops?: string | number | null; back_stops?: string | number | null }): number | null {
  const parts = [f.out_stops, f.back_stops].filter((x) => x !== null && x !== undefined && x !== "").map(Number);
  const n = parts.length ? Math.max(...parts) : f.stops;
  return n === null || n === undefined ? null : Math.min(2, n);
}

type FareLike = {
  price: number;
  stops: number | null;
  out_stops?: string | number | null;
  back_stops?: string | number | null;
  depart_date?: string;
  return_date?: string | null;
  flight_numbers?: string[] | null;
  airlines?: string[] | null;
  duration_minutes?: number | null;
  depart_time?: string | null;
};

export interface FareGroup<T> {
  legStops: number;
  label: string;
  fares: T[];
  /** How many more fares of this kind the check found. */
  more: number;
}

/** The kinds a route's stops setting allows, fewest stops first. */
export function allowedKinds(maxStops: string | null | undefined): number[] {
  if (maxStops === "non_stop") return [0];
  if (maxStops === "one_stop") return [0, 1];
  return [0, 1, 2];
}

/** "Direct", "1 stop each way", "1 stop out, direct back", or the total when
 * the direction split isn't known. */
export function fareStopsText(f: FareLike): string {
  const out = f.out_stops === null || f.out_stops === undefined || f.out_stops === "" ? null : Number(f.out_stops);
  const back = f.back_stops === null || f.back_stops === undefined || f.back_stops === "" ? null : Number(f.back_stops);
  const one = (n: number) => (n === 0 ? t("direct") : tn(n, "{n} stop", "{n} stops"));
  if (out !== null && back !== null) {
    if (out === back) return out === 0 ? t("Direct both ways") : t("{stops} each way", { stops: one(out) });
    return t("{out} out, {back} back", { out: one(out), back: one(back) });
  }
  const n = out ?? f.stops;
  if (n === null || n === undefined) return "";
  return n === 0 ? t("Direct") : one(n);
}

/** The same itinerary quoted more than once in a check shows once. */
function fareKey(f: FareLike): string {
  const flights = f.flight_numbers?.length ? f.flight_numbers.join(",") : `${(f.airlines ?? []).join(",")}|${f.duration_minutes}|${f.depart_time}`;
  return `${f.depart_date}|${f.return_date}|${flights}|${Number(f.price)}`;
}

/** The last check's fares in groups, fewest stops first, the cheapest few of
 * each kind, so a cheap 1-stop list can't push the direct flights out. Every
 * kind in `kinds` gets a group, empty when the check found none of it. */
export function groupFares<T extends FareLike>(fares: T[], perGroup = 3, kinds: number[] = []): FareGroup<T>[] {
  const groups = new Map<number, T[]>(kinds.map((k) => [k, []]));
  const seen = new Set<string>();
  for (const f of fares) {
    const key = fareKey(f);
    if (seen.has(key)) continue;
    seen.add(key);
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
