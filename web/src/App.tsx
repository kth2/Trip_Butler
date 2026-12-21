import type { Session } from "@supabase/supabase-js";
import { staleAlertIds } from "./lib/alerts";
import { repairPush } from "./lib/push";
import { searchActive } from "./lib/collector";
import { useCallback, useEffect, useState } from "react";
import { Alerts } from "./components/Alerts";
import { Connect, NotOwner, SignIn } from "./components/Auth";
import { Explore } from "./components/Explore";
import { HotelDetail } from "./components/HotelDetail";
import { HotelForm } from "./components/HotelForm";
import { PlanDetail, Plans } from "./components/PlanDetail";
import { PlanForm } from "./components/PlanForm";
import { Radar } from "./components/Radar";
import { Settings } from "./components/Settings";
import { ErrorBox, Spinner } from "./components/ui";
import { WatchDetail } from "./components/WatchDetail";
import { WatchForm } from "./components/WatchForm";
import { connection, must, supabase } from "./lib/supabase";
import { getLang, isLang, setLang, t, useLang } from "./lib/i18n";
import { loadConverters, onConvertersReady, rememberAirports, type NamedAirport } from "./lib/names";
import type { Alert, BestByStops, BestCurrent, CollectorRun, DailyPrice, HotelBest, HotelProfile, HotelWatch, Preferences, TripFlight, TripPlan, Watch } from "./lib/types";

