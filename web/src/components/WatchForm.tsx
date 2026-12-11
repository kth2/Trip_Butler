import { useState } from "react";
import { startCollector } from "../lib/collector";
import { must, supabase } from "../lib/supabase";
import type { Preferences, Watch } from "../lib/types";
import { formFromWatch, rowFromForm, validate, type WatchFormState } from "../lib/watchForm";
import { AirlinePicker, airlineRuleText } from "./AirlinePicker";
import { AirportSearch, OriginChips, useDepartureAirports } from "./AirportPicker";
import { ErrorBox, Field, Section, Segmented } from "./ui";

const CABINS = [
  ["", "My default"],
  ["economy", "Economy"],
  ["premium_economy", "Premium economy"],
  ["business", "Business"],
  ["first", "First"],
] as const;
const STOPS = [
  ["", "My default"],
  ["any", "Any"],
  ["non_stop", "Direct only"],
  ["one_stop", "Up to 1 stop"],
  ["two_stops", "Up to 2 stops"],
] as const;
const INTERVALS = [
  ["", "My default"],
  ["3", "Every 3 hours"],
  ["6", "Every 6 hours"],
  ["12", "Every 12 hours"],
  ["24", "Daily"],
] as const;

export function WatchForm({
  watch,
  prefs,
  onSaved,
  onCancel,
}: {
  watch?: Watch;
  prefs: Preferences | null;
  /** note: what happened to the instant search, to show on the route page. */
  onSaved: (id: string, note: string | null) => void;
  onCancel: () => void;
}) {
  const [f, setF] = useState<WatchFormState>(formFromWatch(watch));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [more, setMore] = useState(false);
  const departures = useDepartureAirports(prefs?.departure_countries);
  const set = <K extends keyof WatchFormState>(k: K, v: WatchFormState[K]) => setF((s) => ({ ...s, [k]: v }));
  const dflt = (v: unknown) => (v === null || v === undefined || v === "" ? "flexible" : String(v));

  const save = async () => {
    const problem = validate(f);
    if (problem) return setError(problem);
    if (!f.origins.length && !prefs?.default_origins.length)
      return setError("Pick at least one departure airport, or set defaults in Settings.");
    setBusy(true);
    setError(null);
    try {
      const row = rowFromForm(f);
      // Until the database update adds the column, only send a target when one is set.
      if (row.target_price_myr == null && !(watch && "target_price_myr" in watch)) delete row.target_price_myr;
      if (watch) {
        // Search the edited route on the next run, starting from the beginning of its window.
        must(
          await supabase()
            .from("watches")
            .update({ ...row, updated_at: new Date().toISOString(), next_check_at: new Date().toISOString(), search_cursor: 0 })
            .eq("id", watch.id),
        );
        onSaved(watch.id, await startCollector());
      } else {
        const created = must(
          await supabase().from("watches").insert({ ...row, next_check_at: new Date().toISOString() }).select("id").single(),
        ) as { id: string };
        // Search it now instead of waiting for the next scheduled check.
        onSaved(created.id, await startCollector());
      }
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <Section title={watch ? "Edit route" : "Watch a route"}>
        <Field label="Where to?">
          <AirportSearch value={f.destination} onChange={(v) => set("destination", v)} />
        </Field>
        <Field
          label="From"
          hint={
            f.origins.length
              ? "Each selected airport is searched."
              : `None selected: uses your defaults (${prefs?.default_origins.join(", ") || "not set yet"}).`
          }
        >
          <OriginChips airports={departures} value={f.origins} onChange={(v) => set("origins", v)} />
        </Field>
        <Segmented
          value={f.trip_type}
          onChange={(v) => set("trip_type", v)}
          options={[
            { value: "round_trip", label: "Return" },
            { value: "one_way", label: "One way" },
          ]}
        />
        <div className="grid grid-cols-2 gap-3">
          <Field label="Leave from">
            <input className="input" type="date" value={f.depart_from} onChange={(e) => set("depart_from", e.target.value)} />
          </Field>
          <Field label="Leave by">
            <input className="input" type="date" value={f.depart_to} onChange={(e) => set("depart_to", e.target.value)} />
          </Field>
        </div>
        <p className="hint -mt-2">
          Leave both empty to watch a rolling window ({prefs?.window_start_days ?? 14} to {prefs?.window_end_days ?? 120} days ahead).
        </p>
        {f.trip_type === "round_trip" && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Shortest trip (nights)">
              <input
                className="input"
                inputMode="numeric"
                placeholder={dflt(prefs?.trip_nights_min)}
                value={f.nights_min}
                onChange={(e) => set("nights_min", e.target.value.replace(/\D/g, ""))}
              />
            </Field>
            <Field label="Longest trip (nights)">
              <input
                className="input"
                inputMode="numeric"
                placeholder={dflt(prefs?.trip_nights_max)}
                value={f.nights_max}
                onChange={(e) => set("nights_max", e.target.value.replace(/\D/g, ""))}
              />
            </Field>
          </div>
        )}
        <Field label="Budget for this trip (RM)" hint="Empty follows your default. Only a Buy within budget sends an alert.">
          <input
            className="input"
            inputMode="decimal"
            placeholder={prefs?.budget_myr ? String(prefs.budget_myr) : "flexible"}
            value={f.budget_myr}
            onChange={(e) => set("budget_myr", e.target.value.replace(/[^\d.]/g, ""))}
          />
        </Field>
        <Field
          label="Alert me at (RM, optional)"
          hint="Your buy price for the whole group. When a fare is at or under it you get a Buy alert on your phone straight away, even on the first search."
        >
          <input
            className="input"
            inputMode="decimal"
            placeholder="e.g. 1200"
            value={f.target_price_myr}
            onChange={(e) => set("target_price_myr", e.target.value.replace(/[^\d.]/g, ""))}
          />
        </Field>
        <Field label="Name (optional)">
          <input className="input" placeholder="e.g. Tokyo sakura" value={f.name} onChange={(e) => set("name", e.target.value)} />
        </Field>
      </Section>

      <button type="button" className="hint w-full py-1 underline" onClick={() => setMore(!more)}>
        {more ? "Hide" : "Show"} travellers, cabin, bags, airlines and check interval
      </button>

      {more && (
        <Section title="Travellers and options" note="Empty fields follow your default settings.">
          <div className="grid grid-cols-2 gap-3">
            {(
              [
                ["adults", "Adults", prefs?.adults],
                ["children", "Children (2–11)", prefs?.children],
                ["infants_in_seat", "Infants with seat", prefs?.infants_in_seat],
                ["infants_on_lap", "Infants on lap", prefs?.infants_on_lap],
              ] as const
            ).map(([k, label, d]) => (
              <Field key={k} label={label}>
                <input
                  className="input"
                  inputMode="numeric"
                  placeholder={String(d ?? 0)}
                  value={f[k]}
                  onChange={(e) => set(k, e.target.value.replace(/\D/g, ""))}
                />
              </Field>
            ))}
          </div>
          <Field label="Cabin">
            <select className="input" value={f.cabin} onChange={(e) => set("cabin", e.target.value as WatchFormState["cabin"])}>
              {CABINS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Stops">
            <select className="input" value={f.max_stops} onChange={(e) => set("max_stops", e.target.value as WatchFormState["max_stops"])}>
              {STOPS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Bags">
              <select className="input" value={f.baggage} onChange={(e) => set("baggage", e.target.value as WatchFormState["baggage"])}>
                <option value="">My default</option>
                <option value="carry_on">Carry-on only</option>
                <option value="checked">Checked bags</option>
              </select>
            </Field>
            <Field label="Checked bags each">
              <input
                className="input"
                inputMode="numeric"
                placeholder={String(prefs?.checked_bags ?? 0)}
                value={f.checked_bags}
                onChange={(e) => set("checked_bags", e.target.value.replace(/\D/g, ""))}
              />
            </Field>
          </div>
          <Field label="Airlines">
            <select
              className="input"
              value={f.airlines_custom ? "custom" : ""}
              onChange={(e) => set("airlines_custom", e.target.value === "custom")}
            >
              <option value="">My settings ({airlineRuleText(prefs?.airlines_only, prefs?.airlines_blocked) ?? "any airline"})</option>
              <option value="custom">Choose for this route</option>
            </select>
          </Field>
          {f.airlines_custom && (
            <>
              <Field label="Only fly with" hint="Empty = any airline.">
                <AirlinePicker value={f.airlines_only} exclude={f.airlines_blocked} onChange={(v) => set("airlines_only", v)} />
              </Field>
              <Field label="Never fly with">
                <AirlinePicker tone="danger" value={f.airlines_blocked} exclude={f.airlines_only} onChange={(v) => set("airlines_blocked", v)} />
              </Field>
            </>
          )}
          <Field label="Check prices">
            <select className="input" value={f.check_interval_hours} onChange={(e) => set("check_interval_hours", e.target.value)}>
              {INTERVALS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                  {v === "" && prefs ? ` (every ${prefs.check_interval_hours} h)` : ""}
                </option>
              ))}
            </select>
          </Field>
        </Section>
      )}

      <ErrorBox error={error} />
      <div className="grid grid-cols-2 gap-2">
        <button className="btn-ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button className="btn-primary" onClick={save} disabled={busy}>
          {busy ? "Saving…" : watch ? "Save and search" : "Search and watch"}
        </button>
      </div>
    </div>
  );
}
