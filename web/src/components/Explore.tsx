import { getLang, htmlLang, t, tk, tn } from "../lib/i18n";
import { chineseCityOf, loadAirports, type NamedAirport } from "../lib/names";
import { useCallback, useEffect, useState } from "react";
import { startCollector } from "../lib/collector";
import { airlineName, searchAirlines } from "../lib/airlines";
import { rankDestinations, watchFromResult, type RankedDestination } from "../lib/explore";
import { day, money, stopsLabel, tripDates } from "../lib/format";
import { must, supabase } from "../lib/supabase";
import type { BookingInfo, ExploreRequest, ExploreResult, Preferences, Region } from "../lib/types";
import { OriginChips, useDepartureAirports } from "./AirportPicker";
import { Icon } from "./icons";
import { PhotoFill, useCityPhoto } from "./Photo";
import { Sheet } from "./Sheet";
import { AirlineTile, Chip, Empty, ErrorBox, ButtonGroup, Field, Pill, Section, Segmented, Spinner } from "./ui";

const REGIONS: [Region, string][] = [
  ["anywhere", tk("Anywhere")],
  ["asia", tk("Asia")],
  ["oceania", tk("Oceania")],
  ["europe", tk("Europe")],
  ["north_america", tk("N. America")],
  ["south_america", tk("S. America")],
  ["africa", tk("Africa")],
];

const isoIn = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

function verifyUrl(r: ExploreResult): string {
  const q = `Flights to ${r.destination_airport} from ${r.origin} on ${r.depart_date}${r.return_date ? ` through ${r.return_date}` : " one way"}`;
  return `https://www.google.com/travel/flights?q=${encodeURIComponent(q)}&curr=MYR&hl=${htmlLang(getLang())}`;
}

