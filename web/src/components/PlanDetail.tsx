import { getLang, t, tk, tn } from "../lib/i18n";
import { placeName, placeSubName, script } from "../lib/names";
import { useState } from "react";
import { day } from "../lib/format";
import { arrangeDays, closedDays, dayRouteUrl, datesBetween, isDayTrip, KINDS, placeUrl, STYLE_KEYS, STYLES, toItem, type Place, type PlanDay, type PlanItem, type Slot, type Style } from "../lib/planner";
import { must, supabase } from "../lib/supabase";
import { capacityFromWindows, dayWindows, type TripFlight } from "../lib/stay";
import type { Preferences, TripPlan } from "../lib/types";
import { ErrorBox, Section } from "./ui";

const WEEKDAYS = [tk("Sun"), tk("Mon"), tk("Tue"), tk("Wed"), tk("Thu"), tk("Fri"), tk("Sat")];

export function weekday(iso: string): string {
  return t(WEEKDAYS[new Date(`${iso.slice(0, 10)}T00:00:00Z`).getUTCDay()]);
}

const SHORT_KINDS: Record<string, string> = {
  sights: tk("Sights"),
  museums: tk("Museums"),
  viewpoints: tk("Viewpoints"),
  parks: tk("Parks"),
  markets: tk("Markets"),
  temples: tk("Temples"),
  nature: tk("Nature"),
  family: tk("Zoos and theme parks"),
  shopping: tk("Malls"),
};

export function planLabel(p: TripPlan): string {
  return p.name || p.city;
}

const SLOTS: Record<Slot, string> = {
  day: tk("Day trip"),
  morning: tk("Morning"),
  afternoon: tk("Afternoon"),
  evening: tk("Evening"),
};

/** Short facts under a place: must-see, how far for a day trip, hours, price. */
function facts(p: Place | undefined): string[] {
  if (!p) return [];
  return [
    p.must ? t("Must-see") : "",
    isDayTrip(p) ? t("{n} km away", { n: Math.round(p.dist_km) }) : "",
    p.hours ? t("Hours: {hours}", { hours: p.hours }) : "",
    p.price ? t("Price: {price}", { price: p.price }) : "",
  ].filter(Boolean);
}

function kindLabel(k?: string): string {
  return k && KINDS[k] && SHORT_KINDS[k] ? t(SHORT_KINDS[k]) : "";
}

