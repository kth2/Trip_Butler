import { t } from "../lib/i18n";
import { useEffect, useState } from "react";
import { CURRENCIES, cleanUrl, compareQuote, rateToMyr } from "../lib/booking";
import { day, money } from "../lib/format";
import { must, supabase } from "../lib/supabase";
import type { HotelQuote, HotelWatch } from "../lib/types";
import { ErrorBox, Field, Section } from "./ui";

async function storedRate(currency: string): Promise<number | null> {
  const since = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
  const { data } = await supabase()
    .from("fx_rates")
    .select("rate")
    .eq("base", currency)
    .eq("quote", "MYR")
    .gte("rate_date", since)
    .order("rate_date", { ascending: false })
    .limit(1);
  const row = (data as { rate: number }[] | null)?.[0];
  return row ? Number(row.rate) : null;
}

/** Prices you checked yourself (the hotel's own site, a site Google doesn't
 * show), compared in RM with the cheapest seller Google found. */
export function HotelQuotes({
  hotel,
  hotelNames,
  google,
}: {
  hotel: HotelWatch;
  /** Hotels to choose from: the one you follow, or the ones from the last check. */
  hotelNames: string[];
  /** Google's cheapest price in RM for each hotel name, with its seller. */
  google: (name: string) => { seller: string | null; total_myr: number | null } | null;
}) {
  const [quotes, setQuotes] = useState<HotelQuote[] | null>(null);
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ hotel_name: hotelNames[0] ?? "", seller: t("Official site"), price: "", currency: "MYR", url: "", note: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      setQuotes(
        must(
          await supabase().from("hotel_quotes").select("*").eq("hotel_watch_id", hotel.id).order("created_at", { ascending: false }),
        ) as HotelQuote[],
      );
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    load();
  }, [hotel.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!f.hotel_name && hotelNames[0]) setF((x) => ({ ...x, hotel_name: hotelNames[0] }));
  }, [hotelNames.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps

  const add = async () => {
    setError(null);
    const price = Number(f.price.replace(/[^\d.]/g, ""));
    if (!f.hotel_name.trim()) return setError(t("Which hotel is this price for?"));
    if (!(price > 0)) return setError(t("Type the total price for the whole stay."));
    const url = f.url.trim() ? cleanUrl(f.url) : null;
    if (f.url.trim() && !url) return setError(t("That link doesn't look like a web address."));
    setBusy(true);
    try {
      const rate = await rateToMyr(f.currency, () => storedRate(f.currency));
      must(
        await supabase().from("hotel_quotes").insert({
          hotel_watch_id: hotel.id,
          hotel_name: f.hotel_name.trim(),
          seller: f.seller.trim() || t("Official site"),
          price_total: price,
          currency: f.currency,
          total_myr: rate ? Math.round(price * rate * 100) / 100 : null,
          fx_rate: rate,
          url,
          note: f.note.trim() || null,
        }),
      );
      setF((x) => ({ ...x, price: "", url: "", note: "" }));
      setOpen(false);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: number) => {
    must(await supabase().from("hotel_quotes").delete().eq("id", id));
    await load();
  };

  return (
    <Section title={t("Prices you checked")} note={t("From the hotel's own website or any site Google doesn't show. Type the total for the whole stay.")}>
      {quotes && quotes.length > 0 && (
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
          {quotes.map((q) => {
            const g = google(q.hotel_name);
            const cmp = compareQuote(q, g);
            const cheaper = q.total_myr !== null && g?.total_myr != null && Math.round(g.total_myr - q.total_myr) >= 1;
            return (
              <li key={q.id} className="py-2 text-sm">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="truncate font-medium">{q.hotel_name}</div>
                    <div className="hint">
                      {q.seller} · {day(q.created_at.slice(0, 10))}
                      {q.note ? ` · ${q.note}` : ""}
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="font-semibold">{q.total_myr !== null ? money(q.total_myr) : money(q.price_total, q.currency)}</div>
                    {q.currency !== "MYR" && <div className="hint">{money(q.price_total, q.currency)}</div>}
                  </div>
                </div>
                {cmp && <p className={`mt-1 ${cheaper ? "font-medium text-brand-700 dark:text-brand-500" : "hint"}`}>{cmp}</p>}
                <div className="mt-1 flex gap-4">
                  {q.url && (
                    <a className="link py-1" href={q.url} target="_blank" rel="noreferrer">
                      {t("Open")}
                    </a>
                  )}
                  <button className="link py-1" onClick={() => remove(q.id)}>
                    {t("Remove")}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {open ? (
        <div className="space-y-3">
          <Field label={t("Hotel")}>
            <input className="input" list="quote-hotels" value={f.hotel_name} onChange={(e) => setF({ ...f, hotel_name: e.target.value })} />
            <datalist id="quote-hotels">
              {hotelNames.map((n) => (
                <option key={n} value={n} />
              ))}
            </datalist>
          </Field>
          <Field label={t("Where")}>
            <input className="input" placeholder={t("Official site")} value={f.seller} onChange={(e) => setF({ ...f, seller: e.target.value })} />
          </Field>
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <Field label={t("Total for the stay")}>
                <input className="input" inputMode="decimal" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} />
              </Field>
            </div>
            <Field label={t("Currency")}>
              <select className="input" value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}>
                {CURRENCIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </Field>
          </div>
          <Field label={t("Link (optional)")}>
            <input className="input" inputMode="url" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} />
          </Field>
          <Field label={t("Note (optional)")} hint={t("e.g. free cancellation, breakfast, dorm bed")}>
            <input className="input" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <button className="btn-ghost" onClick={() => setOpen(false)} disabled={busy}>
              {t("Cancel")}
            </button>
            <button className="btn-primary" onClick={add} disabled={busy}>
              {busy ? t("Saving…") : t("Add price")}
            </button>
          </div>
        </div>
      ) : (
        <button className="btn-ghost w-full" onClick={() => setOpen(true)}>
         {t("Add a price I found")}
        </button>
      )}
      <ErrorBox error={error} />
    </Section>
  );
}
