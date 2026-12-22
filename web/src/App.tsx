import type { Session } from "@supabase/supabase-js";
import { staleAlertIds } from "./lib/alerts";
import { repairPush } from "./lib/push";
import { searchActive } from "./lib/collector";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Alerts } from "./components/Alerts";
import { Connect, NotOwner, SignIn } from "./components/Auth";
import { Explore } from "./components/Explore";
import { HotelDetail } from "./components/HotelDetail";
import { HotelForm } from "./components/HotelForm";
import { PlanDetail, Plans } from "./components/PlanDetail";
import { PlanForm } from "./components/PlanForm";
import { Home } from "./components/Home";
import { Icon, type IconName } from "./components/icons";
import { Settings, settingsTitle } from "./components/Settings";
import { ErrorBox, Skeleton, Spinner } from "./components/ui";
import { WatchDetail } from "./components/WatchDetail";
import { WatchForm } from "./components/WatchForm";
import { connection, must, supabase } from "./lib/supabase";
import { getLang, isLang, setLang, t, useLang } from "./lib/i18n";
import { loadConverters, onConvertersReady, rememberAirports, type NamedAirport } from "./lib/names";
import type { Alert, BestByStops, BestCurrent, DailyPrice, HotelBest, HotelProfile, HotelWatch, Preferences, TripFlight, TripPlan, Watch } from "./lib/types";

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
  hotels: HotelWatch[];
  hotelBest: HotelBest[];
  profiles: HotelProfile[];
  plans: TripPlan[];
  flights: TripFlight[];
}

const EMPTY: Data = {
  prefs: null, watches: [], best: [], byStops: [], daily: [], alerts: [], hotels: [], hotelBest: [], profiles: [], plans: [], flights: [],
};

