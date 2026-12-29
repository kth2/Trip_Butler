import { useRef, useState } from "react";
import { t } from "../lib/i18n";
import { HAS_CJK, placeName, placeSubName, script } from "../lib/names";
import { placesAround, searchPlaces, type Found } from "../lib/placesearch";
import { DAY_TRIP_KM, placeUrl, type Place, type PlanDay, type Point } from "../lib/planner";
import { Icon } from "./icons";
import { kindLabel } from "./PlanDetail";
import { Sheet } from "./Sheet";
import { Chip, ErrorBox } from "./ui";

interface Listing {
  /** What was searched. */
  query: string;
  /** Set when the list is the sights around this place. */
  around: Place | null;
  places: Found[];
  far: boolean;
}

/** Search the map for somewhere to go and put it on a day. */
export function AddPlace({
  days,
  start,
  city,
  base,
  unused,
  dayOf,
  onAdd,
  onPick,
  onText,
  onClose,
}: {
  days: PlanDay[];
  start: number;
  city: string;
  base: Point | null;
  unused: Place[];
  dayOf: (p: Place) => number;
  onAdd: (day: number, p: Place) => void;
  onPick: (day: number, p: Place) => void;
  onText: (day: number, name: string) => void;
  onClose: () => void;
}) {
  const [target, setTarget] = useState(start);
  const [q, setQ] = useState("");
  const [list, setList] = useState<Listing | null>(null);
  const [before, setBefore] = useState<Listing | null>(null); // the search a "near here" list came from
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const turn = useRef(0); // only the newest search may show its answer
  const text = q.trim();

  const run = async (label: string, work: () => Promise<Listing>, back: Listing | null) => {
    const mine = ++turn.current;
    setBusy(label);
    setError(null);
    try {
      const got = await work();
      if (mine !== turn.current) return;
      setList(got);
      setBefore(back);
    } catch (e) {
      if (mine === turn.current) setError((e as Error).message);
    } finally {
      if (mine === turn.current) setBusy(null);
    }
  };

  const search = () => {
    if (!text || busy) return;
    run(t("Searching for {place}…", { place: text }), async () => ({ query: text, around: null, ...(await searchPlaces(text, city, base)) }), null);
  };
  const around = (p: Place) =>
    run(t("Looking around {place}…", { place: placeName(p) }), async () => ({ query: text, around: p, places: await placesAround(p, base), far: false }), list);

  const row = (p: Found, add: (day: number, p: Place) => void) => {
    const on = dayOf(p);
    const name = placeName(p);
    const area = p.area && (HAS_CJK.test(p.area) ? script(p.area) : p.area);
    return (
      <li key={p.id} className="flex items-start gap-3 py-3 text-sm">
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-bold leading-snug">{name}</p>
          <p className="hint">{[kindLabel(p.kind), placeSubName(p), base ? t("{n} km away", { n: p.dist_km < 10 ? p.dist_km : Math.round(p.dist_km) }) : ""].filter(Boolean).join(" · ")}</p>
          {area && <p className="hint line-clamp-2">{area}</p>}
          {base && p.dist_km > DAY_TRIP_KM && <p className="mt-0.5 text-[13px] text-amber-700 dark:text-amber-400">{t("Far out: leave most of a day for it.")}</p>}
          <div className="mt-1 flex flex-wrap gap-x-5">
            <a className="link py-1.5" href={placeUrl(p)} target="_blank" rel="noreferrer">
              {t("See on the map")}
            </a>
            {list && !list.around && (
              <button type="button" className="link py-1.5" disabled={!!busy} onClick={() => around(p)}>
                {t("Sights near it")}
              </button>
            )}
          </div>
        </div>
        {on >= 0 ? (
          <span className="shrink-0 py-2.5 font-semibold text-slate-500 dark:text-slate-400">{t("On day {n}", { n: on + 1 })}</span>
        ) : (
          <button type="button" className="btn-primary shrink-0 px-4 py-2.5 text-sm" aria-label={t("Add {place} to day {n}", { place: name, n: target + 1 })} onClick={() => add(target, p)}>
            {t("Add")}
          </button>
        )}
      </li>
    );
  };

  return (
    <Sheet title={t("Add a stop")} onClose={onClose}>
      <div className="space-y-4">
        {days.length > 1 && (
          <div role="group" aria-label={t("Which day")} className="no-bar -mx-5 flex gap-2 overflow-x-auto px-5 py-1">
            {days.map((d, i) => (
              <Chip key={d.date} on={i === target} onClick={() => setTarget(i)}>
                {t("Day {n}", { n: i + 1 })}
              </Chip>
            ))}
          </div>
        )}
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            search();
          }}
        >
          <input
            className="input min-w-0 flex-1"
            type="search"
            enterKeyHint="search"
            autoFocus
            aria-label={t("Place or area")}
            placeholder={t("Place or area, e.g. Sanxingdui")}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <button className="btn-primary shrink-0 px-4" disabled={!text || !!busy}>
            {t("Search")}
          </button>
        </form>
        {busy && (
          <p className="hint" role="status">
            {busy}
          </p>
        )}
        <ErrorBox error={error} />

        {list && (
          <div>
            {before && (
              <button
                type="button"
                className="link flex items-center gap-1 py-1.5 text-sm"
                onClick={() => {
                  setList(before);
                  setBefore(null);
                }}
              >
                <Icon name="back" className="h-4 w-4" />
                {t("Back to the results for {place}", { place: before.query })}
              </button>
            )}
            {list.around && <h3 className="font-bold">{t("Sights near {place}", { place: placeName(list.around) })}</h3>}
            {list.far && <p className="text-sm text-amber-700 dark:text-amber-400">{t("Nothing near {city} matches. These are farther away.", { city })}</p>}
            {list.places.length ? (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">{list.places.map((p) => row(p, onAdd))}</ul>
            ) : (
              <p className="hint">
                {list.around
                  ? t("No sights found within 5 km.")
                  : t("Nothing found for {place}. Try a shorter name, or the local or English name.", { place: list.query })}
              </p>
            )}
          </div>
        )}

        {text && !busy && (
          <button
            type="button"
            className="link block py-1.5 text-left text-sm"
            onClick={() => {
              onText(target, text);
              onClose();
            }}
          >
            {t("Just add \"{text}\" as typed, without a map place", { text })}
          </button>
        )}

        {!list && !busy && unused.length > 0 && (
          <div>
            <h3 className="font-bold">{t("Already found nearby")}</h3>
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">{unused.slice(0, 15).map((p) => row(p, onPick))}</ul>
          </div>
        )}
      </div>
    </Sheet>
  );
}
