import { getLang, LANGS, setLang, t, tk, tn, useLang, type Lang } from "../lib/i18n";
import { useEffect, useState } from "react";
import { currentSubscription, repairPush, disablePush, enablePush, pushSupported } from "../lib/push";
import { DEFAULT_SITES, type BookingSite } from "../lib/booking";
import { KINDS } from "../lib/planner";
import { must, supabase } from "../lib/supabase";
import type { Preferences } from "../lib/types";
import { startCollector, startStatusText, type StartStatus } from "../lib/collector";
import { AirlinePicker, airlineRuleText } from "./AirlinePicker";
import { OriginChips, useDepartureAirports } from "./AirportPicker";
import { ago, money } from "../lib/format";
import { BUNDLED } from "../lib/photos";
import { Icon, type IconName } from "./icons";
import { BottomBar, ButtonGroup, Chip, ErrorBox, Field, RowButton, RowGroup, Section, Stepper, Toggle } from "./ui";

type Draft = Record<string, string | boolean | string[]>;

const NUMERIC: { key: keyof Preferences; label: string; hint?: string; nullable?: boolean; section: string }[] = [
  { key: "adults", label: tk("Adults"), section: "trav" },
  { key: "children", label: tk("Children (2–11)"), section: "trav" },
  { key: "infants_in_seat", label: tk("Infants with seat"), section: "trav" },
  { key: "infants_on_lap", label: tk("Infants on lap"), section: "trav" },
  { key: "budget_myr", label: tk("Budget per trip (RM)"), hint: tk("Empty = flexible, best value"), nullable: true, section: "trip" },
  { key: "trip_nights_min", label: tk("Shortest trip (nights)"), hint: tk("Empty = flexible"), nullable: true, section: "trip" },
  { key: "trip_nights_max", label: tk("Longest trip (nights)"), hint: tk("Empty = flexible"), nullable: true, section: "trip" },
  { key: "window_start_days", label: tk("Watch from (days ahead)"), section: "trip" },
  { key: "window_end_days", label: tk("Watch until (days ahead)"), section: "trip" },
  { key: "checked_bags", label: tk("Checked bags each"), section: "trip" },
  { key: "buy_percentile", label: tk("Buy when in cheapest (%)"), hint: tk("Of fares seen for that route and month"), section: "engine" },
  { key: "min_comparable_medium", label: tk("Fares needed for a verdict"), section: "engine" },
  { key: "min_comparable_high", label: tk("Fares needed for high confidence"), section: "engine" },
  { key: "history_days", label: tk("Compare with last (days)"), section: "engine" },
  { key: "checked_bag_fee_myr", label: tk("Checked bag fee estimate (RM)"), hint: tk("Per bag, per person, per flight"), section: "engine" },
  { key: "stop_penalty_myr", label: tk("Cost of each stop (RM)"), hint: tk("Makes direct flights win ties"), section: "engine" },
  { key: "alert_cooldown_hours", label: tk("Quiet time between alerts (h)"), section: "alerts" },
  { key: "alert_min_drop_pct", label: tk("Alert again sooner if price drops (%)"), section: "alerts" },
  { key: "alert_auto_dismiss_days", label: tk("Clear alerts after (days)"), hint: tk("0 = keep until you dismiss them"), section: "alerts" },
  { key: "stay_checkin_hour", label: tk("Hotel check-in from (hour)"), hint: tk("24-hour clock, e.g. 15"), section: "stay" },
  { key: "stay_checkout_hour", label: tk("Hotel check-out by (hour)"), hint: tk("e.g. 12"), section: "stay" },
  { key: "stay_night_before_hour", label: tk("Book the night before if landing before (hour)"), hint: tk("0 = never"), section: "stay" },
  { key: "airport_buffer_minutes", label: tk("Leave for the airport before take-off (min)"), hint: tk("Travel to the airport plus check-in"), section: "stay" },
  { key: "arrival_transfer_minutes", label: tk("From landing to the hotel (min)"), hint: tk("Immigration, bags and the ride"), section: "stay" },
  { key: "plan_day_start_hour", label: tk("Day plans start (hour)"), section: "plan" },
  { key: "plan_day_end_hour", label: tk("Day plans end (hour)"), section: "plan" },
  { key: "plan_stops_per_day", label: tk("Places a day"), hint: tk("Arrival and departure days get half"), section: "plan" },
  { key: "plan_radius_km", label: tk("How far from the hotel (km)"), section: "plan" },
  { key: "searches_per_check", label: tk("Searches per check"), hint: tk("More covers more dates but asks Google more often"), section: "load" },
  { key: "results_per_search", label: tk("Fares kept per search"), section: "load" },
];

