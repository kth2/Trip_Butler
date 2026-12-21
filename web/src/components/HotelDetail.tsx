import { getLang, t, tn } from "../lib/i18n";
import { hotelChineseName, placeName } from "../lib/names";
import { reasonText } from "../lib/reasons";
import { useEffect, useState } from "react";
import { nameKey } from "../lib/booking";
import { day, money } from "../lib/format";
import { must, supabase } from "../lib/supabase";
import type { HotelBest, HotelDaily, HotelObservation, HotelProfile, HotelWatch, Preferences, Watch } from "../lib/types";
import { findProfile, HotelLinks } from "./HotelLinks";
import { HotelQuotes } from "./HotelQuotes";
import { PriceChart } from "./PriceChart";
import { routeLabel } from "./Radar";
import { ErrorBox, Section, Spinner, VerdictBadge } from "./ui";

export function hotelLabel(h: HotelWatch): string {
  return h.hotel_query ? `${h.hotel_query} · ${h.city}` : t("Hotels in {city}", { city: h.city });
}

export function stayDates(h: { checkin: string; checkout: string }): string {
  const n = Math.round((Date.parse(h.checkout) - Date.parse(h.checkin)) / 86400000);
  return `${day(h.checkin, false)} – ${day(h.checkout)} · ${tn(n, "{n} night", "{n} nights")}`;
}

/** "RM1,075 (US$239)" when the quote was in another currency. */
export function hotelPrice(myr: number | null | undefined, quoted: number, currency: string): string {
  if (currency === "MYR" || myr === null || myr === undefined) return money(quoted, currency);
  return money(myr);
}

