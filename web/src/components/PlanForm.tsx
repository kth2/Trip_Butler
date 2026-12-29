import { t, tn } from "../lib/i18n";
import { useEffect, useState } from "react";
import { nameKey } from "../lib/booking";
import { gatherPlaces } from "../lib/guidebook";
import { cityGuide, datesBetween, geocode, KINDS, pointFromText, rearrangeKeeping, STYLE_KEYS, STYLES, type Place, type PlanDay, type Point, type Style } from "../lib/planner";
import { capacityFromWindows, dayWindows, planDatesFromFlight, type TripFlight } from "../lib/stay";
import { must, supabase } from "../lib/supabase";
import type { BestCurrent, HotelBest, HotelProfile, HotelWatch, Preferences, TripPlan, Watch } from "../lib/types";
import { cityFor } from "./HotelForm";
import { PlanMap } from "./PlanMap";
import { saveProfile } from "./HotelLinks";
import { routeLabel } from "../lib/trip";
import { askConfirm } from "./Sheet";
import { BottomBar, Chip, ErrorBox, ButtonGroup, Field, Section } from "./ui";

const CENTRE = "__centre__";
const OTHER = "__other__";

interface Form {
  name: string;
  city: string;
  start_date: string;
  end_date: string;
  base: string; // a hotel name, CENTRE or OTHER
  other: string; // typed hotel name or a pasted map link
  trip_watch_id: string;
  hotel_watch_id: string;
  stops_per_day: string;
  radius_km: string;
  kinds: string[] | null; // null = Settings
  style: Style;
}

/** Build a plan: find the base on the map, the places around it, a short guide, then spread places over the days. */
export async function buildPlan(
  f: { city: string; start_date: string; end_date: string; base_name: string | null; base_point: Point | null },
  perDay: number,
  radiusKm: number,
  kinds: string[],
  progress: (msg: string) => void,
  flight?: TripFlight,
  prefs?: Preferences | null,
  style: Style = "classic",
  old: { places: Place[]; days: PlanDay[] } = { places: [], days: [] },
): Promise<Partial<TripPlan> & { note: string | null }> {
  let base = f.base_point;
  let baseName = f.base_name;
  let note: string | null = null;
  if (!base && baseName) {
    progress(t("Finding {place} on the map…", { place: baseName }));
    const g = await geocode(`${baseName}, ${f.city}`).catch(() => null);
    if (g) base = g;
    else
      note = t(
        "Couldn't find \"{place}\" on the map, so days start from the centre of {city}. Edit the plan and paste a Google Maps link of the hotel to fix this.",
        { place: baseName, city: f.city },
      );
  }
  if (!base) {
    progress(t("Finding {place} on the map…", { place: f.city }));
    const g = await geocode(f.city);
    if (!g) throw new Error(t("Couldn't find \"{city}\" on the map. Try the city's English name.", { city: f.city }));
    base = g;
    if (!baseName || note) baseName = t("{city} centre", { city: f.city });
  }
  const found = await gatherPlaces(f.city, base, radiusKm, kinds, progress);
  if (found.note) note = note ? `${note} ${found.note}` : found.note;
  progress(t("Getting a short guide…"));
  const guide = await cityGuide(f.city).catch(() => null);
  const dates = datesBetween(f.start_date, f.end_date);
  return {
    base_name: baseName,
    base_lat: base.lat,
    base_lon: base.lon,
    guide,
    style,
    ...rearrangeKeeping(base, found.places, old, dates, perDay, flight && prefs ? capacityFromWindows(dayWindows(dates, flight, prefs), perDay, prefs) : undefined, style),
    note,
  };
}