function useHash(): [string, (h: string) => void] {
  const [hash, setHash] = useState(() => window.location.hash.replace(/^#/, "") || "/");
  useEffect(() => {
    const on = () => setHash(window.location.hash.replace(/^#/, "") || "/");
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return [hash, (h: string) => (window.location.hash = h)];
}

interface Data {
  prefs: Preferences | null;
  watches: Watch[];
  best: BestCurrent[];
  byStops: BestByStops[];
  daily: DailyPrice[];
  alerts: Alert[];
  lastRun: CollectorRun | null;
  hotels: HotelWatch[];
  hotelBest: HotelBest[];
  profiles: HotelProfile[];
  plans: TripPlan[];
  flights: TripFlight[];
}

const EMPTY: Data = {
  prefs: null, watches: [], best: [], byStops: [], daily: [], alerts: [], lastRun: null, hotels: [], hotelBest: [], profiles: [], plans: [], flights: [],
};

async function loadAll(): Promise<Data> {
  const db = supabase();
  const since = new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 10);
  const [prefs, watches, best, daily, alerts, runs, hotels, hotelBest, profiles, plans, flights, byStops] = await Promise.all([
    db.from("preferences").select("*").eq("id", 1).maybeSingle(),
    db.from("watches").select("*").order("created_at"),
    db.from("watch_best_current").select("*"),
    db.from("watch_price_daily").select("*").gte("day_myt", since).order("day_myt"),
    db.from("alerts").select("*").order("created_at", { ascending: false }).limit(50),
    db.from("collector_runs").select("*").order("started_at", { ascending: false }).limit(1),
    db.from("hotel_watches").select("*").order("checkin"),
    db.from("hotel_best_current").select("*"),
    db.from("hotel_profiles").select("*"),
    db.from("trip_plans").select("*").order("start_date"),
    db.from("trip_flight_times").select("*"),
    db.from("watch_best_by_stops").select("*"),
  ]);
  const prefRow = must(prefs) as Preferences | null;
  await syncLanguage(prefRow);
  const watchList = must(watches) as Watch[];
  await loadAirportNames(watchList);
  return {
    prefs: prefRow,
    watches: watchList,
    best: must(best) as BestCurrent[],
    byStops: (byStops.error ? [] : byStops.data) as BestByStops[],
    daily: must(daily) as DailyPrice[],
    alerts: await clearStaleAlerts(must(alerts) as Alert[], prefRow?.alert_auto_dismiss_days ?? 3),
    lastRun: ((must(runs) as CollectorRun[]) ?? [])[0] ?? null,
    hotels: must(hotels) as HotelWatch[],
    hotelBest: must(hotelBest) as HotelBest[],
    // Before the database update these tables don't exist yet; the rest of the app still works.
    profiles: (profiles.error ? [] : profiles.data) as HotelProfile[],
    plans: (plans.error ? [] : plans.data) as TripPlan[],
    flights: (flights.error ? [] : flights.data) as TripFlight[],
  };
}

/** The language saved in Settings wins; a Chinese choice made on the sign-in
 * screen is saved the first time, while the saved one is still the default. */
async function syncLanguage(prefs: Preferences | null): Promise<void> {
  const saved = prefs?.language;
  if (!prefs || !isLang(saved)) return;
  if (saved === "en" && getLang() !== "en") {
    const { error } = await supabase().from("preferences").update({ language: getLang() }).eq("id", 1);
    if (!error) prefs.language = getLang();
    return;
  }
  setLang(saved);
}

/** City names for the airports your routes use, so a route can say where it goes. */
async function loadAirportNames(watches: Watch[]): Promise<void> {
  const codes = [...new Set(watches.flatMap((w) => [w.destination, ...(w.origins ?? [])]).filter(Boolean))] as string[];
  if (!codes.length) return;
  const { data, error } = await supabase().from("airports").select("*").in("iata_code", codes);
  if (!error) rememberAirports((data ?? []) as NamedAirport[]);
}

/** Alerts left open past the setting are dismissed, so they don't pile up. */
async function clearStaleAlerts(alerts: Alert[], days: number): Promise<Alert[]> {
  const ids = staleAlertIds(alerts, days);
  if (ids.length === 0) return alerts;
  const at = new Date().toISOString();
  const { error } = await supabase().from("alerts").update({ dismissed_at: at }).in("id", ids);
  if (error) return alerts;
  return alerts.map((a) => (ids.includes(a.id) ? { ...a, dismissed_at: at } : a));
}

export default function App() {
  const lang = useLang();
  const [, setNamesReady] = useState(0);
  useEffect(() => onConvertersReady(() => setNamesReady((n) => n + 1)), []);
  useEffect(() => {
    document.documentElement.lang = lang === "zh-Hans" ? "zh-CN" : lang === "zh-Hant" ? "zh-TW" : "en";
    if (lang !== "en") loadConverters();
  }, [lang]);
  const [connected, setConnected] = useState(() => connection() !== null);
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [owner, setOwner] = useState<boolean | null>(null);
  const [data, setData] = useState<Data>(EMPTY);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hash, go] = useHash();
  const [planNote, setPlanNote] = useState<{ id: string; note: string | null } | null>(null);
  const [watchNote, setWatchNote] = useState<{ id: string; note: string | null } | null>(null);

  useEffect(() => {
    if (!connected) return;
    const db = supabase();
    db.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = db.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, [connected]);

  useEffect(() => {
    if (!session) return setOwner(null);
    supabase()
      .rpc("claim_ownership")
      .then(({ data, error }) => {
        if (error) setError(error.message);
        setOwner(!!data);
      });
  }, [session?.user.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      setData(await loadAll());
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (owner) reload();
    // A phone whose notification subscription expired gets a fresh one quietly.
    if (owner) repairPush().catch(() => undefined);
  }, [owner, reload]);

  // While a route is being searched, follow its progress bar and pick up its prices.
  const searching = data.watches.some((w) => searchActive(w));
  useEffect(() => {
    if (!owner || !searching) return;
    const t = setTimeout(reload, 5000);
    return () => clearTimeout(t);
  }, [owner, searching, data, reload]);

  useEffect(() => {
    const onVisible = () => document.visibilityState === "visible" && owner && reload();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [owner, reload]);

  const signOut = async () => {
    await supabase().auth.signOut();
    setData(EMPTY);
    go("/");
  };

  if (!connected) return <Connect onDone={() => setConnected(true)} />;
  if (session === undefined) return <Spinner />;
  if (!session) return <SignIn />;
  if (owner === null) return <Spinner label={t("Checking your account")} />;
  if (!owner) return <NotOwner onSignOut={signOut} />;

  const [path, query = ""] = hash.split("?");
  const parts = path.split("/").filter(Boolean);
  const hotel = parts[0] === "hotel" ? data.hotels.find((h) => h.id === parts[1]) : undefined;
  const tab = parts[0] ?? "radar";
  const plan = parts[0] === "plan" ? data.plans.find((p) => p.id === parts[1]) : undefined;
  const watch = parts[0] === "watch" ? data.watches.find((w) => w.id === parts[1]) : undefined;
  const unread = data.alerts.filter((a) => !a.dismissed_at).length;

  let title = t("Flight radar");
  let screen: React.ReactNode;
  const planForm = (p?: TripPlan) => {
    const q = new URLSearchParams(query);
    return (
      <PlanForm
        plan={p}
        tripId={q.get("trip") ?? undefined}
        hotelId={q.get("hotel") ?? undefined}
        watches={data.watches}
        best={data.best}
        hotels={data.hotels}
        hotelBest={data.hotelBest}
        profiles={data.profiles}
        flights={data.flights}
        prefs={data.prefs}
        onCancel={() => history.back()}
        onSaved={async (id, note) => {
          setPlanNote({ id, note });
          await reload();
          if (p) history.back();
          else window.location.replace(`#/plan/${id}`);
        }}
      />
    );
  };
  if (parts[0] === "plan" && parts[1] === "new") {
    title = t("New plan");
    screen = planForm();
  } else if (plan && parts[2] === "edit") {
    title = t("Edit plan");
    screen = planForm(plan);
  } else if (plan) {
    title = t("Plan");
    screen = (
      <PlanDetail
        key={plan.id + plan.updated_at}
        plan={plan}
        prefs={data.prefs}
        flight={data.flights.find((f) => f.watch_id === plan.trip_watch_id)}
        note={planNote?.id === plan.id ? planNote.note : null}
        onEdit={() => go(`/plan/${plan.id}/edit`)}
        onDeleted={async () => { await reload(); go("/plan"); }}
      />
    );
  } else if (tab === "plan") {
    title = t("Day plans");
    screen = <Plans plans={data.plans} onOpen={(id) => go(`/plan/${id}`)} onAdd={() => go("/plan/new")} />;
  } else if (parts[0] === "hotel" && parts[1] === "new") {
    title = t("Watch hotels");
    screen = (
      <HotelForm
        tripId={new URLSearchParams(query).get("trip") ?? undefined}
        watches={data.watches}
        best={data.best}
        flights={data.flights}
        prefs={data.prefs}
        onCancel={() => history.back()}
        onSaved={async (id) => { await reload(); go(`/hotel/${id}`); }}
      />
    );
  } else if (hotel && parts[2] === "edit") {
    title = t("Edit hotel watch");
    screen = (
      <HotelForm
        hotel={hotel}
        watches={data.watches}
        best={data.best}
        flights={data.flights}
        prefs={data.prefs}
        onCancel={() => go(`/hotel/${hotel.id}`)}
        onSaved={async () => { await reload(); go(`/hotel/${hotel.id}`); }}
      />
    );
  } else if (hotel) {
    title = t("Hotel");
    screen = (
      <HotelDetail
        key={hotel.id}
        hotel={hotel}
        best={data.hotelBest.find((b) => b.hotel_watch_id === hotel.id)}
        trip={data.watches.find((w) => w.id === hotel.trip_watch_id)}
        prefs={data.prefs}
        profiles={data.profiles}
        onEdit={() => go(`/hotel/${hotel.id}/edit`)}
        onChanged={reload}
        onDeleted={async () => { await reload(); go("/"); }}
      />
    );
  } else if (parts[0] === "new") {
    title = t("New route");
    screen = (
      <WatchForm
        prefs={data.prefs}
        onCancel={() => go("/")}
        onSaved={async (id, note) => { setWatchNote({ id, note }); await reload(); go(`/watch/${id}`); }}
      />
    );
  } else if (watch && parts[2] === "edit") {
    title = t("Edit route");
    screen = (
      <WatchForm
        watch={watch}
        prefs={data.prefs}
        onCancel={() => go(`/watch/${watch.id}`)}
        onSaved={async (id, note) => { setWatchNote({ id, note }); await reload(); go(`/watch/${id}`); }}
      />
    );
  } else if (watch) {
    title = t("Route");
    screen = (
      <WatchDetail
        key={watch.id}
        watch={watch}
        best={data.best.find((b) => b.watch_id === watch.id)}
        byStops={data.byStops.filter((b) => b.watch_id === watch.id)}
        prefs={data.prefs}
        note={watchNote?.id === watch.id ? watchNote.note : null}
        onEdit={() => go(`/watch/${watch.id}/edit`)}
        onChanged={reload}
        onDeleted={async () => { await reload(); go("/"); }}
        hotels={data.hotels.filter((h) => h.trip_watch_id === watch.id)}
        hotelBest={data.hotelBest}
        onAddHotel={() => go(`/hotel/new?trip=${watch.id}`)}
      />
    );
  } else if (tab === "explore") {
    title = t("Explore");
    screen = <Explore prefs={data.prefs} onWatched={async (id) => { await reload(); go(`/watch/${id}`); }} />;
  } else if (tab === "alerts") {
    title = t("Alerts");
    screen = <Alerts alerts={data.alerts} onChanged={reload} autoDays={data.prefs?.alert_auto_dismiss_days} />;
  } else if (tab === "settings") {
    title = t("Settings");
    screen = data.prefs ? <Settings prefs={data.prefs} onSaved={reload} onSignOut={signOut} /> : <Spinner />;
  } else {
    screen = (
      <Radar
        watches={data.watches}
        best={data.best}
        byStops={data.byStops}
        daily={data.daily}
        prefs={data.prefs}
        lastRun={data.lastRun}
        onOpen={(id) => go(`/watch/${id}`)}
        onAdd={() => go("/new")}
        hotels={data.hotels}
        hotelBest={data.hotelBest}
        onOpenHotel={(id) => go(`/hotel/${id}`)}
        onAddHotel={() => go("/hotel/new")}
      />
    );
  }

  const NavItem = ({ to, label, icon, badge }: { to: string; label: string; icon: string; badge?: number }) => {
    const active = to === "/" ? !["alerts", "settings", "explore", "plan"].includes(tab) : tab === to.slice(1);
    return (
      <a
        href={`#${to}`}
        className={`relative flex flex-1 flex-col items-center gap-0.5 py-2 text-xs font-medium ${
          active ? "text-brand-700 dark:text-brand-500" : "text-slate-500"
        }`}
      >
        <span className="text-xl leading-none" aria-hidden>
          {icon}
        </span>
        {label}
        {!!badge && (
          <span className="absolute right-[30%] top-1 rounded-full bg-red-600 px-1.5 text-[10px] text-white">{badge}</span>
        )}
      </a>
    );
  };

  const isRoot = !parts[0] || ["alerts", "settings", "radar", "explore"].includes(parts[0]) || (parts[0] === "plan" && !parts[1]);
  return (
    <div className="mx-auto min-h-screen max-w-xl pb-24">
      <header className="sticky top-0 z-20 flex items-center gap-2 bg-slate-50/90 px-4 pb-2 pt-[max(env(safe-area-inset-top),0.75rem)] backdrop-blur dark:bg-[#0b1220]/90">
        {!isRoot && (
          <button className="-ml-2 rounded-lg px-2 py-1 text-2xl leading-none" aria-label={t("Back")} onClick={() => history.back()}>
            ‹
          </button>
        )}
        <h1 className="flex-1 text-xl font-bold">{title}</h1>
        {loading && <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-brand-600" />}
        {tab !== "settings" && tab !== "explore" && parts[0] !== "new" && parts[0] !== "hotel" && parts[0] !== "plan" && !parts[2] && (
          <button className="btn-primary px-3 py-1.5 text-sm" onClick={() => go("/new")}>
            {t("+ Route")}
          </button>
        )}
      </header>
      <main className="space-y-3 px-4">
        <ErrorBox error={error} />
        {screen}
      </main>
      <nav className="fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur dark:border-slate-800 dark:bg-slate-950/95">
        <div className="mx-auto flex max-w-xl">
          <NavItem to="/" label={t("Radar")} icon="◎" />
          <NavItem to="/explore" label={t("Explore")} icon="✈︎" />
          <NavItem to="/plan" label={t("Plans")} icon="🗺︎" />
          <NavItem to="/alerts" label={t("Alerts")} icon="🔔" badge={unread} />
          <NavItem to="/settings" label={t("Settings")} icon="⚙︎" />
        </div>
      </nav>
    </div>
  );
}
