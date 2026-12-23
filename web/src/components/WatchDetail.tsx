import { useEffect, useState } from "react";
import { searchActive, searchPending, startCollector } from "../lib/collector";
import { airlinesLabel, day, duration, money, nightsBetween, stopsLabel, tripDates } from "../lib/format";
import { must, supabase } from "../lib/supabase";
import type { BestByStops, BestCurrent, DailyPrice, HotelBest, HotelWatch, Observation, Preferences, PriceInsight, TripFlight, TripPlan, Watch } from "../lib/types";
import { hotelLabel, hotelPrice, stayDates } from "./HotelDetail";
import { BuyTime } from "./BuyTime";
import { PriceChart } from "./PriceChart";
import { historyDays, insightFor } from "../lib/buytime";
import { airlineRuleText } from "./AirlinePicker";
import { countdown, group, routeLabel, tripTitle, tripWhen } from "../lib/trip";
import { Icon } from "./icons";
import { Hero, useCityPhoto } from "./Photo";
import { askConfirm, askText } from "./Sheet";
import { SearchProgressBar } from "./SearchProgressBar";
import { allowedKinds, fareStopsText, groupFares, stopChoices, tradeOff } from "../lib/stops";
import { AirlineTile, ChoiceTags, ErrorBox, Pill, PriceGauge, Reasons, RowButton, RowGroup, Section, Spinner, VerdictBadge } from "./ui";
import { getLang, t, tn } from "../lib/i18n";
import { withSiteLanguage } from "../lib/booking";
import { placeName } from "../lib/names";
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
  plan,
  flight,
  note = null,
}: {
  plan?: TripPlan;
  flight?: TripFlight;
  note?: string | null;
  hotels?: HotelWatch[];
  hotelBest?: HotelBest[];
  watch: Watch;
  best: BestCurrent | undefined;
  byStops?: BestByStops[];
  prefs: Preferences | null;
  onEdit: () => void;
  onChanged: () => void;
  onDeleted: () => void;
}) {
  const [daily, setDaily] = useState<DailyPrice[] | null>(null);
  const [insights, setInsights] = useState<PriceInsight[]>([]);
  const [chart, setChart] = useState<"mine" | "google">("mine");
  const [fares, setFares] = useState<Observation[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [startNote, setStartNote] = useState<string | null>(note);
  const photo = useCityPhoto({ code: watch.destination });
  const pending = searchPending(watch);
  const choices = stopChoices(byStops);
  const choiceNote = tradeOff(choices);


  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const [detailed, seen] = await Promise.all([
          supabase().from("watch_day_best").select("*").eq("watch_id", watch.id).order("day_myt"),
          supabase().from("watch_price_insights").select("*").eq("watch_id", watch.id).order("observed_at", { ascending: false }),
        ]);
        // Before the database update these don't exist yet; the plain daily prices do.
        const d = must(
          detailed.error ? await supabase().from("watch_price_daily").select("*").eq("watch_id", watch.id).order("day_myt") : detailed,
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
          setInsights((seen.error ? [] : seen.data) as PriceInsight[]);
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
    if (!(await askConfirm({ title: t("Remove this trip?"), body: t("I stop checking its fares. Prices already collected are kept."), yes: t("Remove"), danger: true }))) return;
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
    const paid = await askText({
      title: t("Booked! What did you pay?"),
      body: t("For everyone together. Leave it empty if you'd rather not say. I stop checking fares for this trip."),
      yes: t("Mark as booked"),
      prefix: "RM",
      numeric: true,
      value: best ? String(Math.round(best.seller_price ?? best.price)) : "",
    });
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

  const people = group(watch, prefs);
  // Google's own daily prices for the dates of the fare on offer, else for the dates searched last.
  const insight = insightFor(best, insights) ?? insights[0];
  const google = insight ? historyDays(insight, people.seats ?? people.people) : [];
  const onGoogle = chart === "google" && google.length > 1;
  const rule = airlineRuleText(watch.airlines_only ?? prefs?.airlines_only, watch.airlines_blocked ?? prefs?.airlines_blocked);
  const title = tripTitle(watch);
  const left = watch.booked_at && flight?.booked ? countdown(flight.depart_date) : null;

  return (
    <div className="space-y-4">
      <Hero
        photo={photo}
        title={title}
        sub={[watch.name && watch.name !== title ? watch.name : null, tripWhen(watch, best, flight)].filter(Boolean).join(" · ")}
        badge={
          watch.booked_at ? (
            <Pill className="bg-brand-700 text-white">
              <Icon name="check" className="h-4 w-4" />
              {left ?? t("Booked")}
            </Pill>
          ) : !watch.active ? (
            <Pill className="bg-white/90 text-slate-700">{t("Paused")}</Pill>
          ) : best ? (
            <VerdictBadge verdict={best.verdict} />
          ) : null
        }
      />
      <div className="card relative -mt-10">
        {watch.booked_at && (
          <p className="mb-4 rounded-2xl bg-brand-50 p-3 text-sm text-brand-900 dark:bg-brand-900 dark:text-brand-50">
            {watch.booked_price
              ? t("Booked on {day} for {price}. Checks are stopped.", { day: day(watch.booked_at.slice(0, 10)), price: money(watch.booked_price) })
              : t("Booked on {day}. Checks are stopped.", { day: day(watch.booked_at.slice(0, 10)) })}
          </p>
        )}
        {best ? (
          <>
            <div className="flex items-end justify-between gap-3">
              <div>
                <div className="text-4xl font-bold leading-none tabular-nums tracking-tight">{money(best.price, best.currency)}</div>
                {people.people > 1 && (
                  <div className="hint mt-1.5">
                    {t("Total for {group}", { group: people.label })}
                    {people.seats ? ` · ${t("{price} each", { price: money(Number(best.price) / people.seats, best.currency) })}` : ""}
                  </div>
                )}
              </div>
              {best.return_date && (
                <span className="hint shrink-0">{tn(nightsBetween(best.depart_date, best.return_date) ?? 0, "{n} night", "{n} nights")}</span>
              )}
            </div>
            {!watch.booked_at && daily && (
              <div className="mt-4">
                <PriceGauge price={Number(best.price)} seen={daily.map((d) => Number(d.min_price))} />
              </div>
            )}
            <div className="mt-5 flex items-center gap-3">
              <AirlineTile code={best.airlines?.[0]} />
              <div className="min-w-0 flex-1">
                <div className="truncate font-semibold">{airlinesLabel(best)}</div>
                <div className="hint truncate">{best.flight_numbers?.join(", ")}</div>
              </div>
            </div>
            <div className="mt-3 flex items-center gap-3" aria-label={routeLabel(watch, prefs)}>
              <span className="text-xl font-bold tabular-nums">{best.origin}</span>
              <span className="flex flex-1 flex-col items-center">
                <span className="hint text-xs">{duration(best.duration_minutes)}</span>
                <span className="my-0.5 flex w-full items-center text-slate-300 dark:text-slate-700">
                  <span className="h-px flex-1 bg-current" />
                  <Icon name="plane" className="mx-1.5 h-4 w-4 rotate-45 text-brand-700 dark:text-brand-500" />
                  <span className="h-px flex-1 bg-current" />
                </span>
                <span className="hint text-xs">{stopsLabel(best.stops)}</span>
              </span>
              <span className="text-xl font-bold tabular-nums">{best.destination}</span>
            </div>
            {!watch.booked_at && <Reasons reasons={(best.reasons ?? []).map((r) => reasonText(r))} confidence={best.confidence} />}
            {!watch.booked_at && <BuyLinks f={best} />}
          </>
        ) : (
          !pending && <p className="text-sm">{t("No fares yet. They appear after the next check.")}</p>
        )}
        {pending && (
          <div className={best ? "mt-4 border-t border-slate-100 pt-4 dark:border-slate-800" : ""}>
            {searchActive(watch) ? (
              <SearchProgressBar watch={watch} />
            ) : (
              <p className="text-sm font-medium">{t("This search is taking much longer than usual. Open this route again in a while.")}</p>
            )}
            {startNote && <p className="hint mt-1">{startNote}</p>}
          </div>
        )}
        {watch.last_status === "config_error" && watch.last_error && (
          <p className="mt-3 rounded-2xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">{watch.last_error}</p>
        )}
      </div>
      <ErrorBox error={error} />

      <RowGroup title={t("The rest of the trip")}>
        {hotels.map((h) => {
          const b = hotelBest.find((x) => x.hotel_watch_id === h.id);
          return (
            <a key={h.id} href={`#/hotel/${h.id}`} className="row">
              <Icon name="bed" className="h-5 w-5 text-brand-700 dark:text-brand-500" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-medium">{b ? placeName({ name: b.hotel_name }) : hotelLabel(h)}</span>
                <span className="hint block truncate">
                  {stayDates(h)}
                  {h.booked_at ? ` · ${t("booked")}` : ""}
                </span>
              </span>
              <span className="shrink-0 font-bold">{b ? hotelPrice(b.total_myr, b.price_total, b.currency) : "–"}</span>
            </a>
          );
        })}
        <RowButton
          icon={hotels.length ? "plus" : "bed"}
          label={hotels.length ? t("Compare another hotel") : t("Find a hotel")}
          value={hotels.length ? null : t("For the same dates as your flight")}
          href={`#/hotel/new?trip=${watch.id}`}
        />
        {plan ? (
          <RowButton icon="map" label={t("Day plan")} value={tn((plan.days ?? []).length, "{n} day", "{n} days")} href={`#/plan/${plan.id}`} />
        ) : (
          <RowButton icon="map" label={t("Plan the days")} value={t("Sights and day trips, grouped by area")} href={`#/plan/new?trip=${watch.id}`} />
        )}
      </RowGroup>

      {choices.length > 0 && (
        <Section title={t("Cheaper or faster?")} note={choiceNote ?? t("The cheapest fare of each kind from the last check.")}>
          <div className="space-y-3">
            {choices.map((c) => (
              <div key={c.row.leg_stops} className="inset">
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
                  <a className="link mt-1 inline-block py-1" href={gf(c.row.booking_url ?? c.row.verify_url)} target="_blank" rel="noreferrer">
                    {t("Open on Google Flights")}
                  </a>
                )}
              </div>
            ))}
          </div>
        </Section>
      )}

      {best && !watch.booked_at && (
        <BuyTime best={best} insights={insights} seats={people.seats ?? people.people} budget={budget} alertsOn={prefs?.alerts_enabled ?? true} />
      )}

      <Section
        title={t("Cheapest price per day")}
        note={
          onGoogle
            ? t("Google's daily price for {dates}, as of {day}.", { dates: tripDates(insight.depart_date, insight.return_date), day: day(insight.observed_at, false) })
            : t("Lowest fare found on each day I checked.")
        }
      >
        {google.length > 1 && (
          <div className="flex gap-2">
            {([["mine", t("My checks")], ["google", t("Google, past {n} days", { n: google.length })]] as const).map(([k, label]) => (
              <button
                key={k}
                type="button"
                aria-pressed={(k === "google") === onGoogle}
                className={`chip ${(k === "google") === onGoogle ? "bg-brand-700 text-white ring-brand-700" : "ring-slate-200 dark:ring-slate-700"}`}
                onClick={() => setChart(k)}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        {daily === null ? <Spinner /> : <PriceChart key={chart} daily={onGoogle ? google : daily} budget={budget} />}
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

      <RowGroup title={t("Manage")}>
        {watch.booked_at ? (
          <RowButton
            icon="refresh"
            label={t("Not booked after all: watch again")}
            disabled={busy}
            onClick={async () => {
              await update({ booked_at: null, booked_price: null, booked_observation_id: null, active: true, next_check_at: new Date().toISOString() });
              await refreshHotels();
            }}
          />
        ) : (
          <RowButton icon="check" label={t("I booked this flight")} disabled={busy} onClick={markBooked} />
        )}
        {watch.active && <RowButton icon="search" label={t("Search now")} disabled={busy} onClick={searchNow} />}
        <RowButton
          icon="edit"
          label={t("Edit dates and options")}
          value={[
            routeLabel(watch, prefs),
            watch.trip_type === "one_way" ? t("One way") : t("Return"),
            watch.target_price_myr ? t("Alert at {price} or less", { price: money(watch.target_price_myr) }) : null,
            rule ? t("Airlines: {rule}", { rule }) : null,
          ]
            .filter(Boolean)
            .join(" · ")}
          disabled={busy}
          onClick={onEdit}
        />
        {!watch.booked_at && (
          <RowButton
            icon={watch.active ? "pause" : "play"}
            label={watch.active ? t("Pause checks") : t("Resume checks")}
            disabled={busy}
            onClick={() => update(watch.active ? { active: false } : { active: true, next_check_at: new Date().toISOString() })}
          />
        )}
        <RowButton icon="trash" label={t("Remove this trip")} danger disabled={busy} onClick={remove} />
      </RowGroup>
    </div>
  );
}

function BuyLinks({ f }: { f: BestCurrent }) {
  const others = (f.sellers ?? []).slice(1, 4);
  return (
    <div className="mt-4 space-y-2">
      {f.seller_name && (
        <div className="inset">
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
