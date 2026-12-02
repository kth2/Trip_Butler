import { ago, money, stopsLabel, tripDates, until, airlinesLabel } from "../lib/format";
import type { BestCurrent, CollectorRun, DailyPrice, Preferences, Watch } from "../lib/types";
import { PriceChart } from "./PriceChart";
import { Empty, VerdictBadge } from "./ui";

export function routeLabel(w: Watch, prefs: Preferences | null): string {
  const origins = w.origins?.length ? w.origins : prefs?.default_origins ?? [];
  return `${origins.join("/") || "?"} → ${w.destination ?? "?"}`;
}

export function Radar({
  watches,
  best,
  daily,
  prefs,
  lastRun,
  onOpen,
  onAdd,
}: {
  watches: Watch[];
  best: BestCurrent[];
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
          Pick your departure airports in <a className="font-semibold underline" href="#/settings">Settings</a>, or set them on each watch.
        </div>
      )}
      {watches.length === 0 ? (
        <Empty title="No routes watched yet">
          Add a route and the radar starts collecting prices on the next check.
          <div className="mt-3">
            <button className="btn-primary" onClick={onAdd}>
              Add a route
            </button>
          </div>
        </Empty>
      ) : (
        watches.map((w) => {
          const b = best.find((x) => x.watch_id === w.id);
          const d = daily.filter((x) => x.watch_id === w.id).slice(-30);
          return (
            <button key={w.id} className="card block w-full text-left" onClick={() => onOpen(w.id)}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="truncate text-lg font-semibold">{routeLabel(w, prefs)}</div>
                  <div className="hint truncate">
                    {w.name ? `${w.name} · ` : ""}
                    {w.trip_type === "one_way" ? "One way" : "Return"}
                    {w.booked_at ? " · booked" : !w.active && " · paused"}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="text-xl font-bold">{b ? money(b.price, b.currency) : "–"}</div>
                  {b && <VerdictBadge verdict={b.verdict} confidence={b.confidence} />}
                </div>
              </div>
              {b && (
                <div className="hint mt-2">
                  Cheapest last check: {tripDates(b.depart_date, b.return_date)} · {airlinesLabel(b)}{" "}
                  {stopsLabel(b.stops) && `· ${stopsLabel(b.stops)}`}
                </div>
              )}
              {d.length > 1 && (
                <div className="mt-2">
                  <PriceChart daily={d} height={44} compact />
                </div>
              )}
              <div className="hint mt-2 flex justify-between">
                <span>
                  {w.last_status === "config_error" ? (
                    <span className="text-red-600 dark:text-red-400">Needs attention</span>
                  ) : (
                    `Checked ${ago(w.last_checked_at)}`
                  )}
                </span>
                <span>{w.booked_at ? "Booked" : w.active ? `Next ${until(w.next_check_at)}` : "Paused"}</span>
              </div>
            </button>
          );
        })
      )}
      <p className="hint px-1 text-center">
        Collector: {lastRun ? `${lastRun.status}, ${ago(lastRun.started_at)}` : "hasn't run yet"}
      </p>
    </div>
  );
}
