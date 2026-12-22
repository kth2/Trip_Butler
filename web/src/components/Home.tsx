import { ago, airlinesLabel, day, duration, money, stopsLabel, until } from "../lib/format";
import { stopChoices, tradeOff } from "../lib/stops";
import type { BestByStops, BestCurrent, DailyPrice, HotelBest, HotelWatch, Preferences, TripFlight, TripPlan, Watch } from "../lib/types";
import { hotelLabel, hotelPrice, stayDates } from "./HotelDetail";
import { SearchProgressBar } from "./SearchProgressBar";
import { searchActive } from "../lib/collector";
import { countdown, daysUntil, greeting, group, hotelsOf, planOf, routeLabel, tripTitle, tripWhen } from "../lib/trip";
import { Empty, Pill, PriceGauge, VerdictBadge } from "./ui";
import { Icon, type IconName } from "./icons";
import { PhotoFill, useCityPhoto } from "./Photo";
import { t, tn } from "../lib/i18n";
import { placeName } from "../lib/names";

interface HomeProps {
  watches: Watch[];
  best: BestCurrent[];
  byStops?: BestByStops[];
  daily: DailyPrice[];
  prefs: Preferences | null;
  hotels?: HotelWatch[];
  hotelBest?: HotelBest[];
  plans?: TripPlan[];
  flights?: TripFlight[];
}

/** One sentence on how things stand. */
function summary(p: HomeProps): string {
  const active = p.watches.filter((w) => w.active && !w.booked_at);
  const deals = active.filter((w) => p.best.find((b) => b.watch_id === w.id)?.verdict === "buy").length;
  if (deals) return tn(deals, "{n} trip is at a good price right now.", "{n} trips are at a good price right now.");
  if (active.length) return tn(active.length, "Watching {n} trip. No price worth jumping on yet.", "Watching {n} trips. No price worth jumping on yet.");
  return t("Where would you like to go next?");
}

export function Home(p: HomeProps) {
  const { watches, prefs, hotels = [], hotelBest = [], flights = [] } = p;
  const needsOrigins = prefs && prefs.default_origins.length === 0 && watches.some((w) => !w.origins?.length);
  const bestOf = (w: Watch) => p.best.find((b) => b.watch_id === w.id);
  // A deal you can act on comes first, then the order you added them.
  const rank = (w: Watch) => (bestOf(w)?.verdict === "buy" ? 0 : 1);
  const leaves = (w: Watch) => flights.find((f) => f.watch_id === w.id && f.booked)?.depart_date ?? bestOf(w)?.depart_date ?? null;
  const booked = watches.filter((w) => w.booked_at).sort((a, b) => (leaves(a) ?? "9").localeCompare(leaves(b) ?? "9"));
  const watching = watches.filter((w) => !w.booked_at && w.active).sort((a, b) => rank(a) - rank(b));
  const paused = watches.filter((w) => !w.booked_at && !w.active);
  const loose = hotels.filter((h) => !watches.some((w) => w.id === h.trip_watch_id));
  const card = (w: Watch) => <TripCard key={w.id} w={w} leaves={leaves(w)} {...p} />;

  return (
    <div className="space-y-6">
      <header className="flex items-end justify-between gap-4 pt-2">
        <div>
          <h1 className="text-[28px] font-bold leading-tight tracking-tight">{greeting()}</h1>
          <p className="mt-1 text-[15px] text-slate-600 dark:text-slate-300">{summary(p)}</p>
        </div>
        {watches.length > 0 && (
          <a href="#/new" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-brand-700 text-white active:scale-95" aria-label={t("Add a trip")}>
            <Icon name="plus" className="h-6 w-6" />
          </a>
        )}
      </header>

      {needsOrigins && (
        <a href="#/settings/you" className="flex items-center gap-3 rounded-3xl bg-mango-100 p-4 text-sm font-medium text-mango-900">
          <Icon name="pin" />
          <span className="flex-1">{t("Tell me which airport you leave from, so I can look for fares.")}</span>
          <Icon name="next" className="h-4 w-4" />
        </a>
      )}

      {watches.length === 0 && (
        <Empty icon="plane" title={t("Plan your first trip")}>
          {t("Tell me where you want to go. I check fares several times a day and message you when the price is good.")}
          <div className="mt-5 grid gap-2">
            <a className="btn-primary" href="#/new">
              {t("I know where I'm going")}
            </a>
            <a className="btn-ghost" href="#/explore">
              {t("Show me places within my budget")}
            </a>
          </div>
        </Empty>
      )}

      {booked.length > 0 && <Group title={t("Booked")}>{booked.map(card)}</Group>}
      {watching.length > 0 && <Group title={booked.length || paused.length ? t("Watching") : undefined}>{watching.map(card)}</Group>}
      {paused.length > 0 && <Group title={t("Paused")}>{paused.map(card)}</Group>}

      {(loose.length > 0 || watches.length > 0) && (
        <section className="space-y-3">
          {loose.length > 0 && <h2 className="px-1 text-lg font-bold">{t("Hotels on their own")}</h2>}
          {loose.map((h) => (
            <HotelRow key={h.id} h={h} b={hotelBest.find((x) => x.hotel_watch_id === h.id)} />
          ))}
          <a href="#/hotel/new" className="link flex items-center gap-1.5 px-1 py-2 text-sm">
            <Icon name="plus" className="h-4 w-4" />
            {t("Watch a hotel without a flight")}
          </a>
        </section>
      )}
    </div>
  );
}