/** Settings are split into short pages; the first screen shows what each is set to. */
const PAGES: Record<string, string> = {
  language: tk("Language"),
  you: tk("You and your airport"),
  trip: tk("How you like to fly"),
  airlines: tk("Airlines"),
  alerts: tk("Notifications"),
  hotels: tk("Hotels"),
  plans: tk("Day plans"),
  deals: tk("What counts as a good price"),
  checks: tk("Price checks"),
  photos: tk("Photo credits"),
};

export function settingsTitle(page: string | undefined): string {
  return t((page && PAGES[page]) || "Settings");
}

function toDraft(p: Preferences): Draft {
  const d: Draft = {};
  for (const [k, v] of Object.entries(p)) {
    if (k === "booking_sites" || k === "language") continue;
    d[k] = Array.isArray(v) ? v.map(String) : typeof v === "boolean" ? v : v === null ? "" : String(v);
  }
  d.flexible_nights_options = p.flexible_nights_options.join(", ");
  return d;
}

export function Settings({ page, prefs, onSaved, onSignOut }: { page?: string; prefs: Preferences; onSaved: () => void; onSignOut: () => void }) {
  const [d, setD] = useState<Draft>(toDraft(prefs));
  const [error, setError] = useState<string | null>(null);
  // True while there are changes that haven't been saved.
  const [dirty, setDirty] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pushOn, setPushOn] = useState<boolean | null>(null);
  const [pushMsg, setPushMsg] = useState<string | null>(null);
  const [tokenSaved, setTokenSaved] = useState<boolean | null>(null);
  const [token, setToken] = useState("");
  const [runMsg, setRunMsg] = useState<string | null>(null);
  const [startStatus, setStartStatus] = useState<StartStatus | null>(null);
  const loadStartStatus = () =>
    supabase()
      .rpc("collector_start_status")
      .then(({ data, error }) => setStartStatus(error ? null : (data as StartStatus | null)));
  const [sites, setSites] = useState<BookingSite[]>(prefs.booking_sites?.length ? prefs.booking_sites : DEFAULT_SITES);
  const countries = (d.departure_countries as string[]) ?? [];
  const departures = useDepartureAirports(countries);

  useEffect(() => {
    // A refresh in the background must not wipe what you are typing.
    if (dirty) return;
    setD(toDraft(prefs));
    setSites(prefs.booking_sites?.length ? prefs.booking_sites : DEFAULT_SITES);
  }, [prefs, dirty]);
  const setSite = (i: number, v: Partial<BookingSite>) => {
    setDirty(true);
    setSites((x) => x.map((s, k) => (k === i ? { ...s, ...v } : s)));
  };
  useEffect(() => {
    repairPush()
      .catch(() => false)
      .then(() => currentSubscription())
      .then((s) => setPushOn(!!s))
      .catch(() => setPushOn(false));
    supabase()
      .rpc("github_token_saved")
      .then(({ data }) => setTokenSaved(!!data));
    loadStartStatus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const saveToken = async () => {
    setRunMsg(null);
    const { error } = await supabase().rpc("set_github_token", { token: token.trim() });
    if (error) return setRunMsg(error.message);
    setToken("");
    setTokenSaved(!!token.trim());
    if (!token.trim()) {
      setRunMsg(t("Token removed."));
    } else {
      // Try it straight away, so a token GitHub refuses shows up here now.
      setRunMsg(`${t("Token saved.")} ${await startCollector()}`);
      setTimeout(loadStartStatus, 6000);
    }
    loadStartStatus();
  };

  const set = (k: string, v: Draft[string]) => {
    setDirty(true);
    setD((s) => ({ ...s, [k]: v }));
  };

  const save = async () => {
    setError(null);
    const row: Record<string, unknown> = {
      default_origins: d.default_origins,
      departure_countries: d.departure_countries,
      cabin: d.cabin,
      max_stops: d.max_stops,
      baggage: d.baggage,
      check_interval_hours: Number(d.check_interval_hours),
      alerts_enabled: d.alerts_enabled,
      airlines_only: d.airlines_only ?? [],
      airlines_blocked: d.airlines_blocked ?? [],
      updated_at: new Date().toISOString(),
    };
    for (const f of NUMERIC) {
      if (!(f.key in prefs)) continue; // a setting the database doesn't have yet
      const raw = String(d[f.key] ?? "").trim();
      if (raw === "") {
        if (!f.nullable) return setError(t("{label} can't be empty.", { label: t(f.label) }));
        row[f.key] = null;
      } else if (Number.isNaN(Number(raw))) {
        return setError(t("{label} must be a number.", { label: t(f.label) }));
      } else row[f.key] = Number(raw);
    }
    const opts = String(d.flexible_nights_options)
      .split(/[,\s]+/)
      .filter(Boolean)
      .map(Number);
    if (opts.some((n) => Number.isNaN(n) || n < 0)) return setError(t("Flexible trip lengths must be numbers, e.g. 3, 5, 7."));
    row.flexible_nights_options = opts;
    const cleanSites = sites.map((x) => ({ name: x.name.trim(), url: x.url.trim(), on: x.on })).filter((x) => x.name || x.url);
    const bad = cleanSites.find((x) => !x.name || !/^https?:\/\//i.test(x.url));
    if (bad) return setError(t("Booking site \"{name}\" needs a name and a link starting with https://.", { name: bad.name || bad.url }));
    if ("booking_sites" in prefs) row.booking_sites = cleanSites;
    if ("plan_kinds" in prefs) row.plan_kinds = d.plan_kinds;
    setBusy(true);
    try {
      must(await supabase().from("preferences").update(row).eq("id", 1));
      const same = (a: unknown, b: string[]) => JSON.stringify([...((a as string[]) ?? [])].sort()) === JSON.stringify([...b].sort());
      if (!same(row.airlines_only, prefs.airlines_only ?? []) || !same(row.airlines_blocked, prefs.airlines_blocked ?? [])) {
        // New airline choice: check routes again soon, so the best price follows it.
        must(await supabase().from("watches").update({ next_check_at: new Date().toISOString() }).eq("active", true));
      }
      setDirty(false);
      setJustSaved(true);
      setTimeout(() => setJustSaved(false), 2500);
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const togglePush = async () => {
    setPushMsg(null);
    try {
      if (pushOn) {
        await disablePush();
        setPushOn(false);
      } else {
        await enablePush();
        setPushOn(true);
        setPushMsg(t("Notifications are on for this phone."));
      }
    } catch (e) {
      setPushMsg((e as Error).message);
    }
  };

  const num = (section: string) =>
    NUMERIC.filter((f) => f.section === section).map((f) => (
      <Field key={f.key} label={t(f.label)} hint={f.hint ? t(f.hint) : undefined}>
        <input
          className="input"
          inputMode="decimal"
          placeholder={f.nullable ? t("flexible") : ""}
          value={String(d[f.key] ?? "")}
          onChange={(e) => set(f.key, e.target.value)}
        />
      </Field>
    ));

  const saveBar = (dirty || busy || justSaved) && (
    <BottomBar>
      <button className="btn-primary w-full shadow-lg" onClick={save} disabled={busy || !dirty}>
        {busy ? t("Saving…") : dirty ? t("Save changes") : t("Saved")}
      </button>
    </BottomBar>
  );
  const list = (k: string) => (d[k] as string[] | undefined) ?? [];
  const people = NUMERIC.filter((f) => f.section === "trav").reduce((n, f) => n + (Number(d[f.key]) || 0), 0);
  const row = (key: string, icon: IconName, value: string | null) => <RowButton key={key} icon={icon} label={t(PAGES[key])} value={value} href={`#/settings/${key}`} />;

  if (page === "language") return <LanguagePicker canSave={"language" in prefs} />;
  if (page === "photos") return <PhotoCredits />;

  const pages: Record<string, React.ReactNode> = {
    you: (
      <>
      <Section title={t("Where you leave from")} note={t("Used for any trip that doesn't pick its own airports.")}>
        <OriginChips airports={departures} value={d.default_origins as string[]} onChange={(v) => set("default_origins", v)} />
        <Toggle
          checked={countries.includes("SG")}
          onChange={(v) => set("departure_countries", v ? [...countries, "SG"] : countries.filter((c) => c !== "SG"))}
        >
          {t("Also allow departing from Singapore")}
        </Toggle>
      </Section>
      <Section title={t("Who's travelling")} note={t("Fares are searched for this exact group.")}>
        <div>
          {NUMERIC.filter((f) => f.section === "trav").map((f) => (
            <Stepper key={f.key} label={t(f.label)} value={String(d[f.key] ?? "")} min={f.key === "adults" ? 1 : 0} onChange={(v) => set(f.key, v)} />
          ))}
        </div>
      </Section>
      </>
    ),
    trip: (
      <Section title={t("Trip length, budget and cabin")}>
        <div className="grid grid-cols-2 gap-3">{num("trip")}</div>
        <Field label={t("Trip lengths to try when flexible (nights)")}>
          <input className="input" value={String(d.flexible_nights_options)} onChange={(e) => set("flexible_nights_options", e.target.value)} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("Cabin")}>
            <select className="input" value={String(d.cabin)} onChange={(e) => set("cabin", e.target.value)}>
              <option value="economy">{t("Economy")}</option>
              <option value="premium_economy">{t("Premium economy")}</option>
              <option value="business">{t("Business")}</option>
              <option value="first">{t("First")}</option>
            </select>
          </Field>
          <Field label={t("Stops")}>
            <select className="input" value={String(d.max_stops)} onChange={(e) => set("max_stops", e.target.value)}>
              <option value="any">{t("Any")}</option>
              <option value="non_stop">{t("Direct only")}</option>
              <option value="one_stop">{t("Up to 1")}</option>
              <option value="two_stops">{t("Up to 2")}</option>
            </select>
          </Field>
          <Field label={t("Bags")}>
            <select className="input" value={String(d.baggage)} onChange={(e) => set("baggage", e.target.value)}>
              <option value="carry_on">{t("Carry-on only")}</option>
              <option value="checked">{t("Checked bags")}</option>
            </select>
          </Field>
          <Field label={t("Check prices")}>
            <select className="input" value={String(d.check_interval_hours)} onChange={(e) => set("check_interval_hours", e.target.value)}>
              <option value="3">{t("Every 3 hours")}</option>
              <option value="6">{t("Every 6 hours")}</option>
              <option value="12">{t("Every 12 hours")}</option>
              <option value="24">{t("Daily")}</option>
            </select>
          </Field>
        </div>
      </Section>
    ),
    airlines: (
      <Section
        title={t("Airlines")}
        note={t("For every flight search, route and deal alert. Fares with any flight on an airline you rule out are never shown or alerted. A route can choose its own.")}
      >
        <ButtonGroup label={t("Only fly with")} hint={t("Empty = any airline. If set, every flight of the trip must be one of these.")}>
          <AirlinePicker
            value={(d.airlines_only as string[]) ?? []}
            exclude={(d.airlines_blocked as string[]) ?? []}
            onChange={(v) => set("airlines_only", v)}
          />
        </ButtonGroup>
        <ButtonGroup label={t("Never fly with")} hint={t("e.g. a budget airline whose service you didn't like.")}>
          <AirlinePicker
            tone="danger"
            value={(d.airlines_blocked as string[]) ?? []}
            exclude={(d.airlines_only as string[]) ?? []}
            onChange={(v) => set("airlines_blocked", v)}
          />
        </ButtonGroup>
      </Section>
    ),
    alerts: (
      <Section title={t("On this phone")} note={t("I only message you when a price is good.")}>
        {pushSupported() ? (
          <button className={pushOn ? "btn-ghost w-full" : "btn-primary w-full"} onClick={togglePush} disabled={pushOn === null}>
            {pushOn ? t("Turn off notifications on this phone") : t("Turn on notifications")}
          </button>
        ) : (
          <p className="hint">{t("Install the app to your home screen first, then open it from there to turn notifications on.")}</p>
        )}
        {pushMsg && <p className="text-sm">{pushMsg}</p>}
        <Toggle checked={!!d.alerts_enabled} onChange={(v) => set("alerts_enabled", v)}>
          {t("Tell me when a price is good")}
        </Toggle>
        <div className="grid grid-cols-2 gap-3">{num("alerts")}</div>
      </Section>
    ),
    hotels: (
      <>
      <Section
        title={t("Hotel booking sites")}
        note={`${t("Shown as one-tap links on every hotel, filled in with the hotel, your dates and guests. In Chinese, Agoda, Booking.com and Trip.com open in Chinese.")} ${t("Placeholders:")} {query}, {hotel}, {city}, {checkin}, {checkout}, {checkin_slash}, {checkout_slash}, {nights}, {adults}, {rooms}.`}
      >
        {sites.map((x, i) => (
          <div key={i} className="space-y-2 rounded-2xl bg-slate-50 p-3 dark:bg-slate-950">
            <div className="flex items-center gap-2">
              <input type="checkbox" className="h-5 w-5 accent-brand-700" checked={x.on} onChange={(e) => setSite(i, { on: e.target.checked })} aria-label={t("Show this site")} />
              <input className="input py-1.5" placeholder={t("Name")} value={x.name} onChange={(e) => setSite(i, { name: e.target.value })} />
              <button className="hint shrink-0 underline" onClick={() => { setDirty(true); setSites(sites.filter((_, k) => k !== i)); }}>
                {t("Remove")}
              </button>
            </div>
            <textarea
              className="input py-1.5 font-mono text-xs"
              rows={2}
              placeholder="https://…{query}…"
              value={x.url}
              onChange={(e) => setSite(i, { url: e.target.value })}
            />
          </div>
        ))}
        <div className="grid grid-cols-2 gap-2">
          <button className="btn-ghost text-sm" onClick={() => { setDirty(true); setSites([...sites, { name: "", url: "", on: true }]); }}>
            {t("+ Add a site")}
          </button>
          <button className="btn-ghost text-sm" onClick={() => { setDirty(true); setSites(DEFAULT_SITES); }}>
            {t("Reset to the usual four")}
          </button>
        </div>
      </Section>
      <Section
        title={t("Hotel dates from flights")}
        note={t("For hotels set to match the flight: check-in is the day you land, check-out the day you leave for the airport.")}
      >
        <div className="grid grid-cols-2 gap-3">{num("stay")}</div>
      </Section>
      </>
    ),
    plans: (
      <Section title={t("Your days")} note={t("Used when a plan doesn't choose its own. Places come from OpenStreetMap.")}>
        <div className="grid grid-cols-2 gap-3">{num("plan")}</div>
        <div className="flex flex-wrap gap-2">
          {Object.entries(KINDS).map(([k, v]) => {
            const kinds = (d.plan_kinds as string[]) ?? [];
            const on = kinds.includes(k);
            return (
              <Chip key={k} on={on} onClick={() => set("plan_kinds", on ? kinds.filter((x) => x !== k) : [...kinds, k])}>
                {t(v.label)}
              </Chip>
            );
          })}
        </div>
      </Section>
    ),
    deals: (
      <Section title={t("The rules")} note={t("Simple arithmetic on prices really seen. Every trip shows which rules decided. The defaults work well for most people.")}>
        <div className="grid grid-cols-2 gap-3">{num("engine")}</div>
      </Section>
    ),
    checks: (
      <Section title={t("How prices are checked")}>
        <div className="grid grid-cols-2 gap-3">{num("load")}</div>
        {(() => {
          const st = startStatusText(startStatus);
          return st ? (
            <p
              className={`rounded-xl p-3 text-sm ${st.ok ? "bg-brand-50 text-brand-900 dark:bg-brand-900 dark:text-brand-50" : "bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-200"}`}
            >
              {st.text}
            </p>
          ) : null;
        })()}
        <button
          className="btn-ghost w-full"
          onClick={async () => {
            setRunMsg(await startCollector());
            setTimeout(loadStartStatus, 6000);
          }}
        >
          {t("Check prices now")}
        </button>
        <Field
          label={tokenSaved ? t("GitHub token: saved") : t("GitHub token")}
          hint={t("Lets the app search a new route the moment you save it, run Check now, and check prices every hour on time. Make a fine-grained token on GitHub for the Trip_Butler repository with Actions: Read and write. Stored in your database and never shown again.")}
        >
          <div className="flex gap-2">
            <input
              className="input"
              type="password"
              autoComplete="off"
              placeholder={tokenSaved ? t("Paste a new token to replace it") : "github_pat_…"}
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
            <button className="btn-primary px-4" onClick={saveToken} disabled={!token.trim()}>
              {t("Save")}
            </button>
          </div>
        </Field>
        {runMsg && <p className="text-sm">{runMsg}</p>}
      </Section>
    ),
  };

  if (page && pages[page])
    return (
      <div className="space-y-4">
        {pages[page]}
        <ErrorBox error={error} />
        {saveBar}
      </div>
    );

  return (
    <div className="space-y-6">
      <RowGroup>
        {row("you", "people", [tn(people, "{n} traveller", "{n} travellers"), list("default_origins").join(", ")].filter(Boolean).join(" · "))}
        {row(
          "trip",
          "calendar",
          [
            d.budget_myr ? t("Up to {price}", { price: money(Number(d.budget_myr)) }) : t("Any budget"),
            d.trip_nights_min && d.trip_nights_max ? t("{a} to {b} nights", { a: String(d.trip_nights_min), b: String(d.trip_nights_max) }) : null,
          ]
            .filter(Boolean)
            .join(" · "),
        )}
        {row("airlines", "plane", airlineRuleText(list("airlines_only"), list("airlines_blocked")) ?? t("Any airline"))}
        {row("language", "globe", LANGS.find((l) => l.value === getLang())?.label ?? null)}
      </RowGroup>
      <RowGroup>
        {row("alerts", "bell", pushOn === null ? null : pushOn ? t("On for this phone") : t("Off for this phone"))}
        {row("hotels", "bed", sites.filter((x) => x.on).map((x) => x.name).join(", "))}
        {row("plans", "map", t("{n} places a day", { n: String(d.plan_stops_per_day ?? 4) }))}
      </RowGroup>
      <RowGroup title={t("Under the hood")}>
        {row("deals", "tag", t("The cheapest {n}% of prices seen", { n: String(d.buy_percentile) }))}
        {row("checks", "clock", startStatus?.last_start_at ? t("Last started {ago}", { ago: ago(startStatus.last_start_at) }) : null)}
        {row("photos", "camera", null)}
      </RowGroup>
      <ErrorBox error={error} />
      <button className="btn-ghost w-full" onClick={onSignOut}>
        <Icon name="logout" />
        {t("Sign out")}
      </button>
      {saveBar}
    </div>
  );
}

/** Who took the photos that come with the app. */
function PhotoCredits() {
  return (
    <Section title={t("Thank you, photographers")} note={t("These photos come from Wikimedia Commons, cropped and made smaller for the app. Tap one for its page and licence. Other places use the lead photo of their Wikipedia article, or a Wikimedia Commons photo taken there.")}>
      <ul className="-my-1 divide-y divide-slate-100 dark:divide-slate-800">
        {BUNDLED.map((b) => (
          <li key={b.id}>
            <a className="block py-2.5 text-sm" href={b.page} target="_blank" rel="noreferrer">
              <span className="block font-medium">{t(b.place)}</span>
              <span className="hint block">
                {b.by} · {b.licence}
              </span>
            </a>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** Language: applies at once on this phone and is saved for the alerts. */
function LanguagePicker({ canSave }: { canSave: boolean }) {
  const lang = useLang();
  const [msg, setMsg] = useState<string | null>(null);
  const pick = async (l: Lang) => {
    setLang(l);
    setMsg(null);
    if (!canSave) return setMsg(t("Saved on this phone. Alerts follow it after the next database update (Actions > Set up or update)."));
    const { error } = await supabase().from("preferences").update({ language: l }).eq("id", 1);
    if (error) setMsg(error.message);
  };
  return (
    <Section title={t("Language")} note={t("App text, alerts, and place names where a Chinese name is known (airports, cities, attractions, hotels on booking sites).")}>
      <div className="grid grid-cols-3 gap-2">
        {LANGS.map((l) => (
          <button
            key={l.value}
            type="button"
            title={l.hint}
            onClick={() => pick(l.value)}
            className={`chip justify-center py-2 ${
              lang === l.value ? "bg-brand-700 text-white ring-brand-700" : "bg-white text-slate-700 ring-slate-300 dark:bg-slate-950 dark:text-slate-300 dark:ring-slate-700"
            }`}
          >
            {l.label}
          </button>
        ))}
      </div>
      <p className="hint">{t("简体中文 for China, Malaysia and Singapore; 繁體中文 for Taiwan and Hong Kong. Names are converted between the two.")}</p>
      {msg && <p className="text-sm">{msg}</p>}
    </Section>
  );
}
