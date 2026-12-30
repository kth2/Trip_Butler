import { getLang, t, tk, tn } from "../lib/i18n";
import { placeName, placeSubName, script } from "../lib/names";
import { useMemo, useState } from "react";
import { gatherPlaces } from "../lib/guidebook";
import { day } from "../lib/format";
import { getawayTo, placeId, placeTrip, removeTrip, transitLine, withGetaways } from "../lib/getaways";
import { closedDays, dayRouteUrl, datesBetween, isDayTrip, isStayTrip, KINDS, placeUrl, rearrangeKeeping, samePlace, STYLE_KEYS, STYLES, toItem, withOwn, type Place, type PlanDay, type PlanItem, type Slot, type Style } from "../lib/planner";
import { must, supabase } from "../lib/supabase";
import { capacityFromWindows, dayWindows, type TripFlight } from "../lib/stay";
import type { Preferences, TripPlan, Watch } from "../lib/types";
import { cityLabel } from "../lib/trip";
import type { ShareDoc } from "../lib/share";
import { AddPlace } from "./AddPlace";
import { Icon } from "./icons";
import { PlanMap } from "./PlanMap";
import { SharePlan } from "./SharePlan";
import { Hero, PhotoCredit, PhotoFill, useCityPhoto, usePlacePhotos } from "./Photo";
import { askConfirm, askText, Sheet } from "./Sheet";
import { TripList, TripSheet } from "./Trips";
import { Chip, Empty, ErrorBox, RowButton, RowGroup, Section } from "./ui";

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

const SLOTS: Record<Slot, string> = {
  day: tk("Day trip"),
  morning: tk("Morning"),
  afternoon: tk("Afternoon"),
  evening: tk("Evening"),
};

function slotLabel(it: PlanItem): string {
  return it.stay ? t("Trip with a night away") : it.slot ? t(SLOTS[it.slot]) : "";
}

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

export function kindLabel(k?: string): string {
  return k && KINDS[k] && SHORT_KINDS[k] ? t(SHORT_KINDS[k]) : "";
}

