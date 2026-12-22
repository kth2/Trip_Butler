import { day, tripDates } from "./format";
import { t, tn } from "./i18n";
import { cityOf, placeName } from "./names";
import type { BestCurrent, HotelWatch, Preferences, TripFlight, TripPlan, Watch } from "./types";

/** Who a route's prices are for: its own traveller counts, or the Settings defaults. */
export function group(w: Watch, prefs: Preferences | null) {
  const n = (v: number | null | undefined, d: number | undefined) => v ?? d ?? 0;
  const adults = n(w.adults, prefs?.adults ?? 1);
  const children = n(w.children, prefs?.children);
  const seat = n(w.infants_in_seat, prefs?.infants_in_seat);
  const lap = n(w.infants_on_lap, prefs?.infants_on_lap);
  const people = adults + children + seat + lap;
  // Lap infants pay a small fee, so a per-seat share would mislead.
  const seats = lap ? null : adults + children + seat;
  return { people, seats, label: tn(people, "{n} traveller", "{n} travellers") };
}

export function routeLabel(w: Watch, prefs: Preferences | null): string {
  const origins = w.origins?.length ? w.origins : prefs?.default_origins ?? [];
  return `${origins.join("/") || "?"} → ${w.destination ?? "?"}`;
}

/** What to call a trip: where it goes, or the code while the name isn't known. */
export function tripTitle(w: Watch): string {
  return cityOf(w.destination) ?? w.name ?? w.destination ?? "?";
}

/** The days you travel: the booked flight, else the best fare's, else the window being watched. */
export function tripWhen(w: Watch, best: BestCurrent | undefined, flight: TripFlight | undefined): string {
  if (w.booked_at && flight?.booked) return tripDates(flight.depart_date, flight.return_date);
  if (best) return tripDates(best.depart_date, best.return_date);
  if (w.depart_from) return t("{from} to {to}", { from: day(w.depart_from), to: day(w.depart_to) });
  return t("Any dates");
}

/** Whole days from today (on this phone) to a calendar date. */
export function daysUntil(iso: string, now: Date = new Date()): number {
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) - today) / 86400000);
}

/** "In 20 days" for a trip that is booked; null once it has begun or when the date isn't known. */
export function countdown(iso: string | null | undefined, now: Date = new Date()): string | null {
  if (!iso) return null;
  const n = daysUntil(iso, now);
  if (n < 0) return null;
  if (n === 0) return t("Today!");
  return n === 1 ? t("Tomorrow") : t("{n} days to go", { n });
}

export function greeting(now: Date = new Date()): string {
  const h = now.getHours();
  if (h < 5) return t("Still up?");
  if (h < 12) return t("Good morning");
  if (h < 18) return t("Good afternoon");
  return t("Good evening");
}

/** The city of a hotel watch or plan in the app's language, when its trip or saved airport names tell. */
export function cityLabel(city: string, trip?: Watch | null): string {
  return (trip && cityOf(trip.destination)) || placeName({ name: city });
}

export function hotelsOf(w: Watch, hotels: HotelWatch[]): HotelWatch[] {
  return hotels.filter((h) => h.trip_watch_id === w.id);
}

export function planOf(w: Watch, plans: TripPlan[]): TripPlan | undefined {
  return plans.find((p) => p.trip_watch_id === w.id);
}
