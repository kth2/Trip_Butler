import { t, tn } from "../lib/i18n";
import { useEffect, useState } from "react";
import { must, supabase } from "../lib/supabase";
import { stayFromFlight, type TripFlight } from "../lib/stay";
import type { BestCurrent, HotelWatch, Preferences, Watch } from "../lib/types";
import { routeLabel } from "../lib/trip";
import { BottomBar, ErrorBox, Field, Section } from "./ui";

interface Form {
  city: string;
  checkin: string;
  checkout: string;
  adults: string;
  rooms: string;
  budget_night_myr: string;
  min_stars: string;
  min_rating: string;
  hotel_query: string;
  trip_watch_id: string;
  name: string;
  check_interval_hours: string;
  follow_flight: boolean;
}

const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));

/** City for an airport code, from the airports table ("NRT" -> "Narita", "BKK" -> "Bangkok"). */
export async function cityFor(code: string | null): Promise<string> {
  if (!code) return "";
  const { data } = await supabase().from("airports").select("municipality,name").eq("iata_code", code).maybeSingle();
  const row = data as { municipality: string | null; name: string } | null;
  return row?.municipality || "";
}

export function HotelForm({
  hotel,
  tripId,
  watches,
  best,
  flights = [],
  prefs,
  onSaved,
  onCancel,
}: {
  hotel?: HotelWatch;
  tripId?: string;
  watches: Watch[];
  best: BestCurrent[];
  flights?: TripFlight[];
  prefs: Preferences | null;
  onSaved: (id: string) => void;
  onCancel: () => void;
}) {
  const [f, setF] = useState<Form>(() => ({
    city: hotel?.city ?? "",
    checkin: hotel?.checkin ?? "",
    checkout: hotel?.checkout ?? "",
    adults: s(hotel?.adults),
    rooms: s(hotel?.rooms ?? 1),
    budget_night_myr: s(hotel?.budget_night_myr),
    min_stars: s(hotel?.min_stars),
    min_rating: s(hotel?.min_rating),
    hotel_query: hotel?.hotel_query ?? "",
    trip_watch_id: hotel?.trip_watch_id ?? tripId ?? "",
    name: hotel?.name ?? "",
    check_interval_hours: s(hotel?.check_interval_hours),
    follow_flight: hotel ? !!hotel.follow_flight : !!tripId,
  }));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));

  // A new hotel watch for a trip starts with that trip's city and best dates.
  useEffect(() => {
    if (hotel || !tripId) return;
    const w = watches.find((x) => x.id === tripId);
    const b = best.find((x) => x.watch_id === tripId);
    cityFor(w?.destination ?? null).then((city) =>
      setF((x) => ({
        ...x,
        city: x.city || city,
        checkin: x.checkin || b?.depart_date || w?.depart_from || "",
        checkout: x.checkout || b?.return_date || "",
        name: x.name || w?.name || "",
      })),
    );
  }, [hotel, tripId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Dates from the trip's flight (the booked one, else the cheapest fare now).
  const flight = f.trip_watch_id ? flights.find((x) => x.watch_id === f.trip_watch_id) : undefined;
  const fromFlight = f.follow_flight && flight && prefs ? stayFromFlight(flight, prefs) : null;
  useEffect(() => {
    if (!fromFlight) return;
    setF((x) => ({
      ...x,
      checkin: fromFlight.checkin,
      checkout: fromFlight.checkout ?? (x.checkout > fromFlight.checkin ? x.checkout : ""),
    }));
  }, [fromFlight?.checkin, fromFlight?.checkout]); // eslint-disable-line react-hooks/exhaustive-deps
  const defaultGuests = (prefs?.adults ?? 1) + (prefs?.children ?? 0);
  const nights =
    f.checkin && f.checkout ? Math.round((Date.parse(f.checkout) - Date.parse(f.checkin)) / 86400000) : null;

  const save = async () => {
    setError(null);
    if (f.city.trim().length < 2) return setError(t("Type the city or area to stay in."));
    if (!f.checkin || !f.checkout || nights === null || nights < 1) return setError(t("Pick a check-out date after check-in."));
    if (nights > 30) return setError(t("Stays up to 30 nights can be watched."));
    if (f.checkin <= new Date().toISOString().slice(0, 10)) return setError(t("Check-in must be in the future."));
    const num = (v: string) => (v.trim() === "" ? null : Number(v));
    const row = {
      city: f.city.trim(),
      checkin: f.checkin,
      checkout: f.checkout,
      adults: num(f.adults),
      rooms: num(f.rooms) ?? 1,
      budget_night_myr: num(f.budget_night_myr),
      min_stars: num(f.min_stars),
      min_rating: num(f.min_rating),
      hotel_query: f.hotel_query.trim() || null,
      trip_watch_id: f.trip_watch_id || null,
      name: f.name.trim() || null,
      check_interval_hours: num(f.check_interval_hours),
      follow_flight: f.follow_flight && !!f.trip_watch_id,
      dates_note: f.follow_flight && fromFlight ? fromFlight.notes.join(" ") : null,
      next_check_at: new Date().toISOString(),
    };
    setBusy(true);
    try {
      if (hotel) {
        must(await supabase().from("hotel_watches").update({ ...row, updated_at: new Date().toISOString() }).eq("id", hotel.id));
        onSaved(hotel.id);
      } else {
        const created = must(await supabase().from("hotel_watches").insert(row).select("id").single()) as { id: string };
        onSaved(created.id);
      }
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <Section title={hotel ? t("Edit hotel watch") : t("Watch hotel prices")} note={t("Prices come from Google Hotels for your exact dates and guests.")}>
        <Field label={t("City or area")}>
          <input className="input" placeholder={t("e.g. Bangkok, Shinjuku, Seoul")} value={f.city} onChange={(e) => set("city", e.target.value)} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("Check-in")}>
            <input className="input" type="date" value={f.checkin} disabled={!!fromFlight} onChange={(e) => set("checkin", e.target.value)} />
          </Field>
          <Field label={t("Check-out")} hint={nights && nights > 0 ? tn(nights, "{n} night", "{n} nights") : undefined}>
            <input
              className="input"
              type="date"
              value={f.checkout}
              disabled={!!fromFlight?.checkout}
              onChange={(e) => set("checkout", e.target.value)}
            />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("Guests")}>
            <input
              className="input"
              inputMode="numeric"
              placeholder={String(defaultGuests)}
              value={f.adults}
              onChange={(e) => set("adults", e.target.value.replace(/\D/g, ""))}
            />
          </Field>
          <Field label={t("Most per night (RM)")} hint={t("Only a Buy within this sends an alert.")}>
            <input
              className="input"
              inputMode="decimal"
              placeholder={t("flexible")}
              value={f.budget_night_myr}
              onChange={(e) => set("budget_night_myr", e.target.value.replace(/[^\d.]/g, ""))}
            />
          </Field>
          <Field label={t("Stars")}>
            <select className="input" value={f.min_stars} onChange={(e) => set("min_stars", e.target.value)}>
              <option value="">{t("Any")}</option>
              <option value="3">{t("3 stars and up")}</option>
              <option value="4">{t("4 stars and up")}</option>
              <option value="5">{t("5 stars")}</option>
            </select>
          </Field>
          <Field label={t("Guest rating")}>
            <select className="input" value={f.min_rating} onChange={(e) => set("min_rating", e.target.value)}>
              <option value="">{t("Any")}</option>
              <option value="3.5">{t("{n} and up", { n: "3.5" })}</option>
              <option value="4">{t("{n} and up", { n: "4.0" })}</option>
              <option value="4.5">{t("{n} and up", { n: "4.5" })}</option>
            </select>
          </Field>
        </div>
        <Field label={t("One hotel only (optional)")} hint={t("Type part of its name to follow that hotel's price instead of the cheapest.")}>
          <input className="input" placeholder={t("e.g. Centara")} value={f.hotel_query} onChange={(e) => set("hotel_query", e.target.value)} />
        </Field>
        <Field label={t("Part of a trip")}>
          <select className="input" value={f.trip_watch_id} onChange={(e) => set("trip_watch_id", e.target.value)}>
            <option value="">{t("Not linked to a flight")}</option>
            {watches.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name ? `${w.name} · ` : ""}
                {routeLabel(w, prefs)}
              </option>
            ))}
          </select>
        </Field>
        {f.trip_watch_id && (
          <div className="rounded-xl bg-slate-50 p-3 text-sm dark:bg-slate-950">
            <label className="flex items-center gap-3 font-medium">
              <input type="checkbox" checked={f.follow_flight} onChange={(e) => set("follow_flight", e.target.checked)} />
              {t("Match the dates to my flight")}
            </label>
            {f.follow_flight && (
              <div className="mt-2 space-y-1">
                {!flight ? (
                  <p className="hint">{t("The dates follow the flight once the route has a price. Until then, pick dates above.")}</p>
                ) : fromFlight ? (
                  <>
                    {fromFlight.notes.map((n, i) => (
                      <p key={i}>{n}</p>
                    ))}
                    <p className="hint">
                      {flight.booked
                        ? t("From the flight you booked.")
                        : t("From the cheapest fare right now, so the dates move if a cheaper fare is on other days. Mark the flight as booked to fix them.")}{" "}
                      {t("Check-in, check-out and airport times are in Settings.")}
                    </p>
                  </>
                ) : null}
              </div>
            )}
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("Name (optional)")}>
            <input className="input" placeholder={t("e.g. Tokyo sakura")} value={f.name} onChange={(e) => set("name", e.target.value)} />
          </Field>
          <Field label={t("Check prices")}>
            <select className="input" value={f.check_interval_hours} onChange={(e) => set("check_interval_hours", e.target.value)}>
              <option value="">
                {t("My default")}
                {prefs ? ` ${t("(every {n} h)", { n: prefs.check_interval_hours })}` : ""}
              </option>
              <option value="6">{t("Every 6 hours")}</option>
              <option value="12">{t("Every 12 hours")}</option>
              <option value="24">{t("Daily")}</option>
            </select>
          </Field>
        </div>
      </Section>
      <ErrorBox error={error} />
      <BottomBar>
        <div className="grid grid-cols-[1fr_2fr] gap-2">
        <button className="btn-ghost" onClick={onCancel} disabled={busy}>
          {t("Cancel")}
        </button>
        <button className="btn-primary" onClick={save} disabled={busy}>
          {busy ? t("Saving…") : hotel ? t("Save") : t("Start watching")}
        </button>
        </div>
      </BottomBar>
    </div>
  );
}
