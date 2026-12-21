import { useEffect, useState } from "react";
import { searchActive, searchPending, startCollector } from "../lib/collector";
import { airlinesLabel, day, duration, money, nightsBetween, stopsLabel, tripDates } from "../lib/format";
import { must, supabase } from "../lib/supabase";
import type { BestByStops, BestCurrent, DailyPrice, HotelBest, HotelWatch, Observation, Preferences, Watch } from "../lib/types";
import { hotelLabel, hotelPrice, stayDates } from "./HotelDetail";
import { PriceChart } from "./PriceChart";
import { airlineRuleText } from "./AirlinePicker";
import { group, routeLabel } from "./Radar";
import { SearchProgressBar } from "./SearchProgressBar";
import { allowedKinds, fareStopsText, groupFares, stopChoices, tradeOff } from "../lib/stops";
import { ChoiceTags, ErrorBox, Section, Spinner, VerdictBadge } from "./ui";
import { getLang, t, tn } from "../lib/i18n";
import { withSiteLanguage } from "../lib/booking";
import { cityOf, placeName } from "../lib/names";
import { reasonText } from "../lib/reasons";

/** A Google Flights link that opens in the app's language. */
const gf = (url: string | null | undefined) => (url ? withSiteLanguage(url, getLang()) : "#");

