import { withSiteLanguage } from "./booking";
import { getLang, t, tk, type Lang } from "./i18n";
import { keptTrips, withGetaways, type ByTransit } from "./getaways";
import { script } from "./names";

/** Day-by-day planner: places near the hotel from OpenStreetMap, grouped into days.
 *
 * Everything here is free and needs no account: Nominatim finds the hotel or
 * city on the map, Wikipedia and OpenStreetMap (Overpass) list the places
 * around it, Wikivoyage gives a short guide. The grouping is fixed arithmetic so a plan never changes by
 * itself: places are swept around the hotel like a clock hand, so each day
 * covers one side of town, then visited nearest first.
 */

export interface Place {
  id: string; // "node/123"
  name: string;
  local_name?: string | null;
  /** Chinese name (OpenStreetMap name:zh tags or Chinese Wikipedia), either script. */
  name_zh?: string | null;
  kind: string;
  lat: number;
  lon: number;
  dist_km: number;
  wiki?: string | null; // Wikipedia link
  website?: string | null;
  hours?: string | null;
  score: number;
  /** Listed in the city's Wikivoyage guide. */
  must?: boolean;
  /** Wikipedia views in the last 30 days: how well known it is. */
  views?: number;
  /** One line about it, from the guide. */
  blurb?: string | null;
  price?: string | null;
  /** "day": far enough out to fill a whole day. "stay": needs a night or more
   * there, so it is offered but never arranged by itself. */
  trip?: "day" | "stay" | null;
  /** The checked public transport trip that goes there (getaways.ts). */
  route?: string | null;
  /** How to get there, from its Wikivoyage page. */
  by?: ByTransit | null;
  /** You searched for it and added it: rearranging the days keeps it. */
  own?: boolean;
}

export interface PlanItem {
  id: string;
  name: string;
  local_name?: string | null;
  name_zh?: string | null;
  kind?: string;
  lat?: number | null;
  lon?: number | null;
  note?: string | null;
  done?: boolean;
  /** Part of the day: a whole-day trip, or morning / afternoon / evening. */
  slot?: Slot | null;
  /** One day of a trip that sleeps elsewhere: the trip's place id, day n of `of`. */
  stay?: { id: string; n: number; of: number } | null;
}

export type Slot = "day" | "morning" | "afternoon" | "evening";

export interface PlanDay {
  date: string;
  items: PlanItem[];
}

export interface Point {
  lat: number;
  lon: number;
}

/** What each choice in Settings looks for on the map. */
export const KINDS: Record<string, { label: string; filters: string[] }> = {
  sights: {
    label: tk("Sights and landmarks"),
    filters: ['["tourism"="attraction"]', '["historic"~"^(monument|castle|ruins|archaeological_site|city_gate|fort|palace)$"]'],
  },
  museums: { label: tk("Museums and galleries"), filters: ['["tourism"~"^(museum|gallery)$"]'] },
  viewpoints: { label: tk("Viewpoints"), filters: ['["tourism"="viewpoint"]'] },
  parks: { label: tk("Parks and gardens"), filters: ['["leisure"~"^(park|garden)$"]["wikidata"]'] },
  markets: { label: tk("Markets and night markets"), filters: ['["amenity"="marketplace"]'] },
  temples: { label: tk("Temples, shrines and churches"), filters: ['["amenity"="place_of_worship"]["wikidata"]'] },
  nature: { label: tk("Nature (beaches, waterfalls, peaks)"), filters: ['["natural"~"^(beach|waterfall|peak|hot_spring)$"]["name"]'] },
  family: { label: tk("Zoos, aquariums, theme parks"), filters: ['["tourism"~"^(zoo|aquarium|theme_park)$"]'] },
  shopping: { label: tk("Malls and shopping streets"), filters: ['["shop"="mall"]["wikidata"]'] },
};

