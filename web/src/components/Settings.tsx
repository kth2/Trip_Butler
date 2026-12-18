import { useEffect, useState } from "react";
import { currentSubscription, repairPush, disablePush, enablePush, pushSupported } from "../lib/push";
import { DEFAULT_SITES, type BookingSite } from "../lib/booking";
import { KINDS } from "../lib/planner";
import { must, supabase } from "../lib/supabase";
import type { Preferences } from "../lib/types";
import { startCollector, startStatusText, type StartStatus } from "../lib/collector";
import { AirlinePicker } from "./AirlinePicker";
import { OriginChips, useDepartureAirports } from "./AirportPicker";
import { ErrorBox, Field, Section } from "./ui";

type Draft = Record<string, string | boolean | string[]>;

const NUMERIC: { key: keyof Preferences; label: string; hint?: string; nullable?: boolean; section: string }[] = [
  { key: "adults", label: "Adults", section: "trav" },
  { key: "children", label: "Children (2–11)", section: "trav" },
  { key: "infants_in_seat", label: "Infants with seat", section: "trav" },
  { key: "infants_on_lap", label: "Infants on lap", section: "trav" },
  { key: "budget_myr", label: "Budget per trip (RM)", hint: "Empty = flexible, best value", nullable: true, section: "trip" },
  { key: "trip_nights_min", label: "Shortest trip (nights)", hint: "Empty = flexible", nullable: true, section: "trip" },
  { key: "trip_nights_max", label: "Longest trip (nights)", hint: "Empty = flexible", nullable: true, section: "trip" },
  { key: "window_start_days", label: "Watch from (days ahead)", section: "trip" },
  { key: "window_end_days", label: "Watch until (days ahead)", section: "trip" },
  { key: "checked_bags", label: "Checked bags each", section: "trip" },
  { key: "buy_percentile", label: "Buy when in cheapest (%)", hint: "Of fares seen for that route and month", section: "engine" },
  { key: "min_comparable_medium", label: "Fares needed for a verdict", section: "engine" },
  { key: "min_comparable_high", label: "Fares needed for high confidence", section: "engine" },
  { key: "history_days", label: "Compare with last (days)", section: "engine" },
  { key: "checked_bag_fee_myr", label: "Checked bag fee estimate (RM)", hint: "Per bag, per person, per flight", section: "engine" },
  { key: "stop_penalty_myr", label: "Cost of each stop (RM)", hint: "Makes direct flights win ties", section: "engine" },
  { key: "alert_cooldown_hours", label: "Quiet time between alerts (h)", section: "alerts" },
  { key: "alert_min_drop_pct", label: "Alert again sooner if price drops (%)", section: "alerts" },
  { key: "alert_auto_dismiss_days", label: "Clear alerts after (days)", hint: "0 = keep until you dismiss them", section: "alerts" },
  { key: "stay_checkin_hour", label: "Hotel check-in from (hour)", hint: "24-hour clock, e.g. 15", section: "stay" },
  { key: "stay_checkout_hour", label: "Hotel check-out by (hour)", hint: "e.g. 12", section: "stay" },
  { key: "stay_night_before_hour", label: "Book the night before if landing before (hour)", hint: "0 = never", section: "stay" },
  { key: "airport_buffer_minutes", label: "Leave for the airport before take-off (min)", hint: "Travel to the airport plus check-in", section: "stay" },
  { key: "arrival_transfer_minutes", label: "From landing to the hotel (min)", hint: "Immigration, bags and the ride", section: "stay" },
  { key: "plan_day_start_hour", label: "Day plans start (hour)", section: "plan" },
  { key: "plan_day_end_hour", label: "Day plans end (hour)", section: "plan" },
  { key: "plan_stops_per_day", label: "Places a day", hint: "Arrival and departure days get half", section: "plan" },
  { key: "plan_radius_km", label: "How far from the hotel (km)", section: "plan" },
  { key: "searches_per_check", label: "Searches per check", hint: "More covers more dates but asks Google more often", section: "load" },
  { key: "results_per_search", label: "Fares kept per search", section: "load" },
];

function toDraft(p: Preferences): Draft {
  const d: Draft = {};
  for (const [k, v] of Object.entries(p)) {
    if (k === "booking_sites") continue;
    d[k] = Array.isArray(v) ? v.map(String) : typeof v === "boolean" ? v : v === null ? "" : String(v);
  }
  d.flexible_nights_options = p.flexible_nights_options.join(", ");
  return d;
}