export function PlanForm({
  plan,
  tripId,
  hotelId,
  watches,
  best,
  hotels,
  hotelBest,
  profiles,
  flights = [],
  prefs,
  onSaved,
  onCancel,
}: {
  plan?: TripPlan;
  tripId?: string;
  hotelId?: string;
  watches: Watch[];
  best: BestCurrent[];
  hotels: HotelWatch[];
  hotelBest: HotelBest[];
  profiles: HotelProfile[];
  flights?: TripFlight[];
  prefs: Preferences | null;
  onSaved: (id: string, note: string | null) => void;
  onCancel: () => void;
}) {
  const [f, setF] = useState<Form>(() => ({
    name: plan?.name ?? "",
    city: plan?.city ?? "",
    start_date: plan?.start_date ?? "",
    end_date: plan?.end_date ?? "",
    base: plan ? (plan.base_name && !plan.base_name.endsWith(" centre") ? plan.base_name : CENTRE) : CENTRE,
    other: "",
    trip_watch_id: plan?.trip_watch_id ?? tripId ?? "",
    hotel_watch_id: plan?.hotel_watch_id ?? hotelId ?? "",
    stops_per_day: plan?.stops_per_day ? String(plan.stops_per_day) : "",
    radius_km: plan?.radius_km ? String(plan.radius_km) : "",
    kinds: plan?.kinds ?? null,
    style: plan?.style ?? "classic",
  }));
  const [error, setError] = useState<string | null>(null);
  // Show where the typed city is on the map, so the right one is planned.
  const [spot, setSpot] = useState<(Point & { label: string }) | null>(null);
  const [spotError, setSpotError] = useState<string | null>(null);
  useEffect(() => {
    const q = f.city.trim();
    setSpotError(null);
    if (q.length < 2) return setSpot(null);
    const timer = setTimeout(() => {
      geocode(q)
        .then((g) => {
          setSpot(g);
          if (!g) setSpotError(t("Couldn't find \"{city}\" on the map. Try the city's English name.", { city: q }));
        })
        .catch(() => setSpot(null));
    }, 700);
    return () => clearTimeout(timer);
  }, [f.city]);
  const [busy, setBusy] = useState<string | null>(null);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));

  const hotelName = (h: HotelWatch) => hotelBest.find((b) => b.hotel_watch_id === h.id && h.hotel_query)?.hotel_name ?? h.hotel_query;

  // Start from the hotel or trip this plan was opened from.
  useEffect(() => {
    if (plan) return;
    const h = hotels.find((x) => x.id === hotelId);
    if (h) {
      const name = hotelName(h) ?? hotelBest.find((b) => b.hotel_watch_id === h.id)?.hotel_name ?? null;
      setF((x) => ({
        ...x,
        city: h.city,
        start_date: h.checkin,
        end_date: h.checkout,
        base: name ?? CENTRE,
        trip_watch_id: x.trip_watch_id || h.trip_watch_id || "",
        name: h.name ?? "",
      }));
      return;
    }
    const w = watches.find((x) => x.id === tripId);
    if (!w) return;
    const b = best.find((x) => x.watch_id === tripId);
    const tripHotels = hotels.filter((x) => x.trip_watch_id === tripId);
    const stay = tripHotels.find((x) => x.booked_at) ?? tripHotels[0];
    cityFor(w.destination).then((city) =>
      setF((x) => ({
        ...x,
        city: x.city || stay?.city || city,
        start_date: x.start_date || stay?.checkin || b?.depart_date || w.depart_from || "",
        end_date: x.end_date || stay?.checkout || b?.return_date || b?.depart_date || "",
        hotel_watch_id: x.hotel_watch_id || stay?.id || "",
        base: stay ? (hotelName(stay) ?? hotelBest.find((hb) => hb.hotel_watch_id === stay.id)?.hotel_name ?? CENTRE) : CENTRE,
        name: x.name || w.name || "",
      })),
    );
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // With a flight, the plan runs from the day you land to the day you leave for the airport.
  const flight = f.trip_watch_id ? flights.find((x) => x.watch_id === f.trip_watch_id) : undefined;
  useEffect(() => {
    if (plan || !flight || !prefs) return;
    const d = planDatesFromFlight(flight, prefs);
    if (d) setF((x) => ({ ...x, start_date: d.start, end_date: d.end ?? x.end_date }));
  }, [flight?.observation_id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Hotels to start from: followed or best ones from your watches, and your shortlist, for this city.
  const city = f.city.trim().toLowerCase();
  const options = Array.from(
    new Set(
      [
        ...hotels
          .filter((h) => !city || h.city.toLowerCase() === city)
          .map((h) => hotelName(h) ?? hotelBest.find((b) => b.hotel_watch_id === h.id)?.hotel_name),
        ...profiles.filter((p) => p.shortlisted && (!city || (p.city ?? "").toLowerCase() === city)).map((p) => p.hotel_name),
        f.base !== CENTRE && f.base !== OTHER ? f.base : null,
      ].filter(Boolean) as string[],
    ),
  );

  const perDay = Number(f.stops_per_day) || prefs?.plan_stops_per_day || 4;
  const radius = Number(f.radius_km) || prefs?.plan_radius_km || 8;
  const kinds = f.kinds ?? prefs?.plan_kinds ?? ["sights", "museums", "viewpoints", "parks", "markets", "temples"];

  const save = async () => {
    setError(null);
    if (f.city.trim().length < 2) return setError(t("Type the city or area."));
    if (!f.start_date || !f.end_date || f.end_date < f.start_date) return setError(t("Pick the first and last day, last on or after first."));
    if (datesBetween(f.start_date, f.end_date).length > 31) return setError(t("Plans can be up to 31 days."));
    if (!kinds.length) return setError(t("Pick at least one kind of place."));
    const typed = f.base === OTHER ? f.other.trim() : "";
    const point = typed ? pointFromText(typed) : null;
    const baseName = f.base === CENTRE ? null : f.base === OTHER ? (point ? t("Your hotel") : typed || null) : f.base;
    const profile = baseName ? profiles.find((p) => p.name_key === nameKey(baseName)) : undefined;
    const basePoint = point ?? (profile?.lat !== null && profile?.lat !== undefined && profile.lon !== null ? { lat: profile.lat, lon: profile.lon } : null);
    const row = {
      name: f.name.trim() || null,
      city: f.city.trim(),
      start_date: f.start_date,
      end_date: f.end_date,
      trip_watch_id: f.trip_watch_id || null,
      hotel_watch_id: f.hotel_watch_id || null,
      stops_per_day: f.stops_per_day ? Number(f.stops_per_day) : null,
      radius_km: f.radius_km ? Number(f.radius_km) : null,
      kinds: f.kinds,
      style: f.style,
      updated_at: new Date().toISOString(),
    };
    const unchanged =
      plan &&
      plan.city === row.city &&
      plan.start_date === row.start_date &&
      plan.end_date === row.end_date &&
      (plan.stops_per_day ?? null) === row.stops_per_day &&
      (plan.radius_km ?? null) === row.radius_km &&
      JSON.stringify(plan.kinds ?? null) === JSON.stringify(row.kinds) &&
      f.base !== OTHER &&
      (f.base === CENTRE ? !plan.base_name || plan.base_name.endsWith(" centre") : plan.base_name === f.base);
    if (plan && !unchanged && !(await askConfirm({ title: t("Find places again?"), body: t("The days are arranged from scratch. Places you searched for and added stay, unless you change the city. Other changes are replaced."), yes: t("Go ahead") }))) return;
    setBusy(t("Saving…"));
    try {
      if (plan && unchanged) {
        // Only the style changed: arrange the same places again.
        const restyle =
          (plan.style ?? "classic") !== f.style && plan.base_lat !== null && plan.base_lon !== null
            ? rearrangeKeeping(
                { lat: plan.base_lat, lon: plan.base_lon },
                plan.places ?? [],
                { places: plan.places ?? [], days: plan.days ?? [] },
                datesBetween(plan.start_date, plan.end_date),
                perDay,
                flight && prefs ? capacityFromWindows(dayWindows(datesBetween(plan.start_date, plan.end_date), flight, prefs), perDay, prefs) : undefined,
                f.style,
              )
            : null;
        if (restyle && !(await askConfirm({ title: t("Arrange the days in this style?"), body: t("Places you searched for and added stay. Other changes to the days are replaced."), yes: t("Rearrange") }))) {
          setBusy(null);
          return;
        }
        must(await supabase().from("trip_plans").update({ ...row, ...(restyle ?? {}) }).eq("id", plan.id));
        onSaved(plan.id, null);
        return;
      }
      const built = await buildPlan(
        { city: row.city, start_date: row.start_date, end_date: row.end_date, base_name: baseName, base_point: basePoint },
        perDay,
        radius,
        kinds,
        setBusy,
        flight,
        prefs,
        f.style,
        // Places you added belong to the city; in another one they'd be out of the way.
        plan && plan.city === row.city ? { places: plan.places ?? [], days: plan.days ?? [] } : undefined,
      );
      const { note, ...fields } = built;
      // Remember where the hotel is, so the next plan doesn't look it up again.
      if (baseName && baseName !== t("Your hotel") && !note && fields.base_lat !== undefined && !profile?.lat) {
        await saveProfile(baseName, row.city, { lat: fields.base_lat, lon: fields.base_lon }).catch(() => undefined);
      }
      setBusy(t("Saving…"));
      let id = plan?.id;
      if (plan) must(await supabase().from("trip_plans").update({ ...row, ...fields }).eq("id", plan.id));
      else id = (must(await supabase().from("trip_plans").insert({ ...row, ...fields }).select("id").single()) as { id: string }).id;
      onSaved(id!, note);
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      <Section
        title={plan ? t("Edit plan") : t("Plan the days")}
        note={t("Must-sees and day trips come from the Wikivoyage guide, places nearby from OpenStreetMap and Wikipedia, best known first. Days are grouped by area. You can change everything after.")}
      >
        <Field label={t("City or area")} hint={spot ? t("On the map: {place}", { place: spot.label }) : spotError ?? undefined}>
          <input className="input" placeholder={t("e.g. Taichung")} value={f.city} onChange={(e) => set("city", e.target.value)} />
        </Field>
        {spot && <PlanMap base={spot} baseLabel={spot.label} height={160} />}
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("First day")}>
            <input className="input" type="date" value={f.start_date} onChange={(e) => set("start_date", e.target.value)} />
          </Field>
          <Field
            label={t("Last day")}
            hint={f.start_date && f.end_date && f.end_date >= f.start_date ? tn(datesBetween(f.start_date, f.end_date).length, "{n} day", "{n} days") : undefined}
          >
            <input className="input" type="date" value={f.end_date} onChange={(e) => set("end_date", e.target.value)} />
          </Field>
        </div>
        {flight && (
          <p className="hint -mt-2">
            {flight.booked
              ? t("Arrival and departure days only get the hours left after landing and before leaving for the airport (your booked flight).")
              : t("Arrival and departure days only get the hours left after landing and before leaving for the airport (the cheapest fare now).")}
          </p>
        )}
        <Field label={t("Start each day from")} hint={t("Your hotel, so the nearest places come first.")}>
          <select className="input" value={f.base} onChange={(e) => set("base", e.target.value)}>
            <option value={CENTRE}>{t("The city centre")}</option>
            {options.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
            <option value={OTHER}>{t("Another hotel or a map link…")}</option>
          </select>
        </Field>
        {f.base === OTHER && (
          <Field label={t("Hotel name or Google Maps link")} hint={t("A pasted map link is the most exact.")}>
            <input className="input" placeholder={t("e.g. Star Hostel Taichung Parklane")} value={f.other} onChange={(e) => set("other", e.target.value)} />
          </Field>
        )}
      </Section>
      <Section title={t("How you like to travel")}>
        <ButtonGroup label={t("Style")} hint={t(STYLES[f.style].note)}>
          <div className="flex flex-wrap gap-2">
            {STYLE_KEYS.map((k) => (
              <Chip key={k} on={f.style === k} onClick={() => set("style", k)}>
                {t(STYLES[k].label)}
              </Chip>
            ))}
          </div>
        </ButtonGroup>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("Places a day")} hint={t("Arrival and departure days get half.")}>
            <select className="input" value={f.stops_per_day} onChange={(e) => set("stops_per_day", e.target.value)}>
              <option value="">{t("My default ({n})", { n: prefs?.plan_stops_per_day ?? 4 })}</option>
              {[2, 3, 4, 5, 6, 8].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("How far to look")} hint={t("Places over 20 km away become whole-day trips. The guide's must-sees and day trips up to 150 km are always added.")}>
            <select className="input" value={f.radius_km} onChange={(e) => set("radius_km", e.target.value)}>
              <option value="">{t("My default ({n})", { n: `${prefs?.plan_radius_km ?? 8} km` })}</option>
              {[3, 5, 8, 12, 20, 35, 50, 80, 150].map((n) => (
                <option key={n} value={n}>
                  {n} km
                </option>
              ))}
            </select>
          </Field>
        </div>
        <ButtonGroup label={t("Kinds of places")} hint={f.kinds ? undefined : t("Following Settings. Tap to choose for this plan.")}>
          <div className="flex flex-wrap gap-2">
            {Object.entries(KINDS).map(([k, v]) => {
              const on = kinds.includes(k);
              return (
                <Chip key={k} on={on} onClick={() => set("kinds", on ? kinds.filter((x) => x !== k) : [...kinds, k])}>
                  {t(v.label)}
                </Chip>
              );
            })}
          </div>
        </ButtonGroup>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("Name (optional)")}>
            <input className="input" placeholder={t("e.g. Taichung in March")} value={f.name} onChange={(e) => set("name", e.target.value)} />
          </Field>
          <Field label={t("Part of a trip")}>
            <select className="input" value={f.trip_watch_id} onChange={(e) => set("trip_watch_id", e.target.value)}>
              <option value="">{t("Not linked")}</option>
              {watches.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name ? `${w.name} · ` : ""}
                  {routeLabel(w, prefs)}
                </option>
              ))}
            </select>
          </Field>
        </div>
      </Section>
      <ErrorBox error={error} />
      {busy && <p className="hint text-center">{busy}</p>}
      <BottomBar>
        <div className="grid grid-cols-[1fr_2fr] gap-2">
        <button className="btn-ghost" onClick={onCancel} disabled={!!busy}>
          {t("Cancel")}
        </button>
        <button className="btn-primary" onClick={save} disabled={!!busy}>
          {busy ? t("Working…") : plan ? t("Save") : t("Make the plan")}
        </button>
        </div>
      </BottomBar>
    </div>
  );
}