export function WatchDetail({
  watch,
  best,
  byStops = [],
  prefs,
  onEdit,
  onChanged,
  onDeleted,
  hotels = [],
  hotelBest = [],
  onAddHotel,
  note = null,
}: {
  note?: string | null;
  hotels?: HotelWatch[];
  hotelBest?: HotelBest[];
  onAddHotel?: () => void;
  watch: Watch;
  best: BestCurrent | undefined;
  byStops?: BestByStops[];
  prefs: Preferences | null;
  onEdit: () => void;
  onChanged: () => void;
  onDeleted: () => void;
}) {
  const [daily, setDaily] = useState<DailyPrice[] | null>(null);
  const [fares, setFares] = useState<Observation[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [startNote, setStartNote] = useState<string | null>(note);
  const pending = searchPending(watch);
  const choices = stopChoices(byStops);
  const choiceNote = tradeOff(choices);


  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const d = must(
          await supabase().from("watch_price_daily").select("*").eq("watch_id", watch.id).order("day_myt"),
        ) as DailyPrice[];
        const recent = must(
          await supabase()
            .from("flight_observations")
            .select("id,run_id,source,origin,destination,depart_date,return_date,price,currency,airlines,stops,duration_minutes,depart_time,return_depart_time,observed_at,verify_url,rank_in_search,airline_names,flight_numbers,booking_url,seller_name,seller_is_airline,seller_price,seller_url,sellers,out_stops:raw->outbound->>stops,back_stops:raw->return->>stops")
            .eq("watch_id", watch.id)
            .eq("destination", watch.destination ?? "")
            .eq("trip_type", watch.trip_type)
            .order("observed_at", { ascending: false })
            .limit(150),
        ) as Observation[];
        const run = recent[0]?.run_id;
        const latest = recent.filter((o) => o.run_id === run).sort((a, b) => a.price - b.price);
        if (live) {
          setDaily(d);
          setFares(latest);
        }
      } catch (e) {
        if (live) setError((e as Error).message);
      }
    })();
    return () => {
      live = false;
    };
  }, [watch.id, watch.destination, watch.trip_type, watch.last_checked_at]);

  const update = async (fields: Partial<Watch>) => {
    setBusy(true);
    setError(null);
    try {
      must(await supabase().from("watches").update(fields).eq("id", watch.id));
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!confirm(t("Remove this route? Prices already collected are kept."))) return;
    setBusy(true);
    try {
      must(await supabase().from("watches").delete().eq("id", watch.id));
      onDeleted();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  /** Hotels that follow this flight get checked again soon, with dates from the flight now chosen. */
  const refreshHotels = async () => {
    const ids = hotels.filter((h) => h.follow_flight && h.active).map((h) => h.id);
    if (ids.length) await supabase().from("hotel_watches").update({ next_check_at: new Date().toISOString() }).in("id", ids);
  };

  const markBooked = async () => {
    const paid = prompt(t("Booked! What did you pay in RM? (optional, leave empty to skip)"), best ? String(Math.round(best.seller_price ?? best.price)) : "");
    if (paid === null) return;
    const n = Number(paid.replace(/[^\d.]/g, ""));
    await update({
      active: false,
      booked_at: new Date().toISOString(),
      booked_price: paid.trim() && n > 0 ? n : null,
      // The fare shown is the one booked: hotels that follow this flight use its times.
      booked_observation_id: best?.observation_id ?? null,
    });
    await refreshHotels();
  };

  const budget = watch.budget_myr ?? prefs?.budget_myr ?? null;

  const searchNow = async () => {
    setBusy(true);
    setError(null);
    try {
      must(await supabase().from("watches").update({ next_check_at: new Date().toISOString() }).eq("id", watch.id));
      setStartNote(await startCollector());
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="card">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold">{routeLabel(watch, prefs)}</h1>
            <p className="hint">
              {cityOf(watch.destination) ? `${cityOf(watch.destination)} · ` : ""}
              {watch.name ? `${watch.name} · ` : ""}
              {watch.trip_type === "one_way" ? t("One way") : t("Return")} ·{" "}
              {watch.depart_from ? t("{from} to {to}", { from: day(watch.depart_from), to: day(watch.depart_to) }) : t("rolling window")}
            </p>
            {(() => {
              const rule = airlineRuleText(watch.airlines_only ?? prefs?.airlines_only, watch.airlines_blocked ?? prefs?.airlines_blocked);
              return rule ? <p className="hint">{t("Airlines: {rule}", { rule })}</p> : null;
            })()}
            {watch.target_price_myr ? <p className="hint">{t("Alert at {price} or less", { price: money(watch.target_price_myr) })}</p> : null}
          </div>
          {best && <VerdictBadge verdict={best.verdict} confidence={best.confidence} />}
        </div>
        {best && (
          <div className="mt-4">
            <div className="text-3xl font-bold">{money(best.price, best.currency)}</div>
            {(() => {
              const g = group(watch, prefs);
              if (g.people < 2) return null;
              return (
                <div className="hint">
                  {t("Total for {group}", { group: g.label })}
                  {g.seats ? ` · ${t("{price} each", { price: money(Number(best.price) / g.seats, best.currency) })}` : ""}
                </div>
              );
            })()}
            <div className="hint">
              {tripDates(best.depart_date, best.return_date)}
              {best.return_date && ` · ${tn(nightsBetween(best.depart_date, best.return_date) ?? 0, "{n} night", "{n} nights")}`} ·{" "}
              {stopsLabel(best.stops)} · {duration(best.duration_minutes)}
            </div>
            <div className="mt-1 font-medium">
              {airlinesLabel(best)}
              {best.flight_numbers?.length ? <span className="hint font-normal"> · {best.flight_numbers.join(", ")}</span> : null}
            </div>
            {best.reasons && best.reasons.length > 0 && (
              <ul className="mt-3 space-y-1 rounded-xl bg-slate-50 p-3 text-sm dark:bg-slate-950">
                {best.reasons.map((r, i) => (
                  <li key={i}>• {reasonText(r)}</li>
                ))}
              </ul>
            )}
            <BuyLinks f={best} />
          </div>
        )}
        {watch.booked_at && (
          <p className="mt-3 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">
            {watch.booked_price
              ? t("Booked on {day} for {price}. Checks are stopped.", { day: day(watch.booked_at.slice(0, 10)), price: money(watch.booked_price) })
              : t("Booked on {day}. Checks are stopped.", { day: day(watch.booked_at.slice(0, 10)) })}
          </p>
        )}
        {watch.last_status === "config_error" && watch.last_error && (
          <p className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
            {watch.last_error}
          </p>
        )}
      </div>

      {choices.length > 0 && (
        <Section title={t("Cheaper or faster?")} note={choiceNote ?? t("The cheapest fare of each kind from the last check.")}>
          <div className="space-y-3">
            {choices.map((c) => (
              <div key={c.row.leg_stops} className="rounded-xl bg-slate-50 p-3 text-sm dark:bg-slate-950">
                <div className="flex items-center gap-2">
                  <span className="font-semibold">{c.label}</span>
                  <ChoiceTags cheapest={c.cheapest} fastest={c.fastest} />
                  <span className="ml-auto text-base font-bold">{money(c.row.price, c.row.currency)}</span>
                </div>
                <div className="hint mt-1">
                  {tripDates(c.row.depart_date, c.row.return_date)} · {duration(c.row.duration_minutes)}
                  {c.row.stops ? ` · ${t("{stops} in all", { stops: stopsLabel(c.row.stops) })}` : ""}
                </div>
                <div className="mt-1">
                  {airlinesLabel(c.row)}
                  {c.row.flight_numbers?.length ? <span className="hint"> · {c.row.flight_numbers.join(", ")}</span> : null}
                </div>
                {(c.row.booking_url || c.row.verify_url) && (
                  <a className="mt-1 inline-block font-medium text-brand-600 underline" href={gf(c.row.booking_url ?? c.row.verify_url)} target="_blank" rel="noreferrer">
                    {t("Open on Google Flights")}
                  </a>
                )}
              </div>
            ))}
          </div>
        </Section>
      )}

      {pending && (
        <div className="card text-sm">
          {searchActive(watch) ? (
            <SearchProgressBar watch={watch} />
          ) : (
            <p className="font-medium">{t("This search is taking much longer than usual. Open this route again in a while.")}</p>
          )}
          {startNote && <p className="hint mt-1">{startNote}</p>}
        </div>
      )}

      <Section title={t("Hotels for this trip")} note={t("Watched with the same alerts until you book.")}>
        {hotels.map((h) => {
          const b = hotelBest.find((x) => x.hotel_watch_id === h.id);
          return (
            <a key={h.id} href={`#/hotel/${h.id}`} className="flex items-center justify-between gap-3 rounded-xl bg-slate-50 p-3 text-sm dark:bg-slate-950">
              <span className="min-w-0">
                <span className="block truncate font-medium">{b ? placeName({ name: b.hotel_name }) : hotelLabel(h)}</span>
                <span className="hint block truncate">{stayDates(h)}{h.booked_at ? ` · ${t("booked")}` : ""}</span>
              </span>
              <span className="shrink-0 font-semibold">{b ? hotelPrice(b.total_myr, b.price_total, b.currency) : "–"}</span>
            </a>
          );
        })}
        {onAddHotel && (
          <button className="btn-ghost w-full" onClick={onAddHotel}>
            {t("Watch hotels for this trip")}
          </button>
        )}
        <a className="btn-ghost w-full" href={`#/plan/new?trip=${watch.id}`}>
          {t("Plan the days")}
        </a>
      </Section>

      <Section title={t("Cheapest price per day")} note={t("Lowest fare found on each day the radar checked.")}>
        {daily === null ? <Spinner /> : <PriceChart daily={daily} budget={budget} />}
      </Section>

      {fares.length > 0 && (
        <Section
          title={t("Fares from the last check")}
          note={t("The cheapest few of each kind: direct, 1 stop, 2+ stops. Prices are for your whole group, as quoted. Tap a price to see every seller.")}
        >
          <div className="space-y-4">
            {groupFares(fares, 3, allowedKinds(watch.max_stops ?? prefs?.max_stops)).map((g) => (
              <div key={g.legStops}>
                <h3 className="text-sm font-semibold">
                  {g.label}
                  {g.more > 0 && <span className="hint font-normal"> · {t("cheapest {n} of {total}", { n: g.fares.length, total: g.fares.length + g.more })}</span>}
                </h3>
                {g.fares.length === 0 && <p className="hint py-1">{t("None found in the last check.")}</p>}
                <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                  {g.fares.map((f) => (
                  <li key={f.id} className="flex items-center justify-between gap-3 py-2">
                    <div className="min-w-0 text-sm">
                      <div className="font-medium">{tripDates(f.depart_date, f.return_date)}</div>
                      <div className="hint truncate">
                        {f.origin} · {airlinesLabel(f)} · {fareStopsText(f)} · {duration(f.duration_minutes)}
                      </div>
                      {(f.depart_time || f.flight_numbers?.length) && (
                        <div className="hint truncate">
                          {[
                            f.depart_time ? t("Out {time}", { time: f.depart_time.slice(11, 16) }) : null,
                            f.return_depart_time ? t("back {time}", { time: f.return_depart_time.slice(11, 16) }) : null,
                            f.flight_numbers?.length ? f.flight_numbers.join(", ") : null,
                          ].filter(Boolean).join(" · ")}
                        </div>
                      )}
                      {f.seller_name && (
                        <div className="hint truncate">
                          {t("Cheapest at {seller}", { seller: f.seller_name })}
                          {f.seller_is_airline ? ` ${t("(airline)")}` : ""}
                          {f.seller_price !== null && f.seller_price !== undefined ? ` · ${money(f.seller_price, f.currency)}` : ""}
                        </div>
                      )}
                    </div>
                    <a
                      className="shrink-0 font-semibold text-brand-700 dark:text-brand-500"
                      aria-label={t("See who sells this fare")}
                      href={gf(f.booking_url ?? f.verify_url)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {money(f.price, f.currency)}
                    </a>
                  </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Section>
      )}

      <ErrorBox error={error} />
      <div className="grid grid-cols-3 gap-2">
        <button className="btn-ghost" onClick={onEdit} disabled={busy}>
          {t("Edit")}
        </button>
        <button
          className="btn-ghost"
          disabled={busy}
          onClick={() =>
            update(watch.active ? { active: false } : { active: true, next_check_at: new Date().toISOString() })
          }
        >
          {watch.active ? t("Pause") : t("Resume")}
        </button>
        <button className="btn-danger" onClick={remove} disabled={busy}>
          {t("Remove")}
        </button>
      </div>
      {watch.booked_at ? (
        <button
          className="btn-ghost w-full"
          disabled={busy}
          onClick={async () => {
            await update({ booked_at: null, booked_price: null, booked_observation_id: null, active: true, next_check_at: new Date().toISOString() });
            await refreshHotels();
          }}
        >
          {t("Not booked after all: watch again")}
        </button>
      ) : (
        <button className="btn-ghost w-full" disabled={busy} onClick={markBooked}>
          {t("Mark as booked")}
        </button>
      )}
      {watch.active && (
        <button
          className="btn-ghost w-full"
          disabled={busy}
          onClick={searchNow}
        >
          {t("Search now")}
        </button>
      )}
    </div>
  );
}

function BuyLinks({ f }: { f: BestCurrent }) {
  const others = (f.sellers ?? []).slice(1, 4);
  return (
    <div className="mt-3 space-y-2">
      {f.seller_name && (
        <div className="rounded-xl bg-slate-50 p-3 text-sm dark:bg-slate-950">
          <div>
            {t("Cheapest seller:")} <span className="font-semibold">{f.seller_name}</span>
            {f.seller_is_airline ? ` ${t("(the airline)")}` : ""}
            {f.seller_price !== null && f.seller_price !== undefined && ` · ${money(f.seller_price, f.currency)}`}
          </div>
          {others.length > 0 && (
            <div className="hint mt-1">
              {t("Also:")} {others.map((o) => `${o.name} ${money(o.price, o.currency ?? f.currency)}`).join(" · ")}
            </div>
          )}
        </div>
      )}
      {f.seller_name && f.seller_url && (
        <a className="btn-primary w-full" href={f.seller_url} target="_blank" rel="noreferrer">
          {t("Book with {seller}", { seller: f.seller_name })}
        </a>
      )}
      {(f.booking_url || f.verify_url) && (
        <a
          className={f.seller_url ? "btn-ghost w-full" : "btn-primary w-full"}
          href={gf(f.booking_url ?? f.verify_url)}
          target="_blank"
          rel="noreferrer"
        >
          {f.booking_url ? t("Compare all sellers on Google Flights") : t("Check this price on Google Flights")}
        </a>
      )}
    </div>
  );
}