export function Settings({ prefs, onSaved, onSignOut }: { prefs: Preferences; onSaved: () => void; onSignOut: () => void }) {
  const [d, setD] = useState<Draft>(toDraft(prefs));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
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
    setD(toDraft(prefs));
    setSites(prefs.booking_sites?.length ? prefs.booking_sites : DEFAULT_SITES);
  }, [prefs]);
  const setSite = (i: number, v: Partial<BookingSite>) => {
    setSaved(false);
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
      setRunMsg("Token removed.");
    } else {
      // Try it straight away, so a token GitHub refuses shows up here now.
      setRunMsg(`Token saved. ${await startCollector()}`);
      setTimeout(loadStartStatus, 6000);
    }
    loadStartStatus();
  };

  const set = (k: string, v: Draft[string]) => {
    setSaved(false);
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
        if (!f.nullable) return setError(`${f.label} can't be empty.`);
        row[f.key] = null;
      } else if (Number.isNaN(Number(raw))) {
        return setError(`${f.label} must be a number.`);
      } else row[f.key] = Number(raw);
    }
    const opts = String(d.flexible_nights_options)
      .split(/[,\s]+/)
      .filter(Boolean)
      .map(Number);
    if (opts.some((n) => Number.isNaN(n) || n < 0)) return setError("Flexible trip lengths must be numbers, e.g. 3, 5, 7.");
    row.flexible_nights_options = opts;
    const cleanSites = sites.map((x) => ({ name: x.name.trim(), url: x.url.trim(), on: x.on })).filter((x) => x.name || x.url);
    const bad = cleanSites.find((x) => !x.name || !/^https?:\/\//i.test(x.url));
    if (bad) return setError(`Booking site "${bad.name || bad.url}" needs a name and a link starting with https://.`);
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
      setSaved(true);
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
        setPushMsg("Notifications are on for this phone.");
      }
    } catch (e) {
      setPushMsg((e as Error).message);
    }
  };

  const num = (section: string) =>
    NUMERIC.filter((f) => f.section === section).map((f) => (
      <Field key={f.key} label={f.label} hint={f.hint}>
        <input
          className="input"
          inputMode="decimal"
          placeholder={f.nullable ? "flexible" : ""}
          value={String(d[f.key] ?? "")}
          onChange={(e) => set(f.key, e.target.value)}
        />
      </Field>
    ));

  return (
    <div className="space-y-3">
      <Section title="Notifications" note="Get an alert when a watched route hits a Buy price.">
        {pushSupported() ? (
          <button className={pushOn ? "btn-ghost w-full" : "btn-primary w-full"} onClick={togglePush} disabled={pushOn === null}>
            {pushOn ? "Turn off notifications on this phone" : "Turn on notifications"}
          </button>
        ) : (
          <p className="hint">Install the app to your home screen first, then open it from there to turn notifications on.</p>
        )}
        {pushMsg && <p className="text-sm">{pushMsg}</p>}
        <label className="flex items-center gap-3 text-sm">
          <input type="checkbox" checked={!!d.alerts_enabled} onChange={(e) => set("alerts_enabled", e.target.checked)} />
          Create Buy alerts
        </label>
        <div className="grid grid-cols-2 gap-3">{num("alerts")}</div>
      </Section>

      <Section title="Departing from" note="Used for any route that doesn't pick its own airports.">
        <OriginChips airports={departures} value={d.default_origins as string[]} onChange={(v) => set("default_origins", v)} />
        <label className="flex items-center gap-3 text-sm">
          <input
            type="checkbox"
            checked={countries.includes("SG")}
            onChange={(e) =>
              set("departure_countries", e.target.checked ? [...countries, "SG"] : countries.filter((c) => c !== "SG"))
            }
          />
          Also allow departing from Singapore
        </label>
      </Section>

      <Section title="Travellers" note="Prices are searched for this exact group, not multiplied from one fare.">
        <div className="grid grid-cols-2 gap-3">{num("trav")}</div>
      </Section>

      <Section title="Trip">
        <div className="grid grid-cols-2 gap-3">{num("trip")}</div>
        <Field label="Trip lengths to try when flexible (nights)">
          <input className="input" value={String(d.flexible_nights_options)} onChange={(e) => set("flexible_nights_options", e.target.value)} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Cabin">
            <select className="input" value={String(d.cabin)} onChange={(e) => set("cabin", e.target.value)}>
              <option value="economy">Economy</option>
              <option value="premium_economy">Premium economy</option>
              <option value="business">Business</option>
              <option value="first">First</option>
            </select>
          </Field>
          <Field label="Stops">
            <select className="input" value={String(d.max_stops)} onChange={(e) => set("max_stops", e.target.value)}>
              <option value="any">Any</option>
              <option value="non_stop">Direct only</option>
              <option value="one_stop">Up to 1</option>
              <option value="two_stops">Up to 2</option>
            </select>
          </Field>
          <Field label="Bags">
            <select className="input" value={String(d.baggage)} onChange={(e) => set("baggage", e.target.value)}>
              <option value="carry_on">Carry-on only</option>
              <option value="checked">Checked bags</option>
            </select>
          </Field>
          <Field label="Check prices">
            <select className="input" value={String(d.check_interval_hours)} onChange={(e) => set("check_interval_hours", e.target.value)}>
              <option value="3">Every 3 hours</option>
              <option value="6">Every 6 hours</option>
              <option value="12">Every 12 hours</option>
              <option value="24">Daily</option>
            </select>
          </Field>
        </div>
      </Section>

      <Section
        title="Airlines"
        note="For every flight search, route and deal alert. Fares with any flight on an airline you rule out are never shown or alerted. A route can choose its own."
      >
        <Field label="Only fly with" hint="Empty = any airline. If set, every flight of the trip must be one of these.">
          <AirlinePicker
            value={(d.airlines_only as string[]) ?? []}
            exclude={(d.airlines_blocked as string[]) ?? []}
            onChange={(v) => set("airlines_only", v)}
          />
        </Field>
        <Field label="Never fly with" hint="e.g. a budget airline whose service you didn't like.">
          <AirlinePicker
            tone="danger"
            value={(d.airlines_blocked as string[]) ?? []}
            exclude={(d.airlines_only as string[]) ?? []}
            onChange={(v) => set("airlines_blocked", v)}
          />
        </Field>
      </Section>

      <Section
        title="Hotel booking sites"
        note="Shown as one-tap links on every hotel, filled in with the hotel, your dates and guests. Placeholders: {query} (hotel and city), {hotel}, {city}, {checkin}, {checkout}, {checkin_slash}, {checkout_slash}, {nights}, {adults}, {rooms}."
      >
        {sites.map((x, i) => (
          <div key={i} className="space-y-2 rounded-xl bg-slate-50 p-3 dark:bg-slate-950">
            <div className="flex items-center gap-2">
              <input type="checkbox" checked={x.on} onChange={(e) => setSite(i, { on: e.target.checked })} aria-label="Show this site" />
              <input className="input py-1.5" placeholder="Name" value={x.name} onChange={(e) => setSite(i, { name: e.target.value })} />
              <button className="hint shrink-0 underline" onClick={() => { setSaved(false); setSites(sites.filter((_, k) => k !== i)); }}>
                Remove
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
          <button className="btn-ghost text-sm" onClick={() => { setSaved(false); setSites([...sites, { name: "", url: "", on: true }]); }}>
            + Add a site
          </button>
          <button className="btn-ghost text-sm" onClick={() => { setSaved(false); setSites(DEFAULT_SITES); }}>
            Reset to the usual four
          </button>
        </div>
      </Section>

      <Section
        title="Hotel dates from flights"
        note="For hotels set to match the flight: check-in is the day you land, check-out the day you leave for the airport."
      >
        <div className="grid grid-cols-2 gap-3">{num("stay")}</div>
      </Section>

      <Section title="Day plans" note="Used when a plan doesn't choose its own. Places come from OpenStreetMap.">
        <div className="grid grid-cols-2 gap-3">{num("plan")}</div>
        <div className="flex flex-wrap gap-2">
          {Object.entries(KINDS).map(([k, v]) => {
            const kinds = (d.plan_kinds as string[]) ?? [];
            const on = kinds.includes(k);
            return (
              <button
                key={k}
                type="button"
                className={`chip ${on ? "bg-brand-700 text-white ring-brand-700" : "ring-slate-200 dark:ring-slate-700"}`}
                onClick={() => set("plan_kinds", on ? kinds.filter((x) => x !== k) : [...kinds, k])}
              >
                {v.label}
              </button>
            );
          })}
        </div>
      </Section>

      <Section title="Deal rules" note="Fixed arithmetic on real prices. Every verdict lists the rules it used.">
        <div className="grid grid-cols-2 gap-3">{num("engine")}</div>
      </Section>

      <Section title="Collector">
        <div className="grid grid-cols-2 gap-3">{num("load")}</div>
        {(() => {
          const st = startStatusText(startStatus);
          return st ? (
            <p
              className={`rounded-xl p-3 text-sm ${st.ok ? "bg-emerald-50 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200" : "bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-200"}`}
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
          Check prices now
        </button>
        <Field
          label={tokenSaved ? "GitHub token: saved" : "GitHub token"}
          hint="Lets the app search a new route the moment you save it, run Check now, and check prices every hour on time. Make a fine-grained token on GitHub for the Trip_Butler repository with Actions: Read and write. Stored in your database and never shown again."
        >
          <div className="flex gap-2">
            <input
              className="input"
              type="password"
              autoComplete="off"
              placeholder={tokenSaved ? "Paste a new token to replace it" : "github_pat_…"}
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
            <button className="btn-primary px-4" onClick={saveToken} disabled={!token.trim()}>
              Save
            </button>
          </div>
        </Field>
        {runMsg && <p className="text-sm">{runMsg}</p>}
      </Section>

      <ErrorBox error={error} />
      <div className="sticky bottom-20 z-10">
        <button className="btn-primary w-full shadow-lg" onClick={save} disabled={busy}>
          {busy ? "Saving…" : saved ? "Saved" : "Save settings"}
        </button>
      </div>
      <button className="btn-ghost w-full" onClick={onSignOut}>
        Sign out
      </button>
    </div>
  );
}