function Group({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-4">
      {title && <h2 className="px-1 text-lg font-bold">{title}</h2>}
      {children}
    </section>
  );
}

function TripCard({ w, leaves, best, byStops = [], daily, prefs, hotels = [], hotelBest = [], plans = [], flights = [] }: HomeProps & { w: Watch; leaves: string | null }) {
  const b = best.find((x) => x.watch_id === w.id);
  const photo = useCityPhoto({ code: w.destination });
  const people = group(w, prefs);
  const kinds = byStops.filter((x) => x.watch_id === w.id);
  const note = tradeOff(stopChoices(kinds));
  const noDirect = kinds.length > 0 && !kinds.some((x) => x.leg_stops === 0) && (w.max_stops ?? prefs?.max_stops) !== "non_stop";
  const stays = hotelsOf(w, hotels);
  const plan = planOf(w, plans);
  const price = w.booked_at ? w.booked_price ?? null : b ? Number(b.price) : null;
  const left = w.booked_at ? countdown(leaves) : null;
  const over = !!w.booked_at && !!leaves && daysUntil(leaves) < 0;

  return (
    <article className={`card overflow-hidden p-0 ${!w.active && !w.booked_at ? "opacity-75" : ""}`}>
      <a href={`#/watch/${w.id}`} className="block active:opacity-90">
        <div className="relative h-44">
          <PhotoFill photo={photo} />
          <div className="photo-shade absolute inset-0" />
          <div className="absolute left-3 top-3">
            {w.booked_at ? (
              <Pill className="bg-brand-700 text-white">
                <Icon name="check" className="h-4 w-4" />
                {left ?? (over ? t("Trip begun or over") : t("Booked"))}
              </Pill>
            ) : !w.active ? (
              <Pill className="bg-white/90 text-slate-700">{t("Paused")}</Pill>
            ) : w.last_status === "config_error" ? (
              <Pill className="bg-red-700 text-white">{t("Needs attention")}</Pill>
            ) : (
              b && <VerdictBadge verdict={b.verdict} />
            )}
          </div>
          <div className="absolute inset-x-4 bottom-3 text-white">
            <div className="truncate text-2xl font-bold leading-tight">{tripTitle(w)}</div>
            <div className="truncate text-sm text-white/90">
              {w.name && w.name !== tripTitle(w) ? `${w.name} · ` : ""}
              {tripWhen(w, b, flights.find((f) => f.watch_id === w.id))}
            </div>
          </div>
        </div>
        <div className="space-y-3 p-4">
          <div className="flex items-end justify-between gap-3">
            <div className="min-w-0 text-sm text-slate-600 dark:text-slate-300">
              <div className="font-medium">{b ? `${b.origin} → ${b.destination}` : routeLabel(w, prefs)}</div>
              {b && (
                <div className="hint truncate">
                  {[airlinesLabel(b), stopsLabel(b.stops), duration(b.duration_minutes)].filter(Boolean).join(" · ")}
                </div>
              )}
            </div>
            <div className="shrink-0 text-right">
              <div className="text-2xl font-bold leading-none tabular-nums tracking-tight">{price !== null ? money(price, w.booked_at ? "MYR" : b?.currency) : "–"}</div>
              {price !== null && people.people > 1 && <div className="hint mt-1">{t("total, {group}", { group: people.label })}</div>}
            </div>
          </div>
          {!w.booked_at && b && <PriceGauge price={Number(b.price)} seen={daily.filter((x) => x.watch_id === w.id).map((x) => Number(x.min_price))} />}
          {!w.booked_at && (note || noDirect) && <p className="hint">{note ?? t("No direct flights in the last check.")}</p>}
          {!b && !searchActive(w) && !w.booked_at && <p className="hint">{t("No fares yet. They appear after the next check.")}</p>}
          {searchActive(w) ? (
            <SearchProgressBar watch={w} compact />
          ) : (
            w.active && !w.booked_at && w.last_checked_at && (
              <p className="hint flex items-center gap-1.5 text-xs">
                <Icon name="clock" className="h-3.5 w-3.5" />
                {t("Checked {ago}", { ago: ago(w.last_checked_at) })} · {t("Next {when}", { when: until(w.next_check_at) })}
              </p>
            )
          )}
        </div>
      </a>
      {(stays.length > 0 || plan) && (
        <div className="divide-y divide-slate-100 border-t border-slate-100 dark:divide-slate-800 dark:border-slate-800">
          {stays.map((h) => {
            const hb = hotelBest.find((x) => x.hotel_watch_id === h.id);
            return (
              <Line key={h.id} href={`#/hotel/${h.id}`} icon="bed" label={hb ? placeName({ name: hb.hotel_name }) : hotelLabel(h)}>
                {h.booked_at ? t("Booked") : hb ? hotelPrice(hb.total_myr, hb.price_total, hb.currency) : t("Checking")}
              </Line>
            );
          })}
          {plan && (
            <Line href={`#/plan/${plan.id}`} icon="map" label={t("Day plan")}>
              {tn((plan.days ?? []).length, "{n} day", "{n} days")}
            </Line>
          )}
        </div>
      )}
    </article>
  );
}