export function PlanDetail({
  plan,
  prefs,
  flight,
  note,
  onEdit,
  onDeleted,
}: {
  plan: TripPlan;
  prefs: Preferences | null;
  flight?: TripFlight;
  note: string | null;
  onEdit: () => void;
  onDeleted: () => void;
}) {
  const [days, setDays] = useState<PlanDay[]>(plan.days ?? []);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState<number | null>(null);
  const [custom, setCustom] = useState("");
  const [showGuide, setShowGuide] = useState(false);
  const [style, setStyle] = useState<Style>(plan.style ?? "classic");
  const placeOf = (id: string) => (plan.places ?? []).find((x) => x.id === id);
  const base = plan.base_lat !== null && plan.base_lon !== null ? { lat: plan.base_lat, lon: plan.base_lon } : null;
  const windows = dayWindows(days.map((d) => d.date), flight, prefs ?? {});
  const used = new Set(days.flatMap((d) => d.items.map((i) => i.id)));
  const unused = (plan.places ?? []).filter((p) => !used.has(p.id));
  // Plans made before Chinese names were kept: take them from the place list when it has them.
  const named = (it: PlanItem) => {
    const p = (plan.places ?? []).find((x) => x.id === it.id);
    return { name: it.name, name_zh: it.name_zh ?? p?.name_zh, local_name: it.local_name ?? p?.local_name };
  };

  const store = async (next: PlanDay[]) => {
    setDays(next);
    setError(null);
    try {
      must(await supabase().from("trip_plans").update({ days: next, updated_at: new Date().toISOString() }).eq("id", plan.id));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const change = (fn: (d: PlanDay[]) => void) => {
    const next = days.map((d) => ({ ...d, items: [...d.items] }));
    fn(next);
    return store(next);
  };

  const move = (d: number, i: number, by: number) =>
    change((n) => {
      const j = i + by;
      if (j < 0 || j >= n[d].items.length) return;
      [n[d].items[i], n[d].items[j]] = [n[d].items[j], n[d].items[i]];
    });
  const toDay = (d: number, i: number, target: number) =>
    change((n) => {
      const [it] = n[d].items.splice(i, 1);
      n[target].items.push(it);
    });
  const remove = (d: number, i: number) => change((n) => void n[d].items.splice(i, 1));
  const addItem = (d: number, item: PlanItem) => change((n) => void n[d].items.push(item));
  const setNote = (d: number, i: number) => {
    const cur = days[d].items[i].note ?? "";
    const v = prompt(t("Note for this stop (time, tickets, food…)"), cur);
    if (v === null) return;
    change((n) => {
      n[d].items[i] = { ...n[d].items[i], note: v.trim() || null };
    });
  };

  const arranged = (s: Style) => {
    const perDay = plan.stops_per_day ?? prefs?.plan_stops_per_day ?? 4;
    const dates = datesBetween(plan.start_date, plan.end_date);
    const caps = flight && prefs ? capacityFromWindows(dayWindows(dates, flight, prefs), perDay, prefs) : undefined;
    return arrangeDays(base!, plan.places ?? [], dates, perDay, caps, s);
  };

  const rearrange = () => {
    if (!base) return;
    if (!confirm(t("Spread places over the days again by area? Your own stops and notes are removed."))) return;
    store(arranged(style));
  };

  const restyle = async (s: Style) => {
    if (!base || s === style) return;
    if (!confirm(t("Arrange the days again in the new style? Changes you made to the days are replaced."))) return;
    const next = arranged(s);
    setStyle(s);
    setDays(next);
    setError(null);
    try {
      must(await supabase().from("trip_plans").update({ days: next, style: s, updated_at: new Date().toISOString() }).eq("id", plan.id));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const del = async () => {
    if (!confirm(t("Delete this plan?"))) return;
    try {
      must(await supabase().from("trip_plans").delete().eq("id", plan.id));
      onDeleted();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const addCustom = (d: number) => {
    const name = custom.trim();
    if (!name) return;
    setCustom("");
    setAdding(null);
    addItem(d, { id: `custom/${Date.now()}`, name, kind: "custom" });
  };

  return (
    <div className="space-y-3">
      <div className="card">
        <h1 className="text-xl font-bold">{planLabel(plan)}</h1>
        <p className="hint">
          {plan.name ? `${plan.city} · ` : ""}
          {day(plan.start_date, false)} – {day(plan.end_date)} · {tn(days.length, "{n} day", "{n} days")}
        </p>
        {plan.base_name && (
          <p className="mt-1 text-sm">
            {t("Each day starts from")}{" "}
            <a className="underline" href={base ? placeUrl({ name: plan.base_name, ...base }) : "#"} target="_blank" rel="noreferrer">
              {plan.base_name}
            </a>
          </p>
        )}
        {base && (plan.places ?? []).length > 0 && (
          <div className="mt-3">
            <div className="flex flex-wrap gap-2">
              {STYLE_KEYS.map((k) => (
                <button
                  key={k}
                  type="button"
                  className={`chip ${style === k ? "bg-brand-700 text-white ring-brand-700" : "ring-slate-200 dark:ring-slate-700"}`}
                  onClick={() => restyle(k)}
                >
                  {t(STYLES[k].label)}
                </button>
              ))}
            </div>
            <p className="hint mt-1">{t(STYLES[style].note)}</p>
          </div>
        )}
        {note && <p className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">{note}</p>}
        {plan.guide && (
          <div className="mt-3 rounded-xl bg-slate-50 p-3 text-sm dark:bg-slate-950">
            <p className={showGuide ? "" : "line-clamp-3"}>{getLang() === "en" ? plan.guide.extract : script(plan.guide.extract)}</p>
            <div className="mt-1 flex gap-4">
              <button className="hint underline" onClick={() => setShowGuide(!showGuide)}>
                {showGuide ? t("Less") : t("More")}
              </button>
              <a className="hint underline" href={plan.guide.url} target="_blank" rel="noreferrer">
                {t("Wikivoyage guide ↗")}
              </a>
            </div>
          </div>
        )}
      </div>

      {days.map((d, di) => {
        const route = dayRouteUrl(base, d.items);
        const tag = days.length > 1 && di === 0 ? ` · ${t("arrival")}` : days.length > 1 && di === days.length - 1 ? ` · ${t("departure")}` : "";
        return (
          <Section key={d.date} title={`${t("Day {n}", { n: di + 1 })} · ${weekday(d.date)} ${day(d.date, false)}${tag}`}>
            {windows[di]?.note && (
              <p className="-mt-2 text-sm text-brand-700 dark:text-brand-500">
                ✈︎ {windows[di].note} · {t("about {n} free hours", { n: windows[di].hours })}
              </p>
            )}
            {d.items.length === 0 && <p className="hint">{windows[di]?.note && windows[di].hours < 2 ? t("Travel day.") : t("Free day. Add a stop below.")}</p>}
            <ol className="space-y-2">
              {d.items.map((it, i) => (
                <li key={it.id + i} className="rounded-xl bg-slate-50 p-3 text-sm dark:bg-slate-950">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <a className="font-medium underline-offset-2 hover:underline" href={placeUrl(it)} target="_blank" rel="noreferrer">
                        {i + 1}. {placeName(named(it))}
                      </a>
                      <div className="hint">
                        {[it.slot ? t(SLOTS[it.slot]) : "", kindLabel(it.kind), placeSubName(named(it))].filter(Boolean).join(" · ")}
                      </div>
                      {facts(placeOf(it.id)).length > 0 && <div className="hint">{facts(placeOf(it.id)).join(" · ")}</div>}
                      {getLang() === "en" && placeOf(it.id)?.blurb && <div className="hint mt-1 italic">{placeOf(it.id)!.blurb}</div>}
                      {closedDays(placeOf(it.id)?.hours).includes(new Date(`${d.date}T00:00:00Z`).getUTCDay()) && (
                        <div className="mt-1 text-amber-700 dark:text-amber-400">{t("May be closed on {day}. Check the hours.", { day: weekday(d.date) })}</div>
                      )}
                      {it.note && <div className="mt-1">{it.note}</div>}
                    </div>
                    <div className="flex shrink-0 gap-1">
                      <button className="rounded-lg px-2 py-1 ring-1 ring-slate-200 dark:ring-slate-700" aria-label={t("Earlier")} onClick={() => move(di, i, -1)}>
                        ↑
                      </button>
                      <button className="rounded-lg px-2 py-1 ring-1 ring-slate-200 dark:ring-slate-700" aria-label={t("Later")} onClick={() => move(di, i, 1)}>
                        ↓
                      </button>
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
                    {days.length > 1 && (
                      <select
                        className="hint rounded-lg bg-transparent py-1 underline"
                        value=""
                        onChange={(e) => e.target.value !== "" && toDay(di, i, Number(e.target.value))}
                      >
                        <option value="">{t("Move to…")}</option>
                        {days.map((x, k) =>
                          k === di ? null : (
                            <option key={x.date} value={k}>
                              {t("Day {n}", { n: k + 1 })}
                            </option>
                          ),
                        )}
                      </select>
                    )}
                    <button className="hint underline" onClick={() => setNote(di, i)}>
                      {it.note ? t("Edit note") : t("Add note")}
                    </button>
                    <button className="hint underline" onClick={() => remove(di, i)}>
                      {t("Remove")}
                    </button>
                  </div>
                </li>
              ))}
            </ol>
            {adding === di ? (
              <div className="space-y-2">
                <div className="flex gap-2">
                  <input
                    className="input"
                    placeholder={t("Your own stop, e.g. Dinner at Fengjia market")}
                    value={custom}
                    onChange={(e) => setCustom(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && addCustom(di)}
                  />
                  <button className="btn-primary px-4" onClick={() => addCustom(di)}>
                    {t("Add")}
                  </button>
                </div>
                {unused.length > 0 && (
                  <select
                    className="input"
                    value=""
                    onChange={(e) => {
                      const p = unused.find((x) => x.id === e.target.value);
                      if (p) {
                        addItem(di, toItem(p));
                        setAdding(null);
                      }
                    }}
                  >
                    <option value="">{t("…or pick a place nearby")}</option>
                    {unused.map((p) => (
                      <option key={p.id} value={p.id}>
                        {placeName(p)} · {p.dist_km} km
                      </option>
                    ))}
                  </select>
                )}
                <button className="hint underline" onClick={() => setAdding(null)}>
                  {t("Cancel")}
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <button className="btn-ghost text-sm" onClick={() => setAdding(di)}>
                  {t("+ Add a stop")}
                </button>
                {route ? (
                  <a className="btn-ghost text-sm" href={route} target="_blank" rel="noreferrer">
                    {t("Day's route ↗")}
                  </a>
                ) : (
                  <span />
                )}
              </div>
            )}
          </Section>
        );
      })}

      {unused.length > 0 && (
        <Section title={t("More places and day trips")} note={t("Not in your days yet. Best known first.")}>
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {unused.slice(0, 30).map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <div className="min-w-0">
                  <a className="block truncate font-medium hover:underline" href={p.wiki ?? placeUrl(p)} target="_blank" rel="noreferrer">
                    {placeName(p)}
                  </a>
                  <div className="hint truncate">
                    {[p.must ? t("Must-see") : "", isDayTrip(p) ? t("Day trip") : "", kindLabel(p.kind), placeSubName(p), `${p.dist_km} km`, p.hours].filter(Boolean).join(" · ")}
                  </div>
                </div>
                <select
                  className="hint shrink-0 rounded-lg bg-transparent py-1 underline"
                  value=""
                  onChange={(e) => e.target.value !== "" && addItem(Number(e.target.value), toItem(p))}
                >
                  <option value="">{t("Add to…")}</option>
                  {days.map((x, k) => (
                    <option key={x.date} value={k}>
                      {t("Day {n}", { n: k + 1 })}
                    </option>
                  ))}
                </select>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <ErrorBox error={error} />
      <div className="grid grid-cols-3 gap-2">
        <button className="btn-ghost" onClick={onEdit}>
          {t("Edit")}
        </button>
        <button className="btn-ghost" onClick={rearrange} disabled={!base}>
          {t("Rearrange")}
        </button>
        <button className="btn-danger" onClick={del}>
          {t("Delete")}
        </button>
      </div>
    </div>
  );
}

export function Plans({ plans, onOpen, onAdd }: { plans: TripPlan[]; onOpen: (id: string) => void; onAdd: () => void }) {
  return (
    <div className="space-y-3">
      {plans.length === 0 ? (
        <div className="card text-sm">
          <p className="font-medium">{t("No plans yet.")}</p>
          <p className="hint mt-1">
            {t("Make a day-by-day plan for a stay: open a hotel or a route and tap \"Plan the days\", or start one here. Must-sees and day trips come from the Wikivoyage guide, places nearby from OpenStreetMap, grouped into days by area.")}
          </p>
        </div>
      ) : (
        plans.map((p) => (
          <button key={p.id} className="card block w-full text-left" onClick={() => onOpen(p.id)}>
            <div className="text-lg font-semibold">{planLabel(p)}</div>
            <div className="hint">
              {p.name ? `${p.city} · ` : ""}
              {day(p.start_date, false)} – {day(p.end_date)} ·{" "}
              {tn((p.days ?? []).reduce((n, d) => n + d.items.length, 0), "{n} stop", "{n} stops")}
              {p.base_name ? ` · ${t("from {place}", { place: p.base_name })}` : ""}
            </div>
          </button>
        ))
      )}
      <button className="btn-primary w-full" onClick={onAdd}>
        {t("+ New plan")}
      </button>
    </div>
  );
}
