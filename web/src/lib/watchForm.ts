import { t } from "./i18n";
import type { Baggage, Cabin, MaxStops, TripType, Watch } from "./types";

/** Form state: empty string means "use my default setting". */
export interface WatchFormState {
  name: string;
  destination: string;
  origins: string[];
  trip_type: TripType;
  depart_from: string;
  depart_to: string;
  nights_min: string;
  nights_max: string;
  adults: string;
  children: string;
  infants_in_seat: string;
  infants_on_lap: string;
  cabin: "" | Cabin;
  max_stops: "" | MaxStops;
  baggage: "" | Baggage;
  checked_bags: string;
  budget_myr: string;
  target_price_myr: string;
  check_interval_hours: string;
  /** false: follow the airline choice in Settings. */
  airlines_custom: boolean;
  airlines_only: string[];
  airlines_blocked: string[];
}

const s = (v: number | string | null | undefined) => (v === null || v === undefined ? "" : String(v));

export function formFromWatch(w?: Partial<Watch>): WatchFormState {
  return {
    name: s(w?.name),
    destination: s(w?.destination),
    origins: w?.origins ?? [],
    trip_type: w?.trip_type ?? "round_trip",
    depart_from: s(w?.depart_from),
    depart_to: s(w?.depart_to),
    nights_min: s(w?.trip_nights_min),
    nights_max: s(w?.trip_nights_max),
    adults: s(w?.adults),
    children: s(w?.children),
    infants_in_seat: s(w?.infants_in_seat),
    infants_on_lap: s(w?.infants_on_lap),
    cabin: w?.cabin ?? "",
    max_stops: w?.max_stops ?? "",
    baggage: w?.baggage ?? "",
    checked_bags: s(w?.checked_bags),
    budget_myr: s(w?.budget_myr),
    target_price_myr: s(w?.target_price_myr),
    check_interval_hours: s(w?.check_interval_hours),
    airlines_custom: w?.airlines_only != null || w?.airlines_blocked != null,
    airlines_only: w?.airlines_only ?? [],
    airlines_blocked: w?.airlines_blocked ?? [],
  };
}

const int = (v: string) => (v.trim() === "" ? null : Math.round(Number(v)));
const num = (v: string) => (v.trim() === "" ? null : Number(v));
const opt = <T extends string>(v: "" | T) => (v === "" ? null : v);

export function validate(f: WatchFormState): string | null {
  if (!/^[A-Z]{3}$/.test(f.destination)) return t("Pick a destination airport.");
  if (f.origins.includes(f.destination)) return t("Destination can't be one of your departure airports.");
  if ((f.depart_from && !f.depart_to) || (!f.depart_from && f.depart_to))
    return t("Give both window dates, or leave both empty for a rolling window.");
  if (f.depart_from && f.depart_to && f.depart_from > f.depart_to) return t("The window ends before it starts.");
  const nmin = int(f.nights_min);
  const nmax = int(f.nights_max);
  if (nmin !== null && nmax !== null && nmin > nmax) return t("Shortest trip is longer than the longest.");
  const iv = int(f.check_interval_hours);
  if (iv !== null && iv < 3) return t("Check every 3 hours or less often.");
  for (const [label, v] of [[t("Adults"), f.adults], [t("Children"), f.children], [t("Infants"), f.infants_in_seat], [t("Lap infants"), f.infants_on_lap]] as const) {
    const n = int(v);
    if (n !== null && (n < 0 || n > 9 || Number.isNaN(n))) return t("{label} must be 0 to 9.", { label });
  }
  const b = num(f.budget_myr);
  if (b !== null && (Number.isNaN(b) || b <= 0)) return t("Budget must be more than zero.");
  const tp = num(f.target_price_myr);
  if (tp !== null && (Number.isNaN(tp) || tp <= 0)) return t("Target price must be more than zero.");
  return null;
}

/** Row for the watches table. Blank fields become NULL so they follow your defaults. */
export function rowFromForm(f: WatchFormState): Partial<Watch> {
  const oneWay = f.trip_type === "one_way";
  return {
    name: f.name.trim() || null,
    destination_type: "airport",
    destination: f.destination,
    origins: f.origins.length ? f.origins : null,
    trip_type: f.trip_type,
    depart_from: f.depart_from || null,
    depart_to: f.depart_to || null,
    trip_nights_min: oneWay ? null : int(f.nights_min),
    trip_nights_max: oneWay ? null : int(f.nights_max) ?? int(f.nights_min),
    adults: int(f.adults),
    children: int(f.children),
    infants_in_seat: int(f.infants_in_seat),
    infants_on_lap: int(f.infants_on_lap),
    cabin: opt(f.cabin),
    max_stops: opt(f.max_stops),
    baggage: opt(f.baggage),
    checked_bags: int(f.checked_bags),
    budget_myr: num(f.budget_myr),
    target_price_myr: num(f.target_price_myr),
    check_interval_hours: int(f.check_interval_hours),
    airlines_only: f.airlines_custom ? f.airlines_only : null,
    airlines_blocked: f.airlines_custom ? f.airlines_blocked : null,
  };
}

export interface MonthChoice {
  from: string;
  to: string;
  /** 1 to 12. */
  month: number;
  /** "Mar" */
  en: string;
}

/** The next months as one-tap departure windows. This month starts tomorrow,
 * and is left out when fewer than 5 days of it remain. */
export function monthChoices(count = 6, now: Date = new Date()): MonthChoice[] {
  const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
  const y = now.getFullYear();
  const m = now.getMonth();
  const out: MonthChoice[] = [];
  for (let i = 0; out.length < count; i++) {
    const last = new Date(Date.UTC(y, m + i + 1, 0)).getUTCDate();
    const first = i === 0 ? now.getDate() + 1 : 1;
    if (last - first < 4) continue;
    const at = new Date(Date.UTC(y, m + i, 1));
    out.push({
      from: iso(y, m + i, first),
      to: iso(y, m + i, last),
      month: at.getUTCMonth() + 1,
      en: at.toLocaleDateString("en", { month: "short", timeZone: "UTC" }),
    });
  }
  return out;
}