export function Explore({ prefs, onWatched }: { prefs: Preferences | null; onWatched: (id: string) => void }) {
  const [requests, setRequests] = useState<ExploreRequest[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [results, setResults] = useState<ExploreResult[]>([]);
  const [booking, setBooking] = useState<Record<number, BookingInfo>>({});
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [picked, setPicked] = useState<RankedDestination | null>(null);

  const [budget, setBudget] = useState(prefs?.budget_myr ? String(prefs.budget_myr) : "");
  const [from, setFrom] = useState(isoIn(30));
  const [to, setTo] = useState(isoIn(60));
  const [oneWay, setOneWay] = useState(false);
  const [nmin, setNmin] = useState("");
  const [nmax, setNmax] = useState("");
  const [region, setRegion] = useState<Region>("anywhere");
  const [origins, setOrigins] = useState<string[]>([]);
  const departures = useDepartureAirports(prefs?.departure_countries);

  const load = useCallback(async () => {
    try {
      const reqs = must(
        await supabase().from("explore_requests").select("*").order("created_at", { ascending: false }).limit(20),
      ) as ExploreRequest[];
      setRequests(reqs);
      setOpenId((cur) => cur ?? reqs[0]?.id ?? null);
      if (!reqs.length) setShowForm(true);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const open = requests?.find((r) => r.id === openId) ?? null;
  const active = open && (open.status === "pending" || open.status === "running");

  useEffect(() => {
    if (!openId) return setResults([]);
    let stop = false;
    supabase()
      .from("explore_results")
      .select("*")
      .eq("request_id", openId)
      .order("price")
      .then(({ data, error }) => {
        if (stop) return;
        if (error) return setError(error.message);
        const rows = (data ?? []) as ExploreResult[];
        setResults(rows);
        if (getLang() !== "en")
          loadAirports(
            rows.map((r) => r.destination_airport),
            async (codes) => ((await supabase().from("airports").select("*").in("iata_code", codes)).data ?? []) as NamedAirport[],
          ).then(() => !stop && setResults([...rows]));
        const ids = rows.map((r) => r.confirmed_observation_id).filter((x): x is number => x !== null);
        if (!ids.length) return;
        supabase()
          .from("flight_observations")
          .select("id,airline_names,booking_url,seller_name,seller_is_airline,seller_price,seller_url")
          .in("id", ids)
          .then(({ data: obs }) => {
            if (stop || !obs) return;
            setBooking(Object.fromEntries((obs as (BookingInfo & { id: number })[]).map((o) => [o.id, o])));
          });
      });
    return () => {
      stop = true;
    };
  }, [openId, open?.status, open?.destinations]);

  // While a new search runs, show what earlier searches already found for
  // these dates (same region, last 3 days), so there is something to look at.
  const [earlier, setEarlier] = useState<ExploreResult[]>([]);
  useEffect(() => {
    setEarlier([]);
    if (!open || !active || !requests) return;
    const since = Date.now() - 3 * 86400000;
    const ids = requests
      .filter((q) => q.id !== open.id && q.status === "done" && Date.parse(q.created_at) > since)
      .filter((q) => open.region === "anywhere" || q.region === open.region)
      .map((q) => q.id);
    if (!ids.length) return;
    let stop = false;
    supabase()
      .from("explore_results")
      .select("*")
      .in("request_id", ids)
      .gte("depart_date", open.depart_from)
      .lte("depart_date", open.depart_to)
      .gte("observed_at", new Date(since).toISOString())
      .then(({ data }) => {
        if (stop || !data) return;
        const rows = (data as ExploreResult[]).filter((x) => (open.one_way ? x.return_date === null : x.return_date !== null));
        setEarlier(rows);
      });
    return () => {
      stop = true;
    };
  }, [open?.id, active, requests?.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // While a search is waiting or running, check every 8 seconds.
  useEffect(() => {
    if (!active) return;
    const t = setInterval(load, 8000);
    return () => clearInterval(t);
  }, [active, load]);

  const submit = async () => {
    setError(null);
    setNote(null);
    if (!from || !to || to < from) return setError(t("Pick a leave-from date on or before the leave-by date."));
    const lo = nmin ? Number(nmin) : null;
    const hi = nmax ? Number(nmax) : null;
    if (!oneWay && ((lo !== null && (lo < 1 || lo > 23)) || (hi !== null && (hi < 1 || hi > 23))))
      return setError(t("Trip length must be between 1 and 23 nights."));
    if (!oneWay && lo !== null && hi !== null && lo > hi) return setError(t("Shortest trip is longer than the longest."));
    if (!origins.length && !prefs?.default_origins.length)
      return setError(t("Pick a departure airport here, or set defaults in Settings."));
    setBusy(true);
    try {
      const row = must(
        await supabase()
          .from("explore_requests")
          .insert({
            origins: origins.length ? origins : null,
            region,
            depart_from: from,
            depart_to: to,
            one_way: oneWay,
            nights_min: oneWay ? null : lo,
            nights_max: oneWay ? null : hi,
            budget_myr: budget ? Number(budget) : null,
          })
          .select("id")
          .single(),
      ) as { id: string };
      setOpenId(row.id);
      setShowForm(false);
      await load();
      setNote(await startCollector());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const watch = async (r: ExploreResult) => {
    setError(null);
    try {
      const created = must(await supabase().from("watches").insert(watchFromResult(r)).select("id").single()) as { id: string };
      onWatched(created.id);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const showingEarlier = !!active && !results.length && earlier.length > 0;
  const ranked = rankDestinations(showingEarlier ? earlier : results, open?.budget_myr ?? null);

  return (
    <div className="space-y-3">
      {showForm ? (
        <Section title={t("Where can my budget take me?")} note={t("Finds the cheapest destinations for your dates. Empty fields, and your airline choice, follow Settings.")}>
          <Field label={t("Budget for the whole group (RM)")}>
            <input
              className="input"
              inputMode="decimal"
              placeholder={t("flexible")}
              value={budget}
              onChange={(e) => setBudget(e.target.value.replace(/[^\d.]/g, ""))}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("Leave from")}>
              <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </Field>
            <Field label={t("Leave by")}>
              <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            </Field>
          </div>
          <Segmented
            value={oneWay ? "ow" : "rt"}
            onChange={(v) => setOneWay(v === "ow")}
            options={[
              { value: "rt", label: t("Return") },
              { value: "ow", label: t("One way") },
            ]}
          />
          {!oneWay && (
            <div className="grid grid-cols-2 gap-3">
              <Field label={t("Shortest trip (nights)")}>
                <input
                  className="input"
                  inputMode="numeric"
                  placeholder={prefs?.trip_nights_min ? String(prefs.trip_nights_min) : t("flexible")}
                  value={nmin}
                  onChange={(e) => setNmin(e.target.value.replace(/\D/g, ""))}
                />
              </Field>
              <Field label={t("Longest trip (nights)")}>
                <input
                  className="input"
                  inputMode="numeric"
                  placeholder={prefs?.trip_nights_max ? String(prefs.trip_nights_max) : t("flexible")}
                  value={nmax}
                  onChange={(e) => setNmax(e.target.value.replace(/\D/g, ""))}
                />
              </Field>
            </div>
          )}
          <ButtonGroup label={t("Region")}>
            <div className="flex flex-wrap gap-2">
              {REGIONS.map(([v, l]) => (
                <Chip key={v} on={region === v} onClick={() => setRegion(v)}>
                  {t(l)}
                </Chip>
              ))}
            </div>
          </ButtonGroup>
          <ButtonGroup
            label={t("From")}
            hint={
              origins.length
                ? t("Each selected airport is searched.")
                : t("None selected: uses your defaults ({codes}).", { codes: prefs?.default_origins.join(", ") || t("not set yet") })
            }
          >
            <OriginChips airports={departures} value={origins} onChange={setOrigins} />
          </ButtonGroup>
          <ErrorBox error={error} />
          <div className="grid grid-cols-2 gap-2">
            {requests?.length ? (
              <button className="btn-ghost" onClick={() => setShowForm(false)} disabled={busy}>
                {t("Cancel")}
              </button>
            ) : (
              <span />
            )}
            <button className="btn-primary" onClick={submit} disabled={busy}>
              {busy ? t("Starting…") : t("Find destinations")}
            </button>
          </div>
        </Section>
      ) : (
        open && (
          <button className="card flex w-full items-center gap-3 text-left active:opacity-90" onClick={() => setShowForm(true)}>
            <Icon name="search" className="h-5 w-5 text-brand-700 dark:text-brand-500" />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-bold">
                {open.budget_myr ? t("Within {price}", { price: money(open.budget_myr) }) : t("Any budget")} · {t(REGIONS.find(([v]) => v === open.region)?.[1] ?? "Anywhere")}
              </span>
              <span className="hint block truncate">{t("{from} to {to}", { from: day(open.depart_from, false), to: day(open.depart_to, false) })}</span>
            </span>
            <span className="link shrink-0 text-sm">{t("Change")}</span>
          </button>
        )
      )}

      {!showForm && <ErrorBox error={error} />}
      {note && <p className="rounded-xl bg-brand-50 px-3 py-2 text-sm text-brand-900 dark:bg-slate-900 dark:text-slate-200">{note}</p>}

      {requests === null ? (
        <Spinner />
      ) : (
        open && (
          <section className="space-y-3">
            {active && (
              <div className="card flex items-center gap-3 text-sm">
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-brand-600" />
                {open.status === "pending" ? t("Starting the search…") : t("Searching destinations…")} {t("Usually about a minute.")}
              </div>
            )}
            {showingEarlier && <p className="hint">{t("Meanwhile, prices your earlier searches found for these dates:")}</p>}
            {open.status === "failed" && <ErrorBox error={open.error ?? t("The search failed.")} />}
            {open.status === "done" && !ranked.within.length && (
              <Empty title={t("Nothing found within budget")}>
                {ranked.over
                  ? tn(ranked.over, "{n} destination costs more. Try a higher budget or wider dates.", "{n} destinations cost more. Try a higher budget or wider dates.")
                  : t("Try wider dates or another region.")}
              </Empty>
            )}
            <div className="grid grid-cols-2 gap-3">
              {ranked.within.map((d, i) => (
                <DestinationCard key={d.key} d={d} wide={i === 0} onOpen={() => setPicked(d)} />
              ))}
            </div>
            {!!ranked.within.length && !!ranked.over && <p className="hint text-center">{tn(ranked.over, "{n} more destination is over budget.", "{n} more destinations are over budget.")}</p>}
          </section>
        )
      )}

      {picked && (
        <DestinationSheet
          d={picked}
          booking={picked.confirmed && picked.best.confirmed_observation_id !== null ? booking[picked.best.confirmed_observation_id] : undefined}
          earlier={showingEarlier}
          onWatch={() => watch(picked.best)}
          onClose={() => setPicked(null)}
        />
      )}

      {requests && requests.length > 1 && !showForm && (
        <Section title={t("Earlier searches")}>
          <div className="-my-2 divide-y divide-slate-100 dark:divide-slate-800">
            {requests.map((r) => (
              <button
                key={r.id}
                className={`flex w-full items-center justify-between py-3 text-left text-sm ${r.id === openId ? "font-bold" : ""}`}
                onClick={() => setOpenId(r.id)}
              >
                <span>
                  {r.budget_myr ? money(r.budget_myr) : t("Any budget")} · {day(r.depart_from, false)}–{day(r.depart_to, false)}
                </span>
                <span className="hint">{r.status === "done" ? tn(r.destinations ?? 0, "{n} place", "{n} places") : t(r.status)}</span>
              </button>
            ))}
          </div>
        </Section>
      )}
    </div>
  );
}

/** The code of an airline known only by name; null (a plane icon) when unsure. */
function airlineCode(name: string | null | undefined): string | null {
  if (!name) return null;
  return searchAirlines(name, 12).find((c) => airlineName(c).toLowerCase() === name.toLowerCase()) ?? null;
}

const destinationName = (d: RankedDestination) => chineseCityOf(d.best.destination_airport) ?? d.best.destination_name;

/** Google's picture of the place when the search returned one, else ours. */
function useDestinationPhoto(d: RankedDestination) {
  const ours = useCityPhoto({ code: d.best.destination_airport, city: d.best.destination_name });
  return ours ?? (d.best.image_url ? { src: d.best.image_url } : null);
}

function DestinationCard({ d, wide, onOpen }: { d: RankedDestination; wide: boolean; onOpen: () => void }) {
  const photo = useDestinationPhoto(d);
  return (
    <button
      type="button"
      onClick={onOpen}
      className={`relative overflow-hidden rounded-3xl text-left text-white active:opacity-90 ${wide ? "col-span-2 h-52" : "h-48"}`}
    >
      <PhotoFill photo={photo} />
      <span className="photo-shade absolute inset-0" />
      {wide && <Pill className="absolute left-3 top-3 bg-mango-400 text-slate-950">{t("Cheapest")}</Pill>}
      <span className="absolute inset-x-3.5 bottom-3 block">
        <span className={`block truncate font-bold leading-tight ${wide ? "text-2xl" : "text-lg"}`}>{destinationName(d)}</span>
        <span className="block truncate text-[13px] text-white/90">{day(d.best.depart_date, false)}{d.best.return_date ? ` – ${day(d.best.return_date, false)}` : ""}</span>
        <span className={`mt-0.5 block font-bold tabular-nums ${wide ? "text-2xl" : "text-lg"}`}>{money(d.price, d.best.currency ?? "MYR")}</span>
      </span>
    </button>
  );
}

function DestinationSheet({
  d,
  booking: b,
  earlier,
  onWatch,
  onClose,
}: {
  d: RankedDestination;
  booking: BookingInfo | undefined;
  earlier: boolean;
  onWatch: () => void;
  onClose: () => void;
}) {
  const photo = useDestinationPhoto(d);
  const r = d.best;
  const currency = r.currency ?? "MYR";
  return (
    <Sheet onClose={onClose}>
      <div className="relative mb-4 h-44 overflow-hidden rounded-2xl">
        <PhotoFill photo={photo} />
        <div className="photo-shade absolute inset-0" />
        <div className="absolute inset-x-4 bottom-3 text-white">
          <h2 className="truncate text-2xl font-bold">{destinationName(d)}</h2>
          {r.country && <p className="text-sm text-white/90">{r.country}</p>}
        </div>
      </div>
      <div className="flex items-end justify-between gap-3">
        <div className="text-3xl font-bold tabular-nums">{money(d.price, currency)}</div>
        <span className="hint text-right">
          {d.confirmed ? t("Confirmed with a real flight search") : earlier ? t("Seen in an earlier search") : t("Google's quote, not confirmed yet")}
        </span>
      </div>
      <div className="mt-4 flex items-center gap-3">
        <AirlineTile code={airlineCode(b?.airline_names?.[0] ?? r.airline)} />
        <div className="min-w-0 text-sm">
          <div className="truncate font-semibold">
            {[b?.airline_names?.join(getLang() === "en" ? ", " : "、") || r.airline, r.stops !== null ? stopsLabel(r.stops) : null].filter(Boolean).join(" · ")}
          </div>
          <div className="hint truncate">
            {r.origin} → {r.destination_airport ?? "?"} · {tripDates(r.depart_date, r.return_date)}
          </div>
        </div>
      </div>
      {b?.seller_name && (
        <p className="hint mt-3">
          {t("Cheapest at {seller}", { seller: b.seller_name })}
          {b.seller_is_airline ? ` ${t("(airline)")}` : ""}
          {b.seller_price ? ` · ${money(b.seller_price, currency)}` : ""}
        </p>
      )}
      {r.destination_airport && (
        <div className="mt-5 grid gap-2">
          <button className="btn-primary" onClick={onWatch}>
            {t("Watch this trip for me")}
          </button>
          {b?.seller_url && b.seller_name && (
            <a className="btn-ghost" href={b.seller_url} target="_blank" rel="noreferrer">
              {t("Book with {seller}", { seller: b.seller_name })}
            </a>
          )}
          <a className="btn-ghost" href={b?.booking_url ?? verifyUrl(r)} target="_blank" rel="noreferrer">
            {b?.booking_url ? t("Compare all sellers") : t("Check on Google Flights")}
          </a>
        </div>
      )}
    </Sheet>
  );
}