function Line({ href, icon, label, children }: { href: string; icon: IconName; label: string; children: React.ReactNode }) {
  return (
    <a href={href} className="row py-3 text-sm">
      <Icon name={icon} className="h-5 w-5 text-brand-700 dark:text-brand-500" />
      <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
      <span className="shrink-0 text-slate-600 dark:text-slate-300">{children}</span>
      <Icon name="next" className="h-4 w-4 text-slate-400" />
    </a>
  );
}

function HotelRow({ h, b }: { h: HotelWatch; b: HotelBest | undefined }) {
  const photo = useCityPhoto({ city: h.city });
  return (
    <a href={`#/hotel/${h.id}`} className="card flex gap-3 p-3 active:opacity-90">
      <span className="relative h-20 w-20 shrink-0 overflow-hidden rounded-2xl">
        <PhotoFill photo={photo} icon="bed" />
      </span>
      <span className="min-w-0 flex-1 self-center">
        <span className="block truncate font-bold">{hotelLabel(h)}</span>
        <span className="hint block truncate">{stayDates(h)}</span>
        <span className="mt-1 flex items-center gap-2">
          <span className="font-bold">{b ? hotelPrice(b.total_myr, b.price_total, b.currency) : "–"}</span>
          {h.booked_at ? (
            <span className="hint">{t("Booked on {day}", { day: day(h.booked_at.slice(0, 10), false) })}</span>
          ) : !h.active ? (
            <span className="hint">{t("Paused")}</span>
          ) : (
            b && <VerdictBadge verdict={b.verdict} plain />
          )}
        </span>
        {h.last_status !== "ok" && h.last_error && <span className="block text-xs text-amber-700 dark:text-amber-400">{h.last_error}</span>}
      </span>
    </a>
  );
}