export function PlanDetail({
  plan,
  trip,
  prefs,
  flight,
  note,
  onEdit,
  onDeleted,
}: {
  plan: TripPlan;
  trip?: Watch;
  prefs: Preferences | null;
  flight?: TripFlight;
  note: string | null;
  onEdit: () => void;
  onDeleted: () => void;
}) {
  const [days, setDays] = useState<PlanDay[]>(plan.days ?? []);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState<number | null>(null);
  const [sharing, setSharing] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [menu, setMenu] = useState<[number, number] | null>(null);
  const cityPhoto = useCityPhoto({ code: trip?.destination, city: plan.city });
  const [style, setStyle] = useState<Style>(plan.style ?? "classic");
  const [places, setPlaces] = useState<Place[]>(plan.places ?? []);
  const [busy, setBusy] = useState<string | null>(null);
  const [placesNote, setPlacesNote] = useState<string | null>(null);
  const [openTrip, setOpenTrip] = useState<Place | null>(null);
  const base = useMemo(() => (plan.base_lat !== null && plan.base_lon !== null ? { lat: plan.base_lat, lon: plan.base_lon } : null), [plan.base_lat, plan.base_lon]);
  // Plans made before the train trips were known get them too.
  const all = useMemo(() => (base ? withGetaways(places, base) : places), [places, base]);
  const placeOf = (id: string) => all.find((x) => x.id === placeId(id));
  const windows = dayWindows(days.map((d) => d.date), flight, prefs ?? {});
  const used = new Set(days.flatMap((d) => d.items.map((i) => placeId(i.id))));
  const unused = all.filter((p) => !used.has(p.id));
  const trips = unused.filter((p) => isDayTrip(p) || isStayTrip(p));
  const nearby = unused.filter((p) => !isDayTrip(p) && !isStayTrip(p));
  // Plans made before Chinese names were kept: take them from the place list when it has them.
  const named = (it: PlanItem) => {
    const p = placeOf(it.id);
    return { name: it.name, name_zh: it.name_zh ?? p?.name_zh, local_name: it.local_name ?? p?.local_name };
  };

  const photos = usePlacePhotos([...days.flatMap((d) => d.items.map((i) => ({ ...placeOf(i.id), ...i, ...named(i), id: placeId(i.id) }))), ...trips.slice(0, 20), ...nearby.slice(0, 30)]);
  const photoOf = (id: string) => photos(placeId(id));
  /** How to get to a stop outside town, and what this day of a longer trip holds. */
  const transitOf = (it: PlanItem): string[] => {
    const p = placeOf(it.id);
    if (it.lat == null || it.lon == null || !(it.stay || (p && isDayTrip(p)))) return [];
    const g = getawayTo({ lat: it.lat, lon: it.lon }, base);
    const line = !it.stay || it.stay.n === 1 || it.stay.n === it.stay.of ? transitLine({ lat: it.lat, lon: it.lon, by: p?.by }, base) : null;
    return [
      line ?? "",
      it.stay ? t("Day {n} of {of} away", { n: it.stay.n, of: it.stay.of }) + (g?.plan?.[it.stay.n - 1] ? ` · ${t(g.plan[it.stay.n - 1])}` : "") : "",
      it.stay && it.stay.n < it.stay.of ? t("You sleep there tonight, not at your hotel in town.") : "",
    ].filter(Boolean);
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
  const remove = (d: number, i: number) => {
    const stay = days[d].items[i].stay;
    return stay ? store(removeTrip(days, stay.id)) : change((n) => void n[d].items.splice(i, 1));
  };
  /** Add a place found by searching. It joins the plan's places, so its hours and article stay with it. */
  const addFound = async (d: number, found: Place) => {
    const { places: list, place } = withOwn(places, found);
    const next = days.map((x, i) => (i === d ? { ...x, items: [...x.items, toItem(place)] } : x));
    setPlaces(list);
    setDays(next);
    setError(null);
    try {
      must(await supabase().from("trip_plans").update({ days: next, places: list, updated_at: new Date().toISOString() }).eq("id", plan.id));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  /** The day a found place is already on, or -1. */
  const dayOf = (p: Place) => {
    const ids = new Set([p.id, ...places.filter((x) => samePlace(x, p)).map((x) => x.id)]);
    return days.findIndex((d) => d.items.some((i) => ids.has(i.id)));
  };
  const addItem = (d: number, item: PlanItem) => change((n) => void n[d].items.push(item));
  const setNote = async (d: number, i: number) => {
    const cur = days[d].items[i].note ?? "";
    const v = await askText({ title: t("Note for this stop"), placeholder: t("Time, tickets, food…"), value: cur, yes: t("Save") });
    if (v === null) return;
    change((n) => {
      n[d].items[i] = { ...n[d].items[i], note: v.trim() || null };
    });
  };

  const arranged = (s: Style, from: Place[] = places) => {
    const perDay = plan.stops_per_day ?? prefs?.plan_stops_per_day ?? 4;
    const dates = datesBetween(plan.start_date, plan.end_date);
    const caps = flight && prefs ? capacityFromWindows(dayWindows(dates, flight, prefs), perDay, prefs) : undefined;
    return rearrangeKeeping(base!, from, { places, days }, dates, perDay, caps, s);
  };

  /** Plans made before the guide was used have no must-sees or day trips: look again. */
  const freshPlaces = async (force = false): Promise<Place[]> => {
    if (!base || (!force && places.some((p) => p.id.startsWith("wv")))) return places;
    const radius = plan.radius_km ?? prefs?.plan_radius_km ?? 8;
    const kinds = plan.kinds ?? prefs?.plan_kinds ?? ["sights", "museums", "viewpoints", "parks", "markets", "temples"];
    const got = await gatherPlaces(plan.city, base, radius, kinds, setBusy);
    setPlacesNote(got.note);
    return got.places;
  };

  /** Arrange in a style, with fresh places when needed, and save. */
  const apply = async (s: Style, force = false) => {
    setError(null);
    try {
      const from = await freshPlaces(force);
      const next = arranged(s, from);
      setStyle(s);
      setPlaces(next.places);
      setDays(next.days);
      setBusy(t("Saving…"));
      must(await supabase().from("trip_plans").update({ days: next.days, style: s, places: next.places, updated_at: new Date().toISOString() }).eq("id", plan.id));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const rearrange = async () => {
    if (!base) return;
    if (!(await askConfirm({ title: t("Arrange the days again?"), body: t("Places are looked up again and spread over the days by area. Places you searched for and added stay; other stops you typed and notes are removed."), yes: t("Rearrange") }))) return;
    apply(style, true);
  };

  const restyle = async (s: Style) => {
    if (!base || s === style || busy) return;
    if (!(await askConfirm({ title: t("Arrange the days in this style?"), body: t("Places you searched for and added stay. Other changes to the days are replaced."), yes: t("Rearrange") }))) return;
    apply(s);
  };

  const del = async () => {
    if (!(await askConfirm({ title: t("Delete this plan?"), body: t("The days, notes and places in it are gone for good."), yes: t("Delete"), danger: true }))) return;
    try {
      must(await supabase().from("trip_plans").delete().eq("id", plan.id));
      onDeleted();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const city = cityLabel(plan.city, trip);
  const title = plan.name || city;
  const sub = [plan.name && !plan.name.includes(city) ? city : null, `${day(plan.start_date, false)} – ${day(plan.end_date, false)}`, tn(days.length, "{n} day", "{n} days")].filter(Boolean).join(" · ");
  const dayTag = (i: number) => (days.length > 1 && i === 0 ? t("arrival") : days.length > 1 && i === days.length - 1 ? t("departure") : "");
  /** A route on the map from the hotel and back makes no sense when you sleep elsewhere. */
  const routeOf = (d: PlanDay, from: typeof base) => (d.items.some((x) => x.stay) ? null : dayRouteUrl(from, d.items));
  const emptyText = (i: number) => (windows[i]?.note && windows[i].hours < 2 ? t("Travel day.") : null);

  /** The plan as friends get it. `personal` keeps the hotel, flight times and notes in. */
  const shareDoc = (personal: boolean): ShareDoc => ({
    title,
    sub,
    photo: cityPhoto,
    hotel: personal && plan.base_name ? { name: plan.base_name, url: placeUrl({ name: plan.base_name, ...base }) } : null,
    days: days.map((d, di) => ({
      title: t("Day {n}", { n: di + 1 }),
      sub: [weekday(d.date), day(d.date, false), dayTag(di)].filter(Boolean).join(" · "),
      flight: (personal && windows[di]?.note) || null,
      // The route starts at the hotel, so it gives the hotel away too.
      route: routeOf(d, personal ? base : null),
      empty: emptyText(di) ?? t("Free day."),
      stops: d.items.map((it, i) => {
        const p = placeOf(it.id);
        return {
          slot: it.slot && it.slot !== d.items[i - 1]?.slot ? slotLabel(it) : null,
          name: placeName(named(it)),
          lines: [[kindLabel(it.kind), placeSubName(named(it))].filter(Boolean).join(" · "), facts(p).join(" · "), ...transitOf(it), (getLang() === "en" && p?.blurb) || ""].filter(Boolean),
          note: (personal && it.note) || null,
          url: placeUrl(it),
          photo: photoOf(it.id),
        };
      }),
    })),
  });
  const jump = (i: number) => document.getElementById(`day-${i + 1}`)?.scrollIntoView({ behavior: "smooth" });

  return (
    <div className="space-y-4">
      <Hero
        photo={cityPhoto}
        title={title}
        sub={sub}
      />
      <div className="card relative -mt-10 space-y-3">
        {plan.guide && (
          <div className="text-[15px] leading-relaxed">
            <p className={showGuide ? "" : "line-clamp-3"}>{getLang() === "en" ? plan.guide.extract : script(plan.guide.extract)}</p>
            <div className="mt-1 flex gap-5 text-sm">
              <button className="link py-1" onClick={() => setShowGuide(!showGuide)}>
                {showGuide ? t("Less") : t("More")}
              </button>
              <a className="link py-1" href={plan.guide.url} target="_blank" rel="noreferrer">
                {t("Wikivoyage guide")}
              </a>
            </div>
          </div>
        )}
        {plan.base_name && (
          <p className="flex items-center gap-2 text-sm">
            <Icon name="bed" className="h-5 w-5 text-brand-700 dark:text-brand-500" />
            <span className="min-w-0">
              {t("Each day starts from")}{" "}
              <a className="link" href={base ? placeUrl({ name: plan.base_name, ...base }) : "#"} target="_blank" rel="noreferrer">
                {plan.base_name}
              </a>
            </span>
          </p>
        )}
        {base && (
          <div>
            <div className="no-bar -mx-4 flex gap-2 overflow-x-auto px-4 py-1">
              {STYLE_KEYS.map((k) => (
                <Chip key={k} on={style === k} onClick={() => restyle(k)}>
                  {t(STYLES[k].label)}
                </Chip>
              ))}
            </div>
            <p className="hint mt-1">{busy ?? t(STYLES[style].note)}</p>
          </div>
        )}
        <button type="button" className="btn-ghost w-full" onClick={() => setSharing(true)}>
          <Icon name="share" />
          {t("Share this plan")}
        </button>
        {placesNote && <p className="rounded-2xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">{placesNote}</p>}
        {note && <p className="rounded-2xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">{note}</p>}
      </div>
      <ErrorBox error={error} />

      {base && (
        <Section title={t("Map")} note={t("Numbers are day and stop. Tap one for its name.")}>
          <PlanMap
            base={base}
            baseLabel={plan.base_name ?? plan.city}
            stops={days.flatMap((d, di) =>
              d.items
                // A trip hundreds of km away would shrink the city to a dot.
                .filter((i) => !i.stay && i.lat !== null && i.lat !== undefined && i.lon !== null && i.lon !== undefined)
                .map((i, k) => ({ lat: i.lat!, lon: i.lon!, label: placeName(named(i)), day: di + 1, order: d.items.length > 1 ? k + 1 : undefined })),
            )}
          />
        </Section>
      )}

      {days.length > 1 && (
        <nav aria-label={t("Days")} className="no-bar sticky top-0 z-20 -mx-4 flex gap-1 overflow-x-auto bg-slate-50/95 py-2 pl-[4.5rem] pr-4 pt-[max(env(safe-area-inset-top),0.75rem)] backdrop-blur dark:bg-slate-950/95">
          {days.map((d, i) => (
            <button key={d.date} type="button" onClick={() => jump(i)} className="shrink-0 rounded-2xl px-3 py-1.5 text-center active:bg-slate-200 dark:active:bg-slate-800">
              <span className="block text-sm font-bold">{t("Day {n}", { n: i + 1 })}</span>
              <span className="hint block text-xs">{day(d.date, false)}</span>
            </button>
          ))}
        </nav>
      )}

      {days.map((d, di) => {
        const route = routeOf(d, base);
        return (
          <section key={d.date} id={`day-${di + 1}`} className="scroll-mt-20 space-y-3">
            <div className="flex items-end justify-between gap-3 px-1 pt-2">
              <div>
                <h2 className="text-xl font-bold">{t("Day {n}", { n: di + 1 })}</h2>
                <p className="hint">{[weekday(d.date), day(d.date, false), dayTag(di)].filter(Boolean).join(" · ")}</p>
              </div>
              {route && (
                <a className="link flex items-center gap-1.5 py-1 text-sm" href={route} target="_blank" rel="noreferrer">
                  <Icon name="route" className="h-4 w-4" />
                  {t("See the route")}
                </a>
              )}
            </div>
            {windows[di]?.note && (
              <p className="flex items-start gap-2 px-1 text-sm text-brand-700 dark:text-brand-500">
                <Icon name="plane" className="mt-0.5 h-4 w-4" />
                <span>
                  {windows[di].note} · {t("about {n} free hours", { n: windows[di].hours })}
                </span>
              </p>
            )}
            {d.items.length === 0 && <p className="hint px-1">{emptyText(di) ?? t("Free day. Add a stop below.")}</p>}
            <ol className="card divide-y divide-slate-100 p-0 empty:hidden dark:divide-slate-800">
              {d.items.map((it, i) => {
                const p = placeOf(it.id);
                const extra = facts(p);
                const newSlot = it.slot && it.slot !== d.items[i - 1]?.slot;
                return (
                  <li key={it.id + i} className="p-3">
                    {newSlot && <p className="mb-2 px-1 text-sm font-semibold text-brand-700 dark:text-brand-500">{slotLabel(it)}</p>}
                    <div className="flex gap-3">
                      <a href={placeUrl(it)} target="_blank" rel="noreferrer" className="relative h-20 w-20 shrink-0 overflow-hidden rounded-2xl" aria-label={t("Open {place} in maps", { place: placeName(named(it)) })}>
                        <PhotoFill photo={photoOf(it.id)} small />
                      </a>
                      <div className="min-w-0 flex-1 text-sm">
                        <a className="text-base font-bold leading-snug" href={placeUrl(it)} target="_blank" rel="noreferrer">
                          {placeName(named(it))}
                        </a>
                        <div className="hint">{[kindLabel(it.kind), placeSubName(named(it))].filter(Boolean).join(" · ")}</div>
                        {extra.length > 0 && <div className="hint mt-0.5">{extra.join(" · ")}</div>}
                        {transitOf(it).map((x) => (
                          <div key={x} className="mt-1">
                            {x}
                          </div>
                        ))}
                        {p && (it.stay || isDayTrip(p)) && (
                          <button type="button" className="link py-1.5" onClick={() => setOpenTrip(p)}>
                            {t("Getting there and tips")}
                          </button>
                        )}
                        {getLang() === "en" && p?.blurb && <div className="hint mt-1">{p.blurb}</div>}
                      </div>
                      <button
                        type="button"
                        className="-mr-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-slate-500 active:bg-slate-100 dark:active:bg-slate-800"
                        aria-label={t("Change {place}", { place: placeName(named(it)) })}
                        onClick={() => setMenu([di, i])}
                      >
                        <Icon name="more" />
                      </button>
                    </div>
                    {closedDays(p?.hours).includes(new Date(`${d.date}T00:00:00Z`).getUTCDay()) && (
                      <p className="mt-2 px-1 text-sm text-amber-700 dark:text-amber-400">{t("May be closed on {day}. Check the hours.", { day: weekday(d.date) })}</p>
                    )}
                    {it.note && (
                      <p className="mt-2 flex gap-2 rounded-2xl bg-mango-100 px-3 py-2 text-sm text-mango-900">
                        <Icon name="note" className="mt-0.5 h-4 w-4" />
                        {it.note}
                      </p>
                    )}
                  </li>
                );
              })}
            </ol>
            <button className="link flex items-center gap-1.5 px-1 py-2 text-sm" onClick={() => setAdding(di)}>
              <Icon name="plus" className="h-4 w-4" />
              {t("Add a stop")}
            </button>
          </section>
        );
      })}

      <section className="card space-y-3">
        <div>
          <h2 className="text-lg font-bold">{t("Somewhere else in mind?")}</h2>
          <p className="hint mt-0.5">{t("Type a place or an area that isn't listed. I find it on the map, with the sights around it.")}</p>
        </div>
        <button type="button" className="btn-ghost w-full" onClick={() => setAdding(0)}>
          <Icon name="search" />
          {t("Search for a place")}
        </button>
      </section>

      {adding !== null && (
        <AddPlace
          days={days}
          start={adding}
          city={plan.city}
          base={base}
          unused={unused}
          dayOf={dayOf}
          onAdd={addFound}
          onPick={(d, p) => addItem(d, toItem(p))}
          onText={(d, name) => addItem(d, { id: `custom/${Date.now()}`, name, kind: "custom" })}
          onClose={() => setAdding(null)}
        />
      )}

      {sharing && <SharePlan docFor={shareDoc} onClose={() => setSharing(false)} />}

      {menu && days[menu[0]]?.items[menu[1]] && (
        <Sheet title={placeName(named(days[menu[0]].items[menu[1]]))} onClose={() => setMenu(null)}>
          {(() => {
            const [di, i] = menu;
            const it = days[di].items[i];
            const act = (fn: () => unknown) => () => {
              setMenu(null);
              fn();
            };
            return (
              <div className="-mx-5 divide-y divide-slate-100 dark:divide-slate-800">
                <RowButton icon="note" label={it.note ? t("Edit note") : t("Add note")} onClick={act(() => setNote(di, i))} />
                {i > 0 && <RowButton icon="up" label={t("Go here earlier")} onClick={act(() => move(di, i, -1))} />}
                {i < days[di].items.length - 1 && <RowButton icon="down" label={t("Go here later")} onClick={act(() => move(di, i, 1))} />}
                {days.length > 1 && !it.stay && (
                  <div className="px-4 py-3">
                    <p className="mb-2 text-[15px] font-medium">{t("Move to another day")}</p>
                    <div className="flex flex-wrap gap-2">
                      {days.map((x, k) =>
                        k === di ? null : (
                          <Chip key={x.date} on={false} onClick={act(() => toDay(di, i, k))}>
                            {t("Day {n}", { n: k + 1 })}
                          </Chip>
                        ),
                      )}
                    </div>
                  </div>
                )}
                <RowButton icon="trash" label={it.stay ? t("Remove the whole trip") : t("Remove from the plan")} danger onClick={act(() => remove(di, i))} />
                {photoOf(it.id) && (
                  <div className="px-5 pt-3">
                    <PhotoCredit photo={photoOf(it.id)} className="hint" />
                  </div>
                )}
              </div>
            );
          })()}
        </Sheet>
      )}

      <TripList trips={trips} base={base} photoOf={photoOf} onOpen={setOpenTrip} />
      {openTrip && (
        <TripSheet
          place={openTrip}
          base={base}
          days={days}
          nameOf={(it) => placeName(named(it))}
          onPlace={(start, of) => {
            const next = placeTrip(days, start, openTrip, of);
            setOpenTrip(null);
            store(next);
            setTimeout(() => jump(start), 100);
          }}
          onClose={() => setOpenTrip(null)}
        />
      )}

      {nearby.length > 0 && (
        <Section title={t("More places nearby")} note={t("Not in your days yet. Best known first.")}>
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {nearby.slice(0, 30).map((p) => (
              <li key={p.id} className="flex items-center gap-3 py-2.5 text-sm">
                <span className="relative h-14 w-14 shrink-0 overflow-hidden rounded-xl">
                  <PhotoFill photo={photoOf(p.id)} small />
                </span>
                <div className="min-w-0 flex-1">
                  <a className="block truncate font-medium hover:underline" href={p.wiki ?? placeUrl(p)} target="_blank" rel="noreferrer">
                    {placeName(p)}
                  </a>
                  <div className="hint truncate">
                    {[p.must ? t("Must-see") : "", kindLabel(p.kind), placeSubName(p), `${p.dist_km} km`, p.hours].filter(Boolean).join(" · ")}
                  </div>
                </div>
                <select
                  className="link w-20 shrink-0 bg-transparent py-2 text-sm"
                  aria-label={t("Add {place} to a day", { place: placeName(p) })}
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

      <RowGroup title={t("Manage")}>
        {trip && <RowButton icon="plane" label={t("See the flight")} href={`#/watch/${trip.id}`} />}
        <RowButton icon="edit" label={t("Edit dates and places")} onClick={onEdit} />
        <RowButton icon="refresh" label={t("Arrange the days again")} onClick={rearrange} disabled={!base} />
        <RowButton icon="trash" label={t("Delete this plan")} danger onClick={del} />
      </RowGroup>
      <p className="hint px-1 text-center text-xs">{t("Photos of sights come from their Wikipedia articles.")}</p>
    </div>
  );
}

export function Plans({ plans, watches }: { plans: TripPlan[]; watches: Watch[] }) {
  if (plans.length === 0)
    return (
      <Empty icon="map" title={t("No plans yet")}>
        {t("Tell me the city and the days. I pick the must-sees and day trips and group them by area, then you change what you like.")}
        <a className="btn-primary mt-5 w-full" href="#/plan/new">
          {t("Plan a trip")}
        </a>
      </Empty>
    );
  return (
    <div className="space-y-4">
      {plans.map((p) => (
        <PlanCard key={p.id} p={p} trip={watches.find((w) => w.id === p.trip_watch_id)} />
      ))}
      <a className="btn-ghost w-full" href="#/plan/new">
        <Icon name="plus" />
        {t("New plan")}
      </a>
    </div>
  );
}

function PlanCard({ p, trip }: { p: TripPlan; trip: Watch | undefined }) {
  const photo = useCityPhoto({ code: trip?.destination, city: p.city });
  const stops = (p.days ?? []).reduce((n, d) => n + d.items.length, 0);
  return (
    <a href={`#/plan/${p.id}`} className="relative block h-52 overflow-hidden rounded-3xl active:opacity-90">
      <PhotoFill photo={photo} />
      <span className="photo-shade absolute inset-0" />
      <span className="absolute inset-x-4 bottom-4 block text-white">
        <span className="block truncate text-2xl font-bold">{p.name || cityLabel(p.city, trip)}</span>
        <span className="block text-sm text-white/90">
          {day(p.start_date, false)} – {day(p.end_date, false)} · {tn((p.days ?? []).length, "{n} day", "{n} days")} · {tn(stops, "{n} place", "{n} places")}
        </span>
      </span>
    </a>
  );
}
