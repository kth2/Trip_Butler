import { ago, airlinesLabel, duration, money, stopsLabel, tripDates, until } from "../lib/format";
import { stopChoices, tradeOff } from "../lib/stops";
import type { BestByStops, BestCurrent, CollectorRun, DailyPrice, HotelBest, HotelWatch, Preferences, Watch } from "../lib/types";
import { hotelLabel, hotelPrice, stayDates } from "./HotelDetail";
import { PriceChart } from "./PriceChart";
import { SearchProgressBar } from "./SearchProgressBar";
import { searchActive } from "../lib/collector";
import { ChoiceTags, Empty, VerdictBadge } from "./ui";
import { t, tn } from "../lib/i18n";
import { cityOf, placeName } from "../lib/names";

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

export function Radar({
  watches,
  best,
  byStops = [],
  daily,
  prefs,
  lastRun,
  onOpen,
  onAdd,
  hotels = [],
  hotelBest = [],
  onOpenHotel,
  onAddHotel,
}: {
  hotels?: HotelWatch[];
  hotelBest?: HotelBest[];
  onOpenHotel?: (id: string) => void;
  onAddHotel?: () => void;
  watches: Watch[];
  best: BestCurrent[];
  byStops?: BestByStops[];
  daily: DailyPrice[];
  prefs: Preferences | null;
  lastRun: CollectorRun | null;
  onOpen: (id: string) => void;
  onAdd: () => void;
}) {
  const needsOrigins = prefs && prefs.default_origins.length === 0 && watches.some((w) => !w.origins?.length);
  return (
    <div className="space-y-3">
      {needsOrigins && (
        <div className="card border-l-4 border-amber-400 text-sm">
          {t("Pick your departure airports in Settings, or set them on each watch.")}{" "}
          <a className="font-semibold underline" href="#/settings">
            {t("Settings")}
          </a>
        </div>
      )}
      {watches.length === 0 ? (
        <Empty title={t("No routes watched yet")}>
          {t("Add a route and the radar starts collecting prices on the next check.")}
          <div className="mt-3">
            <button className="btn-primary" onClick={onAdd}>
              {t("Add a route")}
            </button>
          </div>
        </Empty>
      ) : (
        watches.map((w) => {
          const b = best.find((x) => x.watch_id === w.id);
          const d = daily.filter((x) => x.watch_id === w.id).slice(-30);
          const kinds = byStops.filter((x) => x.watch_id === w.id);
          const choices = stopChoices(kinds);
          const noDirect = kinds.length > 0 && !kinds.some((x) => x.leg_stops === 0) && (w.max_stops ?? prefs?.max_stops) !== "non_stop";
          const note = tradeOff(choices);
          return (
            <button key={w.id} className="card block w-full text-left" onClick={() => onOpen(w.id)}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="truncate text-lg font-semibold">{routeLabel(w, prefs)}</div>
                  <div className="hint truncate">
                    {cityOf(w.destination) ? `${cityOf(w.destination)} · ` : ""}
                    {w.name ? `${w.name} · ` : ""}
                    {w.trip_type === "one_way" ? t("One way") : t("Return")}
                    {w.booked_at ? ` · ${t("booked")}` : !w.active && ` · ${t("paused")}`}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="text-xl font-bold">{b ? money(b.price, b.currency) : "–"}</div>
                  {b && group(w, prefs).people > 1 && <div className="hint">{t("total, {group}", { group: group(w, prefs).label })}</div>}
                  {b && <VerdictBadge verdict={b.verdict} confidence={b.confidence} />}
                </div>
              </div>
              {choices.length > 0 ? (
                <div className="mt-2 space-y-1">
                  {choices.map((c) => (
                    <div key={c.row.leg_stops} className="flex items-center gap-2 text-sm">
                      <span className="w-16 shrink-0 font-medium">{c.label}</span>
                      <span className="shrink-0 font-semibold">{money(c.row.price, c.row.currency)}</span>
                      <span className="hint min-w-0 flex-1 truncate">
                        {duration(c.row.duration_minutes)} · {airlinesLabel(c.row)}
                      </span>
                      <ChoiceTags cheapest={c.cheapest} fastest={c.fastest} />
                    </div>
                  ))}
                  {note && <div className="hint">{note}</div>}
                  {noDirect && <div className="hint">{t("No direct flights in the last check.")}</div>}
                </div>
              ) : b && (
                <div className="hint mt-2">
                  {t("Cheapest last check:")} {tripDates(b.depart_date, b.return_date)} · {airlinesLabel(b)}{" "}
                  {stopsLabel(b.stops) && `· ${stopsLabel(b.stops)}`}
                  {noDirect && <div>{t("No direct flights in the last check.")}</div>}
                </div>
              )}
              {d.length > 1 && (
                <div className="mt-2">
                  <PriceChart daily={d} height={44} compact />
                </div>
              )}
              {searchActive(w) ? (
                <div className="mt-2">
                  <SearchProgressBar watch={w} compact />
                </div>
              ) : (
                <div className="hint mt-2 flex justify-between">
                  <span>
                    {w.last_status === "config_error" ? (
                    <span className="text-red-600 dark:text-red-400">{t("Needs attention")}</span>
                  ) : (
                    t("Checked {ago}", { ago: ago(w.last_checked_at) })
                  )}
                </span>
                  <span>{w.booked_at ? t("Booked") : w.active ? t("Next {when}", { when: until(w.next_check_at) }) : t("Paused")}</span>
                </div>
              )}
            </button>
          );
        })
      )}
      <div className="flex items-center justify-between px-1 pt-2">
        <h2 className="text-base font-semibold">{t("Hotels")}</h2>
        {onAddHotel && (
          <button className="btn-ghost px-3 py-1.5 text-sm" onClick={onAddHotel}>
            {t("+ Hotel")}
          </button>
        )}
      </div>
      {hotels.length === 0 ? (
        <p className="hint px-1">{t("Watch hotel prices for a trip's dates. Open a route and tap \"Watch hotels for this trip\", or use + Hotel.")}</p>
      ) : (
        hotels.map((h) => {
          const b = hotelBest.find((x) => x.hotel_watch_id === h.id);
          return (
            <button key={h.id} className="card block w-full text-left" onClick={() => onOpenHotel?.(h.id)}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="truncate text-lg font-semibold">{hotelLabel(h)}</div>
                  <div className="hint truncate">
                    {h.name ? `${h.name} · ` : ""}
                    {stayDates(h)}
                    {h.booked_at ? ` · ${t("booked")}` : !h.active ? ` · ${t("paused")}` : ""}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="text-xl font-bold">{b ? hotelPrice(b.total_myr, b.price_total, b.currency) : "–"}</div>
                  {b && <VerdictBadge verdict={b.verdict} confidence={b.confidence} />}
                </div>
              </div>
              {b && (
                <div className="hint mt-2 truncate">
                  {t("Cheapest:")} {placeName({ name: b.hotel_name })}
                  {b.stars ? ` · ${b.stars}★` : ""}
                  {b.nightly_myr ? ` · ${t("{price} a night", { price: hotelPrice(b.nightly_myr, b.price_nightly ?? 0, b.currency) })}` : ""}
                </div>
              )}
              <div className="hint mt-2 flex justify-between">
                <span>{h.last_status === "ok" || !h.last_error ? t("Checked {ago}", { ago: ago(h.last_checked_at) }) : <span className="text-amber-700 dark:text-amber-400">{h.last_error}</span>}</span>
                <span>{h.booked_at ? t("Booked") : h.active ? t("Next {when}", { when: until(h.next_check_at) }) : t("Paused")}</span>
              </div>
            </button>
          );
        })
      )}
      <p className="hint px-1 text-center">
        {t("Collector:")} {lastRun ? `${t(lastRun.status)}, ${ago(lastRun.started_at)}` : t("hasn't run yet")}
      </p>
    </div>
  );
}
