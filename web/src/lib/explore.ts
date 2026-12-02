import type { ExploreResult } from "./types";

export interface RankedDestination {
  key: string;
  best: ExploreResult;
  price: number;
  confirmed: boolean;
  options: number;
}

/**
 * One row per destination, ranked by price. A confirmed fare (from a real
 * flight search) beats an Explore quote for the same destination; nothing is
 * estimated, only filtered and sorted.
 */
export function rankDestinations(rows: ExploreResult[], budget: number | null): {
  within: RankedDestination[];
  over: number;
} {
  const groups = new Map<string, ExploreResult[]>();
  for (const r of rows) {
    if (r.price === null && r.confirmed_price === null) continue;
    const key = r.destination_airport || r.destination_name;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const ranked: RankedDestination[] = [];
  for (const [key, list] of groups) {
    const scored = list.map((r) => ({
      r,
      price: Number(r.confirmed_price ?? r.price),
      confirmed: r.confirmed_price !== null,
    }));
    scored.sort((a, b) => Number(b.confirmed) - Number(a.confirmed) || a.price - b.price);
    const top = scored[0];
    ranked.push({ key, best: top.r, price: top.price, confirmed: top.confirmed, options: list.length });
  }
  ranked.sort((a, b) => a.price - b.price);
  if (budget === null) return { within: ranked, over: 0 };
  const within = ranked.filter((d) => d.price <= budget);
  return { within, over: ranked.length - within.length };
}

/** Prefill for "Watch this route": a week either side of the found date. */
export function watchFromResult(r: ExploreResult): Record<string, unknown> {
  const shift = (iso: string, days: number) => {
    const d = new Date(`${iso}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  };
  const nights =
    r.return_date === null
      ? null
      : Math.round((Date.parse(`${r.return_date}T00:00:00Z`) - Date.parse(`${r.depart_date}T00:00:00Z`)) / 86400000);
  const today = new Date().toISOString().slice(0, 10);
  const from = shift(r.depart_date, -7);
  return {
    name: r.destination_name,
    destination_type: "airport",
    destination: r.destination_airport,
    origins: [r.origin],
    trip_type: r.return_date ? "round_trip" : "one_way",
    depart_from: from < today ? shift(today, 1) : from,
    depart_to: shift(r.depart_date, 7),
    trip_nights_min: nights,
    trip_nights_max: nights,
    next_check_at: new Date().toISOString(),
  };
}
