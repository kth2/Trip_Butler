import { getLang, t, tk } from "../lib/i18n";
import { useState } from "react";
import { startCollector } from "../lib/collector";
import { must, supabase } from "../lib/supabase";
import type { Preferences, Watch } from "../lib/types";
import { formFromWatch, monthChoices, rowFromForm, validate, type WatchFormState } from "../lib/watchForm";
import { AirlinePicker, airlineRuleText } from "./AirlinePicker";
import { AirportSearch, OriginChips, useDepartureAirports } from "./AirportPicker";
import { Icon } from "./icons";
import { PhotoFill, useCityPhoto } from "./Photo";
import { cityOf } from "../lib/names";
import { BottomBar, ButtonGroup, Chip, ErrorBox, Field, Section, Segmented, Stepper } from "./ui";

const CABINS = [
  ["", tk("My default")],
  ["economy", tk("Economy")],
  ["premium_economy", tk("Premium economy")],
  ["business", tk("Business")],
  ["first", tk("First")],
] as const;
const STOPS = [
  ["", tk("My default")],
  ["any", tk("Any")],
  ["non_stop", tk("Direct only")],
  ["one_stop", tk("Up to 1 stop")],
  ["two_stops", tk("Up to 2 stops")],
] as const;
const INTERVALS = [
  ["", tk("My default")],
  ["3", tk("Every 3 hours")],
  ["6", tk("Every 6 hours")],
  ["12", tk("Every 12 hours")],
  ["24", tk("Daily")],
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
  const [ownDates, setOwnDates] = useState(!!f.depart_from && !monthChoices().some((m) => m.from === f.depart_from && m.to === f.depart_to));
  const photo = useCityPhoto({ code: f.destination || null });
  const departures = useDepartureAirports(prefs?.departure_countries);
  const set = <K extends keyof WatchFormState>(k: K, v: WatchFormState[K]) => setF((s) => ({ ...s, [k]: v }));
  const dflt = (v: unknown) => (v === null || v === undefined || v === "" ? t("flexible") : String(v));

  const pickDates = (from: string, to: string) => {
    setOwnDates(false);
    setF((s) => ({ ...s, depart_from: from, depart_to: to }));
  };

  const save = async () => {
    const problem = validate(f);
    if (problem) return setError(problem);
    if (!f.origins.length && !prefs?.default_origins.length)
      return setError(t("Pick at least one departure airport, or set defaults in Settings."));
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
    <div className="space-y-4">
      <Section title={t("Where to?")}>
        {f.destination && photo && (
          <div className="relative -mx-4 h-32 overflow-hidden">
            <PhotoFill photo={photo} />
            <div className="photo-shade absolute inset-0" />
            <span className="absolute bottom-3 left-4 text-xl font-bold text-white">{cityOf(f.destination) ?? f.destination}</span>
          </div>
        )}
        <AirportSearch value={f.destination} onChange={(v) => set("destination", v)} />
        <ButtonGroup
          label={t("Leaving from")}
          hint={
            f.origins.length
              ? t("Each selected airport is searched.")
              : t("None selected: uses your defaults ({codes}).", { codes: prefs?.default_origins.join(", ") || t("not set yet") })
          }
        >
          <OriginChips airports={departures} value={f.origins} onChange={(v) => set("origins", v)} />
        </ButtonGroup>
      </Section>

      <Section title={t("When?")}>
        <Segmented
          value={f.trip_type}
          onChange={(v) => set("trip_type", v)}
          options={[
            { value: "round_trip", label: t("Return") },
            { value: "one_way", label: t("One way") },
          ]}
        />
        <ButtonGroup
          label={t("Leave in")}
          hint={!ownDates && !f.depart_from ? t("Any day from {from} to {to} days ahead, whichever is cheapest.", { from: prefs?.window_start_days ?? 14, to: prefs?.window_end_days ?? 120 }) : undefined}
        >
          <div className="flex flex-wrap gap-2">
            <Chip on={!ownDates && !f.depart_from && !f.depart_to} onClick={() => pickDates("", "")}>
              {t("Any time")}
            </Chip>
            {monthChoices().map((m) => (
              <Chip key={m.from} on={!ownDates && f.depart_from === m.from && f.depart_to === m.to} onClick={() => pickDates(m.from, m.to)}>
                {getLang() === "en" ? m.en : t("{n} (month)", { n: m.month })}
              </Chip>
            ))}
            <Chip on={ownDates} onClick={() => setOwnDates(true)}>
              {t("Exact dates")}
            </Chip>
          </div>
        </ButtonGroup>
        {ownDates && (
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("Leave from")}>
              <input className="input" type="date" value={f.depart_from} onChange={(e) => set("depart_from", e.target.value)} />
            </Field>
            <Field label={t("Leave by")}>
              <input className="input" type="date" value={f.depart_to} onChange={(e) => set("depart_to", e.target.value)} />
            </Field>
          </div>
        )}
        {f.trip_type === "round_trip" && (
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("Shortest trip (nights)")}>
              <input
                className="input"
                inputMode="numeric"
                placeholder={dflt(prefs?.trip_nights_min)}
                value={f.nights_min}
                onChange={(e) => set("nights_min", e.target.value.replace(/\D/g, ""))}
              />
            </Field>
            <Field label={t("Longest trip (nights)")}>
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
      </Section>

      <Section title={t("What price makes you happy?")} note={t("In RM, for everyone together. You can leave both empty.")}>
        <Field label={t("Tell me at or under")} hint={t("I message you straight away when a fare gets here, even on the first search.")}>
          <input
            className="input text-lg font-semibold"
            inputMode="decimal"
            placeholder={t("e.g. 1200")}
            value={f.target_price_myr}
            onChange={(e) => set("target_price_myr", e.target.value.replace(/[^\d.]/g, ""))}
          />
        </Field>
        <Field label={t("Never more than")} hint={t("Your budget. Without a target price, I message you when a fare is unusually low and within this.")}>
          <input
            className="input text-lg font-semibold"
            inputMode="decimal"
            placeholder={prefs?.budget_myr ? String(prefs.budget_myr) : t("flexible")}
            value={f.budget_myr}
            onChange={(e) => set("budget_myr", e.target.value.replace(/[^\d.]/g, ""))}
          />
        </Field>
      </Section>

      <div className="card overflow-hidden p-0">
        <button type="button" className="row" aria-expanded={more} onClick={() => setMore(!more)}>
          <Icon name="people" className="h-5 w-5 text-brand-700 dark:text-brand-500" />
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-medium">{t("Travellers and options")}</span>
            <span className="hint block">{t("Cabin, stops, bags, airlines, name")}</span>
          </span>
          <Icon name="down" className={`h-4 w-4 text-slate-400 transition ${more ? "rotate-180" : ""}`} />
        </button>
      </div>

      {more && (
        <Section title={t("Just for this trip")} note={t("Anything you don't change follows your settings.")}>
          <div>
            {(
              [
                ["adults", tk("Adults"), prefs?.adults, 1],
                ["children", tk("Children (2–11)"), prefs?.children, 0],
                ["infants_in_seat", tk("Infants with seat"), prefs?.infants_in_seat, 0],
                ["infants_on_lap", tk("Infants on lap"), prefs?.infants_on_lap, 0],
              ] as const
            ).map(([k, label, d, min]) => (
              <Stepper key={k} label={t(label)} value={f[k]} fallback={d ?? min} min={min} onChange={(v) => set(k, v === String(d ?? min) ? "" : v)} />
            ))}
          </div>
          <Field label={t("Cabin")}>
            <select className="input" value={f.cabin} onChange={(e) => set("cabin", e.target.value as WatchFormState["cabin"])}>
              {CABINS.map(([v, l]) => (
                <option key={v} value={v}>
                  {t(l)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("Stops")}>
            <select className="input" value={f.max_stops} onChange={(e) => set("max_stops", e.target.value as WatchFormState["max_stops"])}>
              {STOPS.map(([v, l]) => (
                <option key={v} value={v}>
                  {t(l)}
                </option>
              ))}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("Bags")}>
              <select className="input" value={f.baggage} onChange={(e) => set("baggage", e.target.value as WatchFormState["baggage"])}>
                <option value="">{t("My default")}</option>
                <option value="carry_on">{t("Carry-on only")}</option>
                <option value="checked">{t("Checked bags")}</option>
              </select>
            </Field>
            <Field label={t("Checked bags each")}>
              <input
                className="input"
                inputMode="numeric"
                placeholder={String(prefs?.checked_bags ?? 0)}
                value={f.checked_bags}
                onChange={(e) => set("checked_bags", e.target.value.replace(/\D/g, ""))}
              />
            </Field>
          </div>
          <Field label={t("Airlines")}>
            <select
              className="input"
              value={f.airlines_custom ? "custom" : ""}
              onChange={(e) => set("airlines_custom", e.target.value === "custom")}
            >
              <option value="">{t("My settings ({rule})", { rule: airlineRuleText(prefs?.airlines_only, prefs?.airlines_blocked) ?? t("any airline") })}</option>
              <option value="custom">{t("Choose for this route")}</option>
            </select>
          </Field>
          {f.airlines_custom && (
            <>
              <Field label={t("Only fly with")} hint={t("Empty = any airline.")}>
                <AirlinePicker value={f.airlines_only} exclude={f.airlines_blocked} onChange={(v) => set("airlines_only", v)} />
              </Field>
              <Field label={t("Never fly with")}>
                <AirlinePicker tone="danger" value={f.airlines_blocked} exclude={f.airlines_only} onChange={(v) => set("airlines_blocked", v)} />
              </Field>
            </>
          )}
          <Field label={t("Name (optional)")}>
            <input className="input" placeholder={t("e.g. Tokyo sakura")} value={f.name} onChange={(e) => set("name", e.target.value)} />
          </Field>
          <Field label={t("Check prices")}>
            <select className="input" value={f.check_interval_hours} onChange={(e) => set("check_interval_hours", e.target.value)}>
              {INTERVALS.map(([v, l]) => (
                <option key={v} value={v}>
                  {t(l)}
                  {v === "" && prefs ? ` ${t("(every {n} h)", { n: prefs.check_interval_hours })}` : ""}
                </option>
              ))}
            </select>
          </Field>
        </Section>
      )}

      <ErrorBox error={error} />
      <BottomBar>
        <div className="grid grid-cols-[1fr_2fr] gap-2">
        <button className="btn-ghost" onClick={onCancel} disabled={busy}>
          {t("Cancel")}
        </button>
        <button className="btn-primary" onClick={save} disabled={busy}>
          {busy ? t("Saving…") : watch ? t("Save and search") : t("Start watching")}
        </button>
        </div>
      </BottomBar>
    </div>
  );
}
