import { useState } from "react";
import { day } from "../lib/format";
import {
  CHECKED,
  getawayTo,
  legLine,
  lengthLabel,
  RAIL_URL,
  saleDate,
  tipsFor,
  transitLine,
  transitUrl,
  tripDays,
  tripNotices,
} from "../lib/getaways";
import { getLang, t } from "../lib/i18n";
import { placeName } from "../lib/names";
import { isStayTrip, placeUrl, type Place, type PlanDay, type PlanItem, type Point } from "../lib/planner";
import type { Photo } from "../lib/photos";
import { Icon, type IconName } from "./icons";
import { PhotoFill } from "./Photo";
import { Sheet } from "./Sheet";
import { Chip, Section } from "./ui";

/** Trips out of town: there and back in a day, then those with a night away. */
export function TripList({ trips, base, photoOf, onOpen }: { trips: Place[]; base: Point | null; photoOf: (id: string) => Photo | null; onOpen: (p: Place) => void }) {
  if (!trips.length) return null;
  // Ones with a known way there first; the rest stay in order of fame.
  const known = (p: Place) => (getawayTo(p, base) ? 0 : p.by ? 1 : 2);
  const sorted = [...trips].sort((a, b) => known(a) - known(b));
  const groups = [
    { title: t("There and back in a day"), list: sorted.filter((p) => !isStayTrip(p)).slice(0, 10) },
    { title: t("With a night or more there"), list: sorted.filter(isStayTrip).slice(0, 10) },
  ].filter((g) => g.list.length);
  return (
    <Section title={t("Trips by train and bus")} note={t("Places outside town. Tap one to see how to get there, how long it takes and what to watch out for, then pick the days.")}>
      {groups.map((g) => (
        <div key={g.title}>
          <h3 className="text-sm font-semibold text-brand-700 dark:text-brand-500">{g.title}</h3>
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {g.list.map((p) => (
              <li key={p.id}>
                <button type="button" className="flex w-full items-center gap-3 py-2.5 text-left text-sm" onClick={() => onOpen(p)}>
                  <span className="relative h-14 w-14 shrink-0 overflow-hidden rounded-xl">
                    <PhotoFill photo={photoOf(p.id)} small />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{placeName(p)}</span>
                    <span className="hint block">{transitLine(p, base, true) ?? t("{n} km away", { n: Math.round(p.dist_km) })}</span>
                    {isStayTrip(p) && (
                      <span className="hint block">{getawayTo(p, base) ? lengthLabel(tripDays(p, getawayTo(p, base))) : t("Needs at least one night")}</span>
                    )}
                  </span>
                  <Icon name="next" className="h-5 w-5 text-slate-400" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </Section>
  );
}

function Line({ icon, children }: { icon: IconName; children: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <Icon name={icon} className="mt-0.5 h-5 w-5 text-brand-700 dark:text-brand-500" />
      <div className="min-w-0 flex-1 space-y-1">{children}</div>
    </div>
  );
}

/** Everything about one trip, and the days to put it on. */
export function TripSheet({
  place,
  base,
  days,
  nameOf,
  onPlace,
  onClose,
}: {
  place: Place;
  base: Point | null;
  days: PlanDay[];
  nameOf: (it: PlanItem) => string;
  onPlace: (start: number, of: number) => void;
  onClose: () => void;
}) {
  const g = getawayTo(place, base);
  const of = tripDays(place, g);
  const at = days.findIndex((d) => d.items.some((x) => (x.stay?.id ?? x.id) === place.id));
  const [start, setStart] = useState<number | null>(null);
  const starts = days.map((_, i) => i).filter((i) => i + of <= days.length && i !== at);
  const label = (i: number) => (of > 1 ? t("Days {a}–{b}", { a: i + 1, b: i + of }) : t("Day {n}", { n: i + 1 }));
  const date = days[start ?? (at >= 0 ? at : 0)]?.date ?? "";
  const notices = start === null ? [] : tripNotices(days, start, place, of, nameOf);
  const rail = g && g.leg.mode !== "bus";
  return (
    <Sheet title={placeName(place)} onClose={onClose}>
      <div className="space-y-4 text-[15px] leading-relaxed">
        <Line icon="route">
          {g ? (
            <>
              <p className="font-medium">{legLine(g.leg)}</p>
              <p>{t(g.last)}</p>
            </>
          ) : (
            <>
              <p className="font-medium">{[transitLine(place, base), t("{n} km away", { n: Math.round(place.dist_km) })].filter(Boolean).join(" · ")}</p>
              {place.by?.text && (
                <p>
                  {getLang() !== "en" && <span className="hint">{t("From the English guide:")} </span>}
                  {place.by.text}
                </p>
              )}
              {!place.by && <p>{t("The guide doesn't say how to get there. Check the map before you go.")}</p>}
            </>
          )}
          <p className="flex flex-wrap gap-x-5 text-sm">
            {base && !g && (
              <a className="link py-1" href={transitUrl(base, place)} target="_blank" rel="noreferrer">
                {t("Times on Google Maps")}
              </a>
            )}
            {rail && (
              <a className="link py-1" href={RAIL_URL} target="_blank" rel="noreferrer">
                {t("Train times on 12306")}
              </a>
            )}
            <a className="link py-1" href={place.wiki ?? placeUrl(place)} target="_blank" rel="noreferrer">
              {t("About the place")}
            </a>
          </p>
        </Line>
        <Line icon="calendar">
          <p className="font-medium">{of > 1 && !g ? t("Needs at least one night") : lengthLabel(of)}</p>
          {g?.plan?.map((x, i) => (
            <p key={x}>
              <span className="font-medium">{t("Day {n}", { n: i + 1 })}</span> · {t(x)}
            </p>
          ))}
        </Line>
        {g && (
          <Line icon="note">
            <p className="font-medium">{t("Good to know")}</p>
            <ul className="list-disc space-y-1 pl-4">
              {tipsFor(g, date).map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
            <p className="hint">{t("Looked up on {date}. Times, fares and tickets change: check again before you buy.", { date: day(CHECKED) })}</p>
          </Line>
        )}
        <div className="border-t border-slate-100 pt-4 dark:border-slate-800">
          <p className="mb-2 font-medium">{at >= 0 ? t("In your plan on {days}. Move it to:", { days: label(at) }) : t("Put it on")}</p>
          {starts.length === 0 && at < 0 && <p className="hint">{t("Your plan has {n} days, too few for this trip. Make the stay longer to add it.", { n: days.length })}</p>}
          <div className="flex flex-wrap gap-2">
            {starts.map((i) => (
              <Chip key={i} on={start === i} onClick={() => setStart(i)}>
                {label(i)} · {day(days[i].date, false)}
              </Chip>
            ))}
          </div>
        </div>
        {start !== null && (
          <>
            {(notices.length > 0 || rail) && (
              <ul className="list-disc space-y-1 rounded-2xl bg-amber-50 py-3 pl-7 pr-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                {notices.map((x) => (
                  <li key={x}>{x}</li>
                ))}
                {rail && <li>{t("Train tickets for this day go on sale around {date}.", { date: day(saleDate(days[start].date), false) })}</li>}
              </ul>
            )}
            <button type="button" className="btn-primary w-full" onClick={() => onPlace(start, of)}>
              {t("Put it on {days}", { days: label(start) })}
            </button>
          </>
        )}
      </div>
    </Sheet>
  );
}