async function loadAll(): Promise<Data> {
  const db = supabase();
  const since = new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 10);
  const [prefs, watches, best, daily, alerts, hotels, hotelBest, profiles, plans, flights, byStops] = await Promise.all([
    db.from("preferences").select("*").eq("id", 1).maybeSingle(),
    db.from("watches").select("*").order("created_at"),
    db.from("watch_best_current").select("*"),
    db.from("watch_price_daily").select("*").gte("day_myt", since).order("day_myt"),
    db.from("alerts").select("*").order("created_at", { ascending: false }).limit(50),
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
  const [loaded, setLoaded] = useState(false);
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
      setLoaded(true);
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

  // A new screen starts at its top; going back returns to where you were.
  const forward = useRef(false);
  const spots = useRef<Record<string, number>>({});
  const shown = useRef(hash);
  useEffect(() => {
    const onScroll = () => (spots.current[shown.current] = window.scrollY);
    // Links go forward. Anything else (the phone's back gesture, the back button) returns.
    const onClick = (e: MouseEvent) => {
      if ((e.target as Element | null)?.closest?.('a[href^="#"]')) forward.current = true;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("click", onClick, true);
    history.scrollRestoration = "manual";
    return () => {
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("click", onClick, true);
    };
  }, []);
  useLayoutEffect(() => {
    if (shown.current === hash) return;
    shown.current = hash;
    window.scrollTo(0, forward.current ? 0 : spots.current[hash] ?? 0);
    forward.current = false;
  }, [hash]);
  const back = () => {
    // Opened straight from a notification or link: there is nothing to go back to.
    if (history.length > 1) history.back();
    else go("/");
  };

  const signOut = async () => {
    await supabase().auth.signOut();
    setData(EMPTY);
    setLoaded(false);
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

  let title = "";
  // Screens that open on a photo of the place carry their own title.
  let hero = false;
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
  if (!loaded) {
    screen = error ? (
      <button className="btn-primary w-full" onClick={reload} disabled={loading}>
        {t("Try again")}
      </button>
    ) : (
      <Skeleton />
    );
  } else if (parts[0] === "plan" && parts[1] === "new") {
    title = t("New plan");
    screen = planForm();
  } else if (plan && parts[2] === "edit") {
    title = t("Edit plan");
    screen = planForm(plan);
  } else if (plan) {
    hero = true;
    screen = (
      <PlanDetail
        key={plan.id + plan.updated_at}
        plan={plan}
        trip={data.watches.find((w) => w.id === plan.trip_watch_id)}
        prefs={data.prefs}
        flight={data.flights.find((f) => f.watch_id === plan.trip_watch_id)}
        note={planNote?.id === plan.id ? planNote.note : null}
        onEdit={() => go(`/plan/${plan.id}/edit`)}
        onDeleted={async () => { await reload(); go("/plan"); }}
      />
    );
  } else if (tab === "plan") {
    title = t("Day plans");
    screen = <Plans plans={data.plans} watches={data.watches} />;
  } else if (parts[0] === "hotel" && parts[1] === "new") {
    title = t("Find a hotel");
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
    hero = true;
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
    title = t("New trip");
    screen = (
      <WatchForm
        prefs={data.prefs}
        onCancel={() => go("/")}
        onSaved={async (id, note) => { setWatchNote({ id, note }); await reload(); go(`/watch/${id}`); }}
      />
    );
  } else if (watch && parts[2] === "edit") {
    title = t("Edit trip");
    screen = (
      <WatchForm
        watch={watch}
        prefs={data.prefs}
        onCancel={() => go(`/watch/${watch.id}`)}
        onSaved={async (id, note) => { setWatchNote({ id, note }); await reload(); go(`/watch/${id}`); }}
      />
    );
  } else if (watch) {
    hero = true;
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
        plan={data.plans.find((p) => p.trip_watch_id === watch.id)}
        flight={data.flights.find((f) => f.watch_id === watch.id)}
      />
    );
  } else if (tab === "explore") {
    title = t("Explore");
    screen = <Explore prefs={data.prefs} onWatched={async (id) => { await reload(); go(`/watch/${id}`); }} />;
  } else if (tab === "alerts") {
    title = t("Alerts");
    screen = <Alerts alerts={data.alerts} watches={data.watches} onChanged={reload} autoDays={data.prefs?.alert_auto_dismiss_days} />;
  } else if (tab === "settings") {
    title = settingsTitle(parts[1]);
    screen = data.prefs ? <Settings page={parts[1]} prefs={data.prefs} onSaved={reload} onSignOut={signOut} /> : <Spinner />;
  } else {
    screen = (
      <Home
        watches={data.watches}
        best={data.best}
        byStops={data.byStops}
        daily={data.daily}
        prefs={data.prefs}
        hotels={data.hotels}
        hotelBest={data.hotelBest}
        plans={data.plans}
        flights={data.flights}
      />
    );
  }

  const root = !parts[0] || ["alerts", "explore"].includes(parts[0]) || (["plan", "settings"].includes(parts[0]) && !parts[1]);
  const known = root || hero || !!title;
  const home = !known || !parts[0];
  const nav: { to: string; label: string; icon: IconName; badge?: number }[] = [
    { to: "/", label: t("Trips"), icon: "home" },
    { to: "/explore", label: t("Explore"), icon: "compass" },
    { to: "/plan", label: t("Plans"), icon: "map" },
    { to: "/alerts", label: t("Alerts"), icon: "bell", badge: unread },
    { to: "/settings", label: t("Settings"), icon: "gear" },
  ];
  const showNav = root || home;
  const spinner = loading && loaded && <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-brand-600" role="status" aria-label={t("Loading")} />;

  return (
    <div className={`mx-auto flex min-h-screen max-w-xl flex-col ${showNav ? "pb-28" : "pb-4"}`}>
      {hero && loaded ? (
        <div className="fixed inset-x-0 top-0 z-30 mx-auto flex max-w-xl items-center justify-between px-4 pt-[max(env(safe-area-inset-top),0.75rem)]">
          <button className="flex h-11 w-11 items-center justify-center rounded-full bg-white/90 text-slate-900 shadow-sm backdrop-blur" aria-label={t("Back")} onClick={back}>
            <Icon name="back" />
          </button>
          {loading && <span className="rounded-full bg-white/90 p-2.5">{spinner}</span>}
        </div>
      ) : (
        !home && (
          <header className="sticky top-0 z-20 flex items-center gap-2 bg-slate-50/90 px-4 pb-2 pt-[max(env(safe-area-inset-top),0.75rem)] backdrop-blur dark:bg-slate-950/90">
            {!root && (
              <button className="-ml-2 flex h-11 w-11 items-center justify-center rounded-full" aria-label={t("Back")} onClick={back}>
                <Icon name="back" />
              </button>
            )}
            <h1 className={`flex-1 font-bold tracking-tight ${root ? "py-1.5 text-[28px] leading-tight" : "text-lg"}`}>{title}</h1>
            {spinner}
          </header>
        )
      )}
      <main className={`flex-1 space-y-4 px-4 ${home ? "pt-[max(env(safe-area-inset-top),1rem)]" : ""}`}>
        <ErrorBox error={error} />
        {screen}
      </main>
      {showNav && (
        <nav className="fixed inset-x-0 bottom-0 z-20 border-t border-slate-200/70 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur dark:border-slate-800 dark:bg-slate-900/95">
          <div className="mx-auto flex max-w-xl">
            {nav.map((n) => {
              const active = n.to === "/" ? home : !home && tab === n.to.slice(1);
              return (
                <a
                  key={n.to}
                  href={`#${n.to}`}
                  aria-current={active ? "page" : undefined}
                  className={`flex flex-1 flex-col items-center gap-0.5 pb-2 pt-2 text-xs font-semibold ${active ? "text-brand-700 dark:text-brand-500" : "text-slate-500 dark:text-slate-400"}`}
                >
                  <span className={`relative flex h-8 w-14 items-center justify-center rounded-full ${active ? "bg-brand-50 dark:bg-brand-900" : ""}`}>
                    <Icon name={n.icon} className="h-6 w-6" />
                    {!!n.badge && (
                      <span className="absolute right-1.5 top-0 min-w-4.5 rounded-full bg-mango-400 px-1 text-center text-[11px] font-bold leading-[18px] text-slate-950">{n.badge}</span>
                    )}
                  </span>
                  {n.label}
                </a>
              );
            })}
          </div>
        </nav>
      )}
    </div>
  );
}