export function HotelDetail({
  hotel,
  best,
  trip,
  prefs,
  profiles,
  onEdit,
  onChanged,
  onDeleted,
}: {
  hotel: HotelWatch;
  best: HotelBest | undefined;
  trip: Watch | undefined;
  prefs: Preferences | null;
  profiles: HotelProfile[];
  onEdit: () => void;
  onChanged: () => void;
  onDeleted: () => void;
}) {
  const [daily, setDaily] = useState<HotelDaily[] | null>(null);
  const [list, setList] = useState<HotelObservation[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // In Chinese, the cheapest hotel's Chinese name from OpenStreetMap, when it has one.
  const [bestZh, setBestZh] = useState<string | null>(null);
  const lang = getLang();
  useEffect(() => {
    setBestZh(null);
    if (lang === "en" || !best?.hotel_name) return;
    let live = true;
    hotelChineseName(best.hotel_name, hotel.city)
      .then((zh) => live && setBestZh(zh ? placeName({ name: best.hotel_name, name_zh: zh }) : null))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [lang, best?.hotel_name, hotel.city]);
  const [openRow, setOpenRow] = useState<number | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const d = must(
          await supabase().from("hotel_price_daily").select("*").eq("hotel_watch_id", hotel.id).order("day_myt"),
        ) as HotelDaily[];
        const recent = must(
          await supabase()
            .from("hotel_observations")
            .select("id,observed_at,hotel_name,stars,rating,reviews,price_nightly,price_total,currency,deal,page_url,rank_in_search")
            .eq("hotel_watch_id", hotel.id)
            .order("observed_at", { ascending: false })
            .limit(40),
        ) as HotelObservation[];
        const last = recent[0]?.observed_at;
        if (live) {
          setDaily(d);
          setList(recent.filter((o) => o.observed_at === last).sort((a, b) => a.price_total - b.price_total));
        }
      } catch (e) {
        if (live) setError((e as Error).message);
      }
    })();
    return () => {
      live = false;
    };
  }, [hotel.id, hotel.last_checked_at]);

  const update = async (fields: Partial<HotelWatch>) => {
    setBusy(true);
    setError(null);
    try {
      must(await supabase().from("hotel_watches").update(fields).eq("id", hotel.id));
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!confirm(t("Stop watching this hotel? Prices already collected are deleted with it."))) return;
    setBusy(true);
    try {
      must(await supabase().from("hotel_watches").delete().eq("id", hotel.id));
      onDeleted();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  const markBooked = async () => {
    const guess = best?.total_myr ? String(Math.round(best.total_myr)) : "";
    const paid = prompt(t("Booked! What did you pay in RM for the stay? (optional)"), guess);
    if (paid === null) return;
    const n = Number(paid.replace(/[^\d.]/g, ""));
    await update({ active: false, booked_at: new Date().toISOString(), booked_price: paid.trim() && n > 0 ? n : null });
  };

  const guests = hotel.adults ?? (prefs ? prefs.adults + prefs.children : 1);
  const stayFor = (name: string | null) => ({
    hotel: name,
    city: hotel.city,
    checkin: hotel.checkin,
    checkout: hotel.checkout,
    adults: guests,
    rooms: hotel.rooms,
  });

  /** Start a watch for one hotel from the list, same dates and trip. */
  const follow = async (name: string) => {
    setBusy(true);
    setError(null);
    try {
      const row = {
        city: hotel.city,
        checkin: hotel.checkin,
        checkout: hotel.checkout,
        adults: hotel.adults,
        rooms: hotel.rooms,
        hotel_query: name,
        trip_watch_id: hotel.trip_watch_id,
        name: hotel.name,
        check_interval_hours: hotel.check_interval_hours,
        budget_night_myr: hotel.budget_night_myr,
        next_check_at: new Date().toISOString(),
      };
      const created = must(await supabase().from("hotel_watches").insert(row).select("id").single()) as { id: string };
      onChanged();
      window.location.hash = `/hotel/${created.id}`;
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // Rate used for the best one, to show the rest of the list in RM too.
  const rate = best?.total_myr && best.price_total ? Number(best.total_myr) / Number(best.price_total) : null;
  const inMyr = (o: { price_total: number; currency: string }) =>
    o.currency === "MYR" ? Number(o.price_total) : rate && best && o.currency === best.currency ? Number(o.price_total) * rate : null;
  const chart = (daily ?? []).map((d) => ({
    watch_id: d.hotel_watch_id,
    day_myt: d.day_myt,
    min_price: Number(d.min_total_myr),
    currency: "MYR",
    fares: d.checks,
  }));
  /** Google's cheapest price in RM for one hotel from the last check, for comparing your own prices. */
  const googleFor = (name: string) => {
    const k = nameKey(name);
    if (best && nameKey(best.hotel_name) === k) return { seller: best.seller_name, total_myr: best.total_myr };
    const o = list.find((x) => nameKey(x.hotel_name) === k);
    return o ? { seller: null, total_myr: inMyr(o) } : null;
  };
  const focusName = best?.hotel_name ?? hotel.hotel_query ?? null;
  const officialSeller = best?.sellers?.find((x) => x.is_hotel);
  const quoteNames = Array.from(new Set([...(hotel.hotel_query ? [best?.hotel_name ?? hotel.hotel_query] : []), ...list.map((o) => o.hotel_name)])).filter(Boolean) as string[];
  const budgetStay = hotel.budget_night_myr && best ? Number(hotel.budget_night_myr) * best.nights : null;

  return (
    <div className="space-y-3">
      <div className="card">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-xl font-bold">{hotelLabel(hotel)}</h1>
            <p className="hint">
              {hotel.name ? `${hotel.name} · ` : ""}
              {stayDates(hotel)}
            </p>
            {trip && (
              <a className="hint underline" href={`#/watch/${trip.id}`}>
                {t("Trip flight:")} {routeLabel(trip, prefs)}
              </a>
            )}
            {hotel.follow_flight && (
              <p className="mt-1 text-sm">
                <span className="font-medium">{t("Dates follow your flight.")}</span> {hotel.dates_note ?? ""}
              </p>
            )}
          </div>
          {best && <VerdictBadge verdict={best.verdict} confidence={best.confidence} />}
        </div>

        {best ? (
          <div className="mt-4">
            <div className="text-3xl font-bold">{hotelPrice(best.total_myr, best.price_total, best.currency)}</div>
            <div className="hint">
              {t("for the stay")}
              {best.nightly_myr ? ` · ${t("{price} a night", { price: money(best.nightly_myr) })}` : ""}
              {best.currency !== "MYR" && ` · ${t("quoted {price}", { price: money(best.price_total, best.currency) })}`}
            </div>
            <div className="mt-1 font-medium">
              {bestZh ?? best.hotel_name}
              <span className="hint font-normal">
                {bestZh ? ` · ${best.hotel_name}` : ""}
                {best.stars ? ` · ${best.stars}★` : ""}
                {best.rating ? ` · ${tn(best.reviews ?? 0, "{rating} ({n} review)", "{rating} ({n} reviews)", { rating: best.rating })}` : ""}
              </span>
            </div>
            {best.deal && <p className="mt-1 text-sm text-emerald-700 dark:text-emerald-400">{t("Google: {deal}", { deal: best.deal })}</p>}
            {best.reasons && best.reasons.length > 0 && (
              <ul className="mt-3 space-y-1 rounded-xl bg-slate-50 p-3 text-sm dark:bg-slate-950">
                {best.reasons.map((r, i) => (
                  <li key={i}>• {reasonText(r)}</li>
                ))}
              </ul>
            )}
            {best.seller_name && (
              <div className="mt-3 rounded-xl bg-slate-50 p-3 text-sm dark:bg-slate-950">
                {t("Cheapest seller:")} <span className="font-semibold">{best.seller_name}</span>
                {best.seller_price !== null && ` · ${t("{price} total", { price: money(best.seller_price, best.currency) })}`}
                {(best.sellers ?? []).length > 1 && (
                  <div className="hint mt-1">
                    {t("Also:")}{" "}
                    {(best.sellers ?? [])
                      .slice(1, 4)
                      .map((x) => `${x.name} ${money(x.price, x.currency ?? best.currency)}`)
                      .join(" · ")}
                  </div>
                )}
              </div>
            )}
            <div className="mt-3 space-y-2">
              {best.seller_url && best.seller_name && (
                <a className="btn-primary w-full" href={best.seller_url} target="_blank" rel="noreferrer">
                  {t("Book with {seller}", { seller: best.seller_name })}
                </a>
              )}
              {best.page_url && (
                <a className={best.seller_url ? "btn-ghost w-full" : "btn-primary w-full"} href={best.page_url} target="_blank" rel="noreferrer">
                  {t("Compare all prices on Google Hotels")}
                </a>
              )}
            </div>
          </div>
        ) : (
          <p className="hint mt-3">
            {hotel.last_checked_at ? t("No price yet.") : t("Prices appear after the next check (usually within the hour).")}
          </p>
        )}
        {hotel.booked_at && (
          <p className="mt-3 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">
            {hotel.booked_price
              ? t("Booked on {day} for {price}. Checks are stopped.", { day: day(hotel.booked_at.slice(0, 10)), price: money(hotel.booked_price) })
              : t("Booked on {day}. Checks are stopped.", { day: day(hotel.booked_at.slice(0, 10)) })}
          </p>
        )}
        {hotel.last_error && hotel.last_status !== "ok" && (
          <p className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">{hotel.last_error}</p>
        )}
      </div>

      <Section
        title={focusName ? t("Book or compare elsewhere") : t("Search booking sites")}
        note={
          focusName
            ? tn(guests, "{hotel}, your dates and {n} guest, already filled in.", "{hotel}, your dates and {n} guests, already filled in.", { hotel: focusName })
            : t("Hotels in {city} for your dates.", { city: hotel.city })
        }
      >
        <HotelLinks
          key={focusName ?? "city"}
          stay={stayFor(focusName)}
          prefs={prefs}
          profile={findProfile(profiles, focusName)}
          officialFromGoogle={officialSeller ? { url: officialSeller.url, price: money(officialSeller.price, officialSeller.currency ?? best?.currency) } : null}
          onChanged={onChanged}
        />
      </Section>

      <HotelQuotes hotel={hotel} hotelNames={quoteNames} google={googleFor} />

      <Section title={t("Cheapest stay per day")} note={t("Lowest matching total for your dates on each day it was checked, in RM.")}>
        {daily === null ? <Spinner /> : <PriceChart daily={chart} budget={budgetStay} />}
      </Section>

      {list.length > 0 && (
        <Section title={t("Hotels from the last check")} note={t("Matching your stars and rating. Tap a hotel to shortlist it, follow its price or book it elsewhere; tap a price to see every seller on Google.")}>
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {list.slice(0, 15).map((o) => {
              const myr = inMyr(o);
              const prof = findProfile(profiles, o.hotel_name);
              const isOpen = openRow === o.id;
              return (
                <li key={o.id} className="py-2">
                <div className="flex items-center justify-between gap-3">
                  <button className="min-w-0 text-left text-sm" onClick={() => setOpenRow(isOpen ? null : o.id)}>
                    <div className="truncate font-medium">
                      {prof?.shortlisted ? "★ " : ""}
                      {placeName({ name: o.hotel_name })}
                    </div>
                    <div className="hint truncate">
                      {[o.stars ? `${o.stars}★` : null, o.rating ? `${o.rating} (${o.reviews ?? 0})` : null, o.deal]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                  </button>
                  <a
                    className="shrink-0 text-right font-semibold text-brand-700 dark:text-brand-500"
                    href={o.page_url ?? "#"}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {myr !== null ? money(myr) : money(o.price_total, o.currency)}
                  </a>
                </div>
                {isOpen && (
                  <div className="mt-2 space-y-2">
                    <HotelLinks stay={stayFor(o.hotel_name)} prefs={prefs} profile={prof} onChanged={onChanged} />
                    {!(hotel.hotel_query && nameKey(o.hotel_name).includes(nameKey(hotel.hotel_query))) && (
                      <button className="btn-ghost w-full text-sm" disabled={busy} onClick={() => follow(o.hotel_name)}>
                        {t("Follow this hotel's price")}
                      </button>
                    )}
                  </div>
                )}
                </li>
              );
            })}
          </ul>
        </Section>
      )}

      <ErrorBox error={error} />
      <div className="grid grid-cols-3 gap-2">
        <button className="btn-ghost" onClick={onEdit} disabled={busy}>
          {t("Edit")}
        </button>
        <button
          className="btn-ghost"
          disabled={busy || !!hotel.booked_at}
          onClick={() => update(hotel.active ? { active: false } : { active: true, next_check_at: new Date().toISOString() })}
        >
          {hotel.active ? t("Pause") : t("Resume")}
        </button>
        <button className="btn-danger" onClick={remove} disabled={busy}>
          {t("Remove")}
        </button>
      </div>
      {hotel.booked_at ? (
        <button
          className="btn-ghost w-full"
          disabled={busy}
          onClick={() => update({ booked_at: null, booked_price: null, active: true, next_check_at: new Date().toISOString() })}
        >
          {t("Not booked after all: watch again")}
        </button>
      ) : (
        <button className="btn-ghost w-full" disabled={busy} onClick={markBooked}>
          {t("Mark as booked")}
        </button>
      )}
      <a className="btn-ghost w-full" href={`#/plan/new?hotel=${hotel.id}`}>
        {t("Plan the days from this hotel")}
      </a>
    </div>
  );
}
