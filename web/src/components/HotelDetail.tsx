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
import { cityLabel } from "../lib/trip";
import { Icon } from "./icons";
import { Hero, useCityPhoto } from "./Photo";
import { askConfirm, askText } from "./Sheet";
import { ErrorBox, Pill, PriceGauge, Reasons, RowButton, RowGroup, Section, Spinner, VerdictBadge } from "./ui";

export function hotelLabel(h: HotelWatch): string {
  const city = placeName({ name: h.city });
  return h.hotel_query ? `${h.hotel_query} · ${city}` : t("Hotels in {city}", { city });
}

export function stayDates(h: { checkin: string; checkout: string }): string {
  const n = Math.round((Date.parse(h.checkout) - Date.parse(h.checkin)) / 86400000);
  return `${day(h.checkin, false)} – ${day(h.checkout)} · ${tn(n, "{n} night", "{n} nights")}`;
}

/** Google's deal note in the app's language ("23% less than usual"). */
function dealText(deal: string): string {
  const m = deal.match(/^(\d+)% less than usual$/i);
  return m ? t("{n}% less than usual", { n: m[1] }) : deal;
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
  const photo = useCityPhoto({ code: trip?.destination, city: hotel.city });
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
    if (!(await askConfirm({ title: t("Stop watching this hotel?"), body: t("Prices already collected are deleted with it."), yes: t("Remove"), danger: true }))) return;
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
    const paid = await askText({
      title: t("Booked! What did you pay?"),
      body: t("For the whole stay. Leave it empty if you'd rather not say. I stop checking prices for it."),
      yes: t("Mark as booked"),
      prefix: "RM",
      numeric: true,
      value: guess,
    });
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

  const name = best ? (bestZh ?? best.hotel_name) : null;
  const city = cityLabel(hotel.city, trip);

  return (
    <div className="space-y-4">
      <Hero
        photo={photo}
        title={hotel.hotel_query ?? t("Hotels in {city}", { city })}
        sub={[hotel.name, stayDates(hotel)].filter(Boolean).join(" · ")}
        badge={
          hotel.booked_at ? (
            <Pill className="bg-brand-700 text-white">
              <Icon name="check" className="h-4 w-4" />
              {t("Booked")}
            </Pill>
          ) : !hotel.active ? (
            <Pill className="bg-white/90 text-slate-700">{t("Paused")}</Pill>
          ) : best ? (
            <VerdictBadge verdict={best.verdict} />
          ) : null
        }
      />
      <div className="card relative -mt-10">
        {best ? (
          <div>
            <div className="text-xl font-bold leading-snug">{name}</div>
            <div className="hint">
              {[
                bestZh ? best.hotel_name : null,
                best.stars ? `${best.stars}★` : null,
                best.rating ? tn(best.reviews ?? 0, "{rating} ({n} review)", "{rating} ({n} reviews)", { rating: best.rating }) : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </div>
            <div className="mt-4 text-4xl font-bold leading-none tabular-nums tracking-tight">{hotelPrice(best.total_myr, best.price_total, best.currency)}</div>
            <div className="hint mt-1.5">
              {t("for the stay")}
              {best.nightly_myr ? ` · ${t("{price} a night", { price: money(best.nightly_myr) })}` : ""}
              {best.currency !== "MYR" && ` · ${t("quoted {price}", { price: money(best.price_total, best.currency) })}`}
            </div>
            {!hotel.booked_at && best.total_myr !== null && daily && (
              <div className="mt-4">
                <PriceGauge price={Number(best.total_myr)} seen={daily.map((d) => Number(d.min_total_myr))} />
              </div>
            )}
            {best.deal && <p className="mt-1 text-sm font-medium text-brand-700 dark:text-brand-500">{t("Google: {deal}", { deal: dealText(best.deal) })}</p>}
            {!hotel.booked_at && <Reasons reasons={(best.reasons ?? []).map((r) => reasonText(r))} confidence={best.confidence} />}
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
          <p className="text-sm">
            {hotel.last_checked_at ? t("No price yet.") : t("Prices appear after the next check (usually within the hour).")}
          </p>
        )}
        {hotel.booked_at && (
          <p className="mt-3 rounded-xl bg-brand-50 p-3 text-sm text-brand-900 dark:bg-brand-900 dark:text-brand-50">
            {hotel.booked_price
              ? t("Booked on {day} for {price}. Checks are stopped.", { day: day(hotel.booked_at.slice(0, 10)), price: money(hotel.booked_price) })
              : t("Booked on {day}. Checks are stopped.", { day: day(hotel.booked_at.slice(0, 10)) })}
          </p>
        )}
        {hotel.follow_flight && (
          <p className="mt-4 flex gap-2 text-sm text-slate-600 dark:text-slate-300">
            <Icon name="plane" className="mt-0.5 h-4 w-4 text-brand-700 dark:text-brand-500" />
            <span>
              {t("Dates follow your flight.")} {hotel.dates_note ?? ""}
            </span>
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
                      {[o.stars ? `${o.stars}★` : null, o.rating ? `${o.rating} (${o.reviews ?? 0})` : null, o.deal ? dealText(o.deal) : null]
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
      <RowGroup title={t("Manage")}>
        {trip && <RowButton icon="plane" label={t("See the flight")} href={`#/watch/${trip.id}`} />}
        <RowButton icon="map" label={t("Plan the days from this hotel")} href={`#/plan/new?hotel=${hotel.id}`} />
        {hotel.booked_at ? (
          <RowButton
            icon="refresh"
            label={t("Not booked after all: watch again")}
            disabled={busy}
            onClick={() => update({ booked_at: null, booked_price: null, active: true, next_check_at: new Date().toISOString() })}
          />
        ) : (
          <RowButton icon="check" label={t("I booked this hotel")} disabled={busy} onClick={markBooked} />
        )}
        <RowButton icon="edit" label={t("Edit dates and options")} disabled={busy} onClick={onEdit} />
        {!hotel.booked_at && (
          <RowButton
            icon={hotel.active ? "pause" : "play"}
            label={hotel.active ? t("Pause checks") : t("Resume checks")}
            disabled={busy}
            onClick={() => update(hotel.active ? { active: false } : { active: true, next_check_at: new Date().toISOString() })}
          />
        )}
        <RowButton icon="trash" label={t("Remove this hotel")} danger disabled={busy} onClick={remove} />
      </RowGroup>
    </div>
  );
}