export function distanceKm(a: Point, b: Point): number {
  const r = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** OpenStreetMap is searched at most this far; beyond, the guide's must-sees and day trips cover it. */
export const OSM_MAX_KM = 50;

export function overpassQuery(base: Point, radiusKm: number, kinds: string[], limit = 400): string {
  const r = Math.min(radiusKm, OSM_MAX_KM);
  const around = `(around:${Math.round(r * 1000)},${base.lat.toFixed(6)},${base.lon.toFixed(6)})`;
  // A wide search keeps only well-known places (with a Wikidata entry), or a big city answers thousands.
  const known = r > 20 ? '["wikidata"]' : "";
  const parts = kinds.flatMap((k) => KINDS[k]?.filters ?? []).map((f) => `  nwr${around}${f}${f.includes('["wikidata"]') ? "" : known}["name"];`);
  return `[out:json][timeout:25];\n(\n${parts.join("\n")}\n);\nout center tags ${limit};`;
}

export function kindOf(t: Record<string, string>): string {
  if (t.tourism === "museum" || t.tourism === "gallery") return "museums";
  if (t.tourism === "viewpoint") return "viewpoints";
  if (["zoo", "aquarium", "theme_park"].includes(t.tourism)) return "family";
  if (t.amenity === "marketplace") return "markets";
  if (t.amenity === "place_of_worship") return "temples";
  if (t.leisure === "park" || t.leisure === "garden") return "parks";
  if (t.natural) return "nature";
  if (t.shop === "mall") return "shopping";
  return "sights";
}

/** The Chinese name in OpenStreetMap tags, the script you chose first. */
export function zhTag(t: Record<string, string>, lang: Lang = getLang()): string | null {
  const hans = ["name:zh-Hans", "name:zh-CN", "name:zh-SG", "name:zh-MY"];
  const hant = ["name:zh-Hant", "name:zh-TW", "name:zh-HK"];
  const order = lang === "zh-Hant" ? [...hant, "name:zh", ...hans] : [...hans, "name:zh", ...hant];
  for (const k of order) if (t[k]) return t[k];
  return null;
}

/** Places from an Overpass answer, best known first. Places without a name or position are dropped. */
export function parseOverpass(json: unknown, base: Point): Place[] {
  const elements = ((json as { elements?: unknown[] })?.elements ?? []) as {
    type: string;
    id: number;
    lat?: number;
    lon?: number;
    center?: { lat: number; lon: number };
    tags?: Record<string, string>;
  }[];
  const seen = new Set<string>();
  const out: Place[] = [];
  for (const e of elements) {
    const t = e.tags ?? {};
    const lat = e.lat ?? e.center?.lat;
    const lon = e.lon ?? e.center?.lon;
    const local = t.name;
    const name = t["name:en"] || t["int_name"] || local;
    if (!name || lat === undefined || lon === undefined) continue;
    const kind = kindOf(t);
    const key = name.toLowerCase();
    if (seen.has(key)) continue; // the same place mapped as a point and an area
    seen.add(key);
    const wp = t.wikipedia ? t.wikipedia.split(":") : null;
    const wiki = wp && wp.length > 1 ? `https://${wp[0]}.wikipedia.org/wiki/${encodeURIComponent(wp.slice(1).join(":").replace(/ /g, "_"))}` : null;
    // Better-known places (with Wikipedia / Wikidata entries, a website,
    // English names) come first; distance breaks ties.
    const dist = distanceKm(base, { lat, lon });
    const score =
      (t.wikipedia ? 4 : 0) +
      (t.wikidata ? 3 : 0) +
      (t["name:en"] ? 1 : 0) +
      (t.website || t["contact:website"] ? 1 : 0) +
      (t.tourism === "attraction" ? 1 : 0) +
      (t.opening_hours ? 0.5 : 0) -
      dist * 0.15;
    out.push({
      id: `${e.type}/${e.id}`,
      name,
      local_name: local && local !== name ? local : null,
      name_zh: zhTag(t),
      kind,
      lat,
      lon,
      dist_km: Math.round(dist * 10) / 10,
      wiki,
      website: t.website || t["contact:website"] || null,
      hours: t.opening_hours || null,
      score: Math.round(score * 100) / 100,
    });
  }
  return out.sort((a, b) => b.score - a.score || a.dist_km - b.dist_km);
}

/** Calendar dates from start to end, both included. */
export function datesBetween(start: string, end: string): string[] {
  const out: string[] = [];
  const a = Date.UTC(+start.slice(0, 4), +start.slice(5, 7) - 1, +start.slice(8, 10));
  const b = Date.UTC(+end.slice(0, 4), +end.slice(5, 7) - 1, +end.slice(8, 10));
  for (let t = a; t <= b && out.length < 31; t += 86400000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

/** Stops for each day: arrival and departure days get half. */
export function dayCapacity(days: number, perDay: number): number[] {
  if (days <= 0) return [];
  if (days === 1) return [perDay];
  const half = Math.max(1, Math.ceil(perDay / 2));
  return Array.from({ length: days }, (_, i) => (i === 0 || i === days - 1 ? half : perDay));
}

/** Visit order for one day: nearest first, starting from the hotel. */
export function orderNearest<T extends Point>(base: Point, items: T[]): T[] {
  const left = [...items];
  const out: T[] = [];
  let at = base;
  while (left.length) {
    let best = 0;
    for (let i = 1; i < left.length; i++) if (distanceKm(at, left[i]) < distanceKm(at, left[best])) best = i;
    at = left[best];
    out.push(...left.splice(best, 1));
  }
  return out;
}

/** Ways to arrange a stay. Every style uses the same places, ranked differently. */
export const STYLES = {
  classic: { label: tk("Classic must-sees"), note: tk("The best-known sights first, with a day trip to a famous place farther out.") },
  relaxed: { label: tk("Relaxed"), note: tk("Fewer stops a day, all close to the hotel, with parks and markets. A day trip only on long stays.") },
  culture: { label: tk("Culture and history"), note: tk("Museums, temples, old towns and historic sites, and a historic day trip.") },
  nature: { label: tk("Nature and outdoors"), note: tk("Parks, zoos, viewpoints and gardens, and a mountain or nature day trip.") },
} as const;
export type Style = keyof typeof STYLES;
export const STYLE_KEYS = Object.keys(STYLES) as Style[];

const CULTURE = ["museums", "temples", "sights"];
const NATURE = ["nature", "parks", "viewpoints", "family"];

/** Farther than this from the hotel, a place takes a whole day. */
export const DAY_TRIP_KM = 20;

export function isDayTrip(p: Place): boolean {
  return p.trip !== "stay" && (p.trip === "day" || p.dist_km > DAY_TRIP_KM);
}

/** Too far for a day: needs a night there. */
export function isStayTrip(p: Place): boolean {
  return p.trip === "stay";
}

/** Kinds a style looks for first: its places come before any other. */
export const STYLE_KINDS: Record<Style, string[] | null> = {
  classic: null,
  relaxed: null,
  culture: CULTURE,
  nature: NATURE,
};

/** Kinds always fetched, so every style has places to choose from. */
export const STYLE_FETCH_KINDS = ["sights", "museums", "temples", "parks", "viewpoints", "markets", "nature", "family"];

/** Near the hotel, for the relaxed style. */
const RELAXED_KM = 6;

/** A place's rank in a style. Themed styles put their kinds first, whatever
 * the score, so each style gives a really different plan. */
export function styleScore(p: Place, style: Style): number {
  // Easy to reach by train: a better day trip than one that needs a car.
  let s = p.score + (p.route ? 1.5 : 0);
  const kinds = STYLE_KINDS[style];
  if (kinds) s += kinds.includes(p.kind) ? 20 : 0;
  if (style === "relaxed") s += (["parks", "markets"].includes(p.kind) ? 2 : 0) + (p.dist_km <= RELAXED_KM ? 20 : 0) - p.dist_km * 0.3;
  return s;
}

/** Stops a day in a style: relaxed days have about 40% fewer. */
export function styleCaps(caps: number[], style: Style): number[] {
  return style === "relaxed" ? caps.map((c) => (c >= 2 ? Math.max(1, Math.round(c * 0.6)) : c)) : [...caps];
}

/** How many whole-day trips a stay with this many full days gets. */
export function dayTripsFor(fullDays: number, style: Style): number {
  if (style === "relaxed") return fullDays >= 3 ? 1 : 0;
  return fullDays >= 1 ? Math.max(1, Math.floor((fullDays + 1) / 3)) : 0;
}

const DAY_TOKENS: [RegExp, number][] = [
  [/^(su|sun|sunday|sundays)$/, 0],
  [/^(mo|mon|monday|mondays)$/, 1],
  [/^(tu|tue|tues|tuesday|tuesdays)$/, 2],
  [/^(we|wed|wednesday|wednesdays)$/, 3],
  [/^(th|thu|thur|thurs|thursday|thursdays)$/, 4],
  [/^(fr|fri|friday|fridays)$/, 5],
  [/^(sa|sat|saturday|saturdays)$/, 6],
];
function dayNum(w: string): number | null {
  const x = w.toLowerCase().replace(/\.$/, "");
  for (const [re, n] of DAY_TOKENS) if (re.test(x)) return n;
  return null;
}

/** Weekdays (0 = Sunday) a place is closed, read from opening hours like
 * "Tu-Su 09:00-17:00", "Mo off" or "closed Mondays". Empty when unknown. */
export function closedDays(hours: string | null | undefined): number[] {
  if (!hours) return [];
  const h = hours.replace(/[–—]/g, "-");
  const closed = new Set<number>();
  // "closed (on) Mondays", "Mondays closed", "Mo off"
  for (const m of h.matchAll(/closed\s+(?:on\s+)?(?:every\s+)?([A-Za-z]+)/gi)) {
    const n = dayNum(m[1]);
    if (n !== null) closed.add(n);
  }
  for (const m of h.matchAll(/\b([A-Za-z]+)\.?\s*:?\s*(?:off|closed)\b/gi)) {
    const n = dayNum(m[1]);
    if (n !== null) closed.add(n);
  }
  if (/closed\s+(?:on\s+)?weekends/i.test(h)) [0, 6].forEach((d) => closed.add(d));
  if (closed.size) return [...closed].sort();
  // Open days named as ranges: whatever isn't named is closed.
  if (/(24\/7|daily|every ?day)/i.test(h)) return [];
  const open = new Set<number>();
  let named = false;
  for (const m of h.matchAll(/\b([A-Za-z]{2,9})\.?(?:\s*-\s*([A-Za-z]{2,9})\.?)?/g)) {
    const a = dayNum(m[1]);
    if (a === null) continue;
    const b = m[2] ? dayNum(m[2]) : a;
    if (b === null) continue;
    named = true;
    for (let d = a, k = 0; k < 7; d = (d + 1) % 7, k++) {
      open.add(d);
      if (d === b) break;
    }
  }
  if (!named) return [];
  const shut = [0, 1, 2, 3, 4, 5, 6].filter((d) => !open.has(d));
  return shut.length <= 3 ? shut : [];
}

function weekdayOf(date: string): number {
  return new Date(`${date.slice(0, 10)}T00:00:00Z`).getUTCDay();
}

/** Spread the chosen places over the days in a style.
 *
 * Longer stays get whole-day trips to famous places farther out (a guide's
 * "Go next", or anything over 20 km away) on full days. The rest are swept
 * around the hotel like a clock hand, so each day covers one side of town,
 * then swapped between days so nothing lands on its closing day, visited
 * nearest first with night markets last. */
export function arrangeDays(base: Point, places: Place[], dates: string[], perDay: number, fixedCaps?: number[], style: Style = "classic"): PlanDay[] {
  // Stops per day: from the hours the flights leave free when known, else half on the first and last day.
  const given = fixedCaps && fixedCaps.length === dates.length ? fixedCaps : dayCapacity(dates.length, perDay);
  const caps = styleCaps(given, style);
  const ranked = [...places].sort((a, b) => styleScore(b, style) - styleScore(a, style) || a.dist_km - b.dist_km);
  const days: PlanDay[] = dates.map((date) => ({ date, items: [] }));

  // Whole-day trips on full days, spread out across the stay.
  const full = given.map((c, d) => (c >= Math.max(2, Math.ceil(perDay * 0.75)) && (dates.length < 3 || (d > 0 && d < dates.length - 1)) ? d : -1)).filter((d) => d >= 0);
  const wanted = dayTripsFor(full.length, style);
  const trips: Place[] = [];
  for (const p of ranked) {
    if (trips.length >= wanted) break;
    if (isDayTrip(p) && !trips.some((q) => distanceKm(q, p) < 5)) trips.push(p);
  }
  const tripDay = new Set<number>();
  trips.forEach((p, k) => {
    const shut = closedDays(p.hours);
    const want = full[Math.floor(((k + 0.5) * full.length) / trips.length)] ?? full[0];
    const options = [...full].filter((d) => !tripDay.has(d)).sort((a, b) => Math.abs(a - want) - Math.abs(b - want));
    const d = options.find((x) => !shut.includes(weekdayOf(dates[x]))) ?? options[0];
    if (d === undefined) return;
    tripDay.add(d);
    days[d].items = [{ ...toItem(p), slot: "day" }];
  });

  // Everything else, near the hotel.
  const cityDays = dates.map((_, d) => d).filter((d) => !tripDay.has(d));
  const total = cityDays.reduce((n, d) => n + caps[d], 0);
  const chosen = ranked.filter((p) => !isDayTrip(p) && !isStayTrip(p)).slice(0, total);
  const angle = (p: Point) => Math.atan2(p.lat - base.lat, p.lon - base.lon);
  // Start the sweep at the widest gap between places, so no side of town is split in two.
  const sorted = [...chosen].sort((a, b) => angle(a) - angle(b));
  let start = 0;
  if (sorted.length > 1) {
    let widest = -1;
    for (let i = 0; i < sorted.length; i++) {
      const next = sorted[(i + 1) % sorted.length];
      let gap = angle(next) - angle(sorted[i]);
      if (gap <= 0) gap += 2 * Math.PI;
      if (gap > widest) {
        widest = gap;
        start = (i + 1) % sorted.length;
      }
    }
  }
  const ring = [...sorted.slice(start), ...sorted.slice(0, start)];
  // Busy middle days take places first; arrival and departure days get the nearest leftovers.
  let i = 0;
  const order = [...cityDays].sort((a, b) => caps[b] - caps[a] || a - b);
  const slices: Record<number, Place[]> = {};
  for (const d of order) {
    slices[d] = ring.slice(i, i + caps[d]);
    i += caps[d];
  }
  // Nothing on its closing day: swap with a place on the nearest day that is open on both.
  for (const d of cityDays) {
    const wd = weekdayOf(dates[d]);
    for (let k = 0; k < (slices[d] ?? []).length; k++) {
      const p = slices[d][k];
      if (!closedDays(p.hours).includes(wd)) continue;
      const others = cityDays.filter((e) => e !== d).sort((a, b) => Math.abs(a - d) - Math.abs(b - d));
      for (const e of others) {
        const we = weekdayOf(dates[e]);
        if (closedDays(p.hours).includes(we)) continue;
        const j = (slices[e] ?? []).findIndex((q) => !closedDays(q.hours).includes(wd));
        if (j < 0) continue;
        [slices[d][k], slices[e][j]] = [slices[e][j], p];
        break;
      }
    }
  }
  for (const d of cityDays) days[d].items = withSlots(orderNearest(base, slices[d] ?? []), caps[d] >= Math.max(2, Math.ceil(perDay * 0.75)));
  return days;
}

/** Night markets last, in the evening; on full days the first half is the morning. */
export function withSlots(places: Place[], fullDay: boolean): PlanItem[] {
  const night = (p: Place) => p.kind === "markets" && /night|夜/i.test(`${p.name} ${p.local_name ?? ""} ${p.name_zh ?? ""}`);
  const day = places.filter((p) => !night(p));
  const eve = places.filter(night);
  const half = Math.ceil(day.length / 2);
  return [
    ...day.map((p, k) => ({ ...toItem(p), ...(fullDay ? { slot: (k < half ? "morning" : "afternoon") as Slot } : {}) })),
    ...eve.map((p) => ({ ...toItem(p), slot: "evening" as Slot })),
  ];
}

export function toItem(p: Place): PlanItem {
  const item: PlanItem = { id: p.id, name: p.name, kind: p.kind, lat: p.lat, lon: p.lon };
  if (p.name_zh) item.name_zh = p.name_zh;
  if (p.local_name) item.local_name = p.local_name;
  return item;
}

/** The same place in two lists: the same id or article, or a shared name close by. */
export function samePlace(a: Place, b: Place): boolean {
  if (a.id === b.id || (a.wiki && a.wiki === b.wiki)) return true;
  if (distanceKm(a, b) > 1) return false;
  const names = (p: Place) => [p.name, p.local_name, p.name_zh].filter(Boolean).map((n) => script(n!, "zh-Hans").toLowerCase().trim());
  const mine = names(a);
  return names(b).some((n) => mine.includes(n));
}

/** Above any fame score, so your own places are arranged first. */
const OWN_SCORE = 1000;

/** The place list with one you searched for added. Returns the entry to use:
 * a place already listed keeps its id, so it never shows up twice. */
export function withOwn(places: Place[], p: Place): { places: Place[]; place: Place } {
  const known = places.find((x) => samePlace(x, p));
  const place: Place = { ...p, ...(known ?? {}), hours: known?.hours ?? p.hours, wiki: known?.wiki ?? p.wiki, own: true, score: OWN_SCORE };
  return { places: known ? places.map((x) => (x === known ? place : x)) : [...places, place], place };
}

/** Arrange the days again and keep the places you added yourself, with their
 * notes. One that no longer fits by the usual rules goes back on its old day.
 * Ones you have since taken out of the days are treated like any other place. */
export function rearrangeKeeping(
  base: Point,
  fresh: Place[],
  old: { places: Place[]; days: PlanDay[] },
  dates: string[],
  perDay: number,
  caps?: number[],
  style: Style = "classic",
): { places: Place[]; days: PlanDay[] } {
  const was = new Map(old.days.flatMap((d, i) => d.items.map((it) => [it.id, { day: i, it }] as const)));
  const near = (p: Place): Place => ({ ...p, dist_km: Math.round(distanceKm(base, p) * 10) / 10 });
  const mine = old.places.filter((p) => p.own && was.has(p.id)).map((p) => near({ ...p, score: OWN_SCORE }));
  const dropped = old.places.filter((p) => p.own && !was.has(p.id)).map((p) => near({ ...p, own: false, score: 5 }));
  const all = [...mine];
  for (const p of [...fresh.filter((x) => !x.own), ...dropped]) if (!mine.some((m) => samePlace(m, p)) && !all.some((x) => x.id === p.id)) all.push(p);
  const places = withGetaways(all, base);
  // Trips with a night away stay on the days you gave them; the rest is arranged around them.
  const kept = keptTrips(old.days, dates);
  const free = dates.filter((d) => !kept.has(d));
  const given = caps && caps.length === dates.length ? caps : dayCapacity(dates.length, perDay);
  const away = new Set([...kept.values()].flat().map((x) => x.stay?.id ?? x.id));
  const rest = arrangeDays(base, places.filter((p) => !away.has(p.id)), free, perDay, given.filter((_, i) => !kept.has(dates[i])), style);
  const days = dates.map((date) => ({ date, items: kept.get(date) ?? rest.find((d) => d.date === date)?.items ?? [] }));
  for (const p of mine) {
    if (away.has(p.id)) continue;
    const { day, it } = was.get(p.id)!;
    const spot = days.flatMap((d) => d.items).find((x) => x.id === p.id);
    if (spot) spot.note = it.note ?? null;
    else if (days.length) {
      const back = Math.min(day, days.length - 1);
      const d = days[back].items.some((x) => x.stay) ? (days.find((x) => !x.items.some((y) => y.stay)) ?? days[back]) : days[back];
      d.items.push({ ...toItem(p), note: it.note ?? null });
    }
  }
  return { places, days };
}

/** A Google Maps route for one day: hotel, the stops in order, back to the hotel. */
export function dayRouteUrl(base: Point | null, items: PlanItem[], mode: "transit" | "walking" | "driving" = "transit"): string | null {
  const pts = items.filter((x) => x.lat !== null && x.lat !== undefined && x.lon !== null && x.lon !== undefined);
  if (!pts.length) return null;
  const ll = (p: { lat?: number | null; lon?: number | null }) => `${Number(p.lat).toFixed(6)},${Number(p.lon).toFixed(6)}`;
  const origin = base ? ll(base) : ll(pts[0]);
  const stops = base ? pts : pts.slice(1);
  const destination = base ? origin : ll(pts[pts.length - 1]);
  const waypoints = (base ? stops : stops.slice(0, -1)).slice(0, 9).map(ll).join("|");
  const q = new URLSearchParams({ api: "1", origin, destination, travelmode: mode });
  if (waypoints) q.set("waypoints", waypoints);
  return withSiteLanguage(`https://www.google.com/maps/dir/?${q.toString()}`, getLang());
}

export function placeUrl(p: { name: string; lat?: number | null; lon?: number | null }): string {
  const q = p.lat !== null && p.lat !== undefined ? `${p.lat},${p.lon}` : p.name;
  return withSiteLanguage(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`, getLang());
}

/** Coordinates from a pasted Google Maps / OpenStreetMap link, or "lat, lon". */
export function pointFromText(text: string): Point | null {
  const t = text.trim();
  const pats = [/@(-?\d+\.\d+),(-?\d+\.\d+)/, /[?&](?:q|query|ll|mlat)=(-?\d+\.\d+),\s*(-?\d+\.\d+)/, /^(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)$/, /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/];
  for (const p of pats) {
    const m = t.match(p);
    if (m) {
      const lat = Number(m[1]);
      const lon = Number(m[2]);
      if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) return { lat, lon };
    }
  }
  const osm = t.match(/mlat=(-?\d+\.\d+).*mlon=(-?\d+\.\d+)/);
  if (osm) return { lat: Number(osm[1]), lon: Number(osm[2]) };
  return null;
}

// -- network ---------------------------------------------------------------

export async function geocode(q: string, fetcher: typeof fetch = fetch): Promise<(Point & { label: string }) | null> {
  const langs = getLang() === "en" ? "en" : getLang() === "zh-Hant" ? "zh-TW,zh,en" : "zh-CN,zh,en";
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&accept-language=${langs}&q=${encodeURIComponent(q)}`;
  const r = await fetcher(url, { headers: { Accept: "application/json" } });
  if (!r.ok) throw new Error(t("Map search answered {status}", { status: r.status }));
  const j = (await r.json()) as { lat: string; lon: string; display_name: string }[];
  if (!j.length) return null;
  return { lat: Number(j[0].lat), lon: Number(j[0].lon), label: j[0].display_name };
}

const OVERPASS = ["https://overpass-api.de/api/interpreter", "https://maps.mail.ru/osm/tools/overpass/api/interpreter"];

async function overpassPlaces(base: Point, radiusKm: number, kinds: string[], fetcher: typeof fetch): Promise<Place[]> {
  const body = new URLSearchParams({ data: overpassQuery(base, radiusKm, kinds) });
  let last = "";
  for (const url of OVERPASS) {
    try {
      const r = await fetcher(url, { method: "POST", body });
      if (!r.ok) {
        last = `${url.split("/")[2]} answered ${r.status}`;
        continue;
      }
      // A busy server can answer 200 with an HTML error page instead of JSON.
      const json = await r.json().catch(() => null);
      if (!json || !Array.isArray(json.elements)) {
        last = `${url.split("/")[2]} is busy`;
        continue;
      }
      const got = parseOverpass(json, base);
      if (got.length) return got;
      last = `${url.split("/")[2]} found nothing`;
    } catch (e) {
      last = (e as Error).message;
    }
  }
  throw new Error(last || t("OpenStreetMap didn't answer"));
}

/** What a Wikipedia description says a place is. Null for things that aren't
 * places to visit (stations, schools, offices, districts, events…). */
export function kindFromDescription(desc: string | null | undefined): string | null {
  // Only what it is ("Temple"), not where ("in North District, Taichung").
  const d = (desc ?? "").toLowerCase().split(/ (?:in|of|located|at|on|near) /)[0];
  if (!d) return null;
  if (/(railway|metro|bus|mrt|lrt) station|school|universit|college|hospital|district|township|government|agency|council|ministry|bureau|bank\b|office|residential|skyscraper|company|corporation|incident|explosion|fire\b|diocese|airport|road|highway|expressway|bridge|police|court|hotel|apartment|neighbourhood|neighborhood|village in|municipality|county|province|prefecture|ward\b|constituency|election|upcoming/.test(d))
    return null;
  if (/museum|gallery|art cent/.test(d)) return "museums";
  if (/temple|shrine|church|cathedral|mosque|monastery|pagoda|basilica|synagogue/.test(d)) return "temples";
  if (/zoo|aquarium|amusement|theme park|water park/.test(d)) return "family";
  if (/market/.test(d)) return "markets";
  if (/shopping|mall|department store|outlet/.test(d)) return "shopping";
  if (/mountain|peak|beach|waterfall|lake|hot spring|island|cave|gorge|trail|forest/.test(d)) return "nature";
  if (/park|garden/.test(d)) return "parks";
  if (/viewpoint|observation|lookout|observatory/.test(d)) return "viewpoints";
  if (/landmark|historic|heritage|former|monument|memorial|castle|palace|fort|tower|theat|opera|cultural|street|old town|square|residence|ruins|plaza/.test(d)) return "sights";
  return null;
}

/** Places with an English Wikipedia article near the base: notable, named in English, always up. */
export function parseWikipedia(json: unknown, base: Point, kinds: string[]): Place[] {
  const pages = Object.values(
    ((json as { query?: { pages?: Record<string, unknown> } })?.query?.pages ?? {}) as Record<
      string,
      {
        pageid: number;
        title: string;
        description?: string;
        coordinates?: { lat: number; lon: number }[];
        langlinks?: { lang: string; "*"?: string; title?: string }[];
      }
    >,
  );
  const out: Place[] = [];
  for (const p of pages) {
    const c = p.coordinates?.[0];
    const kind = kindFromDescription(p.description);
    if (!c || !kind || !kinds.includes(kind)) continue;
    const dist = distanceKm(base, c);
    const zh = p.langlinks?.find((l) => l.lang === "zh");
    const zhTitle = zh ? (zh["*"] ?? zh.title ?? "").replace(/\s*[（(][^）)]*[）)]$/, "") : "";
    out.push({
      id: `wiki/${p.pageid}`,
      name: p.title.replace(/ \([^)]*\)$/, ""),
      name_zh: zhTitle || null,
      kind,
      lat: c.lat,
      lon: c.lon,
      dist_km: Math.round(dist * 10) / 10,
      wiki: `https://en.wikipedia.org/wiki/${encodeURIComponent(p.title.replace(/ /g, "_"))}`,
      score: Math.round((8 - dist * 0.15) * 100) / 100,
    });
  }
  return out;
}

async function wikipediaPlaces(base: Point, radiusKm: number, kinds: string[], fetcher: typeof fetch): Promise<Place[]> {
  const q = new URLSearchParams({
    action: "query",
    format: "json",
    origin: "*",
    generator: "geosearch",
    ggscoord: `${base.lat.toFixed(6)}|${base.lon.toFixed(6)}`,
    ggsradius: String(Math.min(10000, Math.round(radiusKm * 1000))),
    ggslimit: "500",
    prop: "description|coordinates|langlinks",
    colimit: "max",
    // Chinese titles, so places show their Chinese names when the app is in Chinese.
    lllang: "zh",
    lllimit: "max",
  });
  const r = await fetcher(`https://en.wikipedia.org/w/api.php?${q.toString()}`);
  if (!r.ok) throw new Error(t("Wikipedia answered {status}", { status: r.status }));
  return parseWikipedia(await r.json(), base, kinds);
}

/** Merge two place lists: the same place from both sources (same name, or
 * under 150 m apart with a shared word) is kept once, with the better score. */
export function mergePlaces(a: Place[], b: Place[]): Place[] {
  const out = [...a];
  const words = (n: string) => new Set(n.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2));
  for (const p of b) {
    const i = out.findIndex(
      (q) =>
        q.name.toLowerCase() === p.name.toLowerCase() ||
        (distanceKm(q, p) < 0.15 && [...words(q.name)].some((w) => words(p.name).has(w))),
    );
    if (i < 0) {
      out.push(p);
      continue;
    }
    const [hi, lo] = p.score > out[i].score ? [p, out[i]] : [out[i], p];
    out[i] = {
      ...hi,
      local_name: hi.local_name ?? lo.local_name,
      name_zh: hi.name_zh ?? lo.name_zh,
      hours: hi.hours ?? lo.hours,
      website: hi.website ?? lo.website,
      wiki: hi.wiki ?? lo.wiki,
      must: hi.must || lo.must,
      blurb: hi.blurb ?? lo.blurb,
      price: hi.price ?? lo.price,
      views: hi.views ?? lo.views,
      trip: hi.trip ?? lo.trip,
      by: hi.by ?? lo.by,
    };
  }
  return out.sort((x, y) => y.score - x.score || x.dist_km - y.dist_km);
}

/** Places near the base from Wikipedia and OpenStreetMap together; one of them answering is enough. */
export async function findPlaces(base: Point, radiusKm: number, kinds: string[], fetcher: typeof fetch = fetch): Promise<Place[]> {
  const [wiki, osm] = await Promise.allSettled([
    wikipediaPlaces(base, radiusKm, kinds, fetcher),
    overpassPlaces(base, radiusKm, kinds, fetcher),
  ]);
  if (wiki.status === "rejected" && osm.status === "rejected")
    throw new Error(t("Couldn't load places ({error}). Try again in a minute.", { error: (osm.reason as Error).message }));
  const merged = mergePlaces(wiki.status === "fulfilled" ? wiki.value : [], osm.status === "fulfilled" ? osm.value : []);
  return merged.slice(0, 80);
}

export interface Guide {
  title: string;
  extract: string;
  url: string;
}

/** The opening of the city's Wikivoyage page; the Chinese Wikivoyage page when the app is in Chinese and one exists. */
export async function cityGuide(city: string, fetcher: typeof fetch = fetch, lang: Lang = getLang()): Promise<Guide | null> {
  if (lang !== "en") {
    const zh = await chineseGuide(city, fetcher).catch(() => null);
    if (zh) return zh;
  }
  return wikivoyageIntro("en", city, fetcher);
}

async function wikivoyageIntro(wiki: "en" | "zh", title: string, fetcher: typeof fetch): Promise<Guide | null> {
  const q = new URLSearchParams({
    action: "query",
    format: "json",
    origin: "*",
    prop: "extracts",
    exintro: "1",
    explaintext: "1",
    redirects: "1",
    titles: title,
  });
  const r = await fetcher(`https://${wiki}.wikivoyage.org/w/api.php?${q.toString()}`);
  if (!r.ok) return null;
  const j = (await r.json()) as { query?: { pages?: Record<string, { title: string; extract?: string; missing?: string }> } };
  const page = Object.values(j.query?.pages ?? {})[0];
  if (!page || page.missing !== undefined || !page.extract) return null;
  return {
    title: page.title,
    extract: page.extract.trim().slice(0, wiki === "zh" ? 500 : 900),
    url: `https://${wiki}.wikivoyage.org/wiki/${encodeURIComponent(page.title.replace(/ /g, "_"))}`,
  };
}

/** The Chinese Wikivoyage page: by the Chinese name typed, or through the English page's link. */
async function chineseGuide(city: string, fetcher: typeof fetch): Promise<Guide | null> {
  if (/[\u3400-\u9fff]/.test(city)) return wikivoyageIntro("zh", city, fetcher);
  const q = new URLSearchParams({ action: "query", format: "json", origin: "*", prop: "langlinks", lllang: "zh", redirects: "1", titles: city });
  const r = await fetcher(`https://en.wikivoyage.org/w/api.php?${q.toString()}`);
  if (!r.ok) return null;
  const j = (await r.json()) as { query?: { pages?: Record<string, { langlinks?: { "*"?: string; title?: string }[] }> } };
  const link = Object.values(j.query?.pages ?? {})[0]?.langlinks?.[0];
  const title = link?.["*"] ?? link?.title;
  return title ? wikivoyageIntro("zh", title, fetcher) : null;
}
