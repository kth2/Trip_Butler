import { useEffect, useState } from "react";
import { must, supabase } from "../lib/supabase";
import type { Airport } from "../lib/types";

/** Search any airport by code, city or name. */
export function AirportSearch({ value, onChange }: { value: string; onChange: (code: string) => void }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Airport[]>([]);
  const [picked, setPicked] = useState<Airport | null>(null);

  useEffect(() => {
    if (!value) {
      setPicked(null);
      return;
    }
    supabase()
      .from("airports")
      .select("iata_code,name,municipality,country_code")
      .eq("iata_code", value)
      .maybeSingle()
      .then(({ data }) => setPicked((data as Airport) ?? { iata_code: value, name: value, municipality: null, country_code: "" }));
  }, [value]);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setResults([]);
      return;
    }
    const t = setTimeout(async () => {
      const safe = term.replace(/[,()*%]/g, " ");
      const res = await supabase()
        .from("airports")
        .select("iata_code,name,municipality,country_code")
        .or(`iata_code.ilike.${safe}%,municipality.ilike.%${safe}%,name.ilike.%${safe}%`)
        .eq("scheduled_service", true)
        .order("airport_type")
        .limit(12);
      if (!res.error) setResults((res.data as Airport[]) ?? []);
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  if (value && picked) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-300 px-3 py-2.5 dark:border-slate-700">
        <div className="min-w-0">
          <div className="font-semibold">{picked.iata_code}</div>
          <div className="hint truncate">
            {[picked.municipality, picked.country_code].filter(Boolean).join(", ") || picked.name}
          </div>
        </div>
        <button type="button" className="text-sm font-medium text-brand-700 dark:text-brand-500" onClick={() => onChange("")}>
          Change
        </button>
      </div>
    );
  }

  return (
    <div>
      <input
        className="input"
        placeholder="City, airport or code, e.g. Tokyo"
        value={q}
        autoComplete="off"
        onChange={(e) => setQ(e.target.value)}
      />
      {results.length > 0 && (
        <ul className="mt-1 max-h-64 overflow-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950">
          {results.map((a) => (
            <li key={a.iata_code}>
              <button
                type="button"
                className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-900"
                onClick={() => {
                  onChange(a.iata_code);
                  setQ("");
                  setResults([]);
                }}
              >
                <span className="w-10 font-mono font-semibold">{a.iata_code}</span>
                <span className="min-w-0">
                  <span className="block truncate text-sm">{a.municipality || a.name}</span>
                  <span className="hint block truncate">
                    {a.name} · {a.country_code}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {q.trim().length >= 2 && results.length === 0 && (
        <button type="button" className="hint mt-1 underline" onClick={() => /^[A-Za-z]{3}$/.test(q.trim()) && onChange(q.trim().toUpperCase())}>
          No match. {/^[A-Za-z]{3}$/.test(q.trim()) ? `Use code ${q.trim().toUpperCase()} anyway` : "Try a 3-letter code."}
        </button>
      )}
    </div>
  );
}

/** Pick departure airports from your departure countries. */
export function OriginChips({
  airports,
  value,
  onChange,
}: {
  airports: Airport[];
  value: string[];
  onChange: (codes: string[]) => void;
}) {
  const toggle = (code: string) =>
    onChange(value.includes(code) ? value.filter((c) => c !== code) : [...value, code]);
  if (airports.length === 0) {
    return <p className="hint">No airports loaded yet. Run "Set up or update" in GitHub Actions once.</p>;
  }
  return (
    <div className="flex flex-wrap gap-2">
      {airports.map((a) => {
        const on = value.includes(a.iata_code);
        return (
          <button
            key={a.iata_code}
            type="button"
            onClick={() => toggle(a.iata_code)}
            title={a.name}
            className={`chip ${
              on
                ? "bg-brand-700 text-white ring-brand-700"
                : "bg-white text-slate-700 ring-slate-300 dark:bg-slate-950 dark:text-slate-300 dark:ring-slate-700"
            }`}
          >
            {a.iata_code}
            <span className={`ml-1 text-xs ${on ? "text-brand-100" : "text-slate-400"}`}>{a.municipality}</span>
          </button>
        );
      })}
    </div>
  );
}

export function useDepartureAirports(countries: string[] | undefined): Airport[] {
  const [list, setList] = useState<Airport[]>([]);
  const key = (countries ?? []).join(",");
  useEffect(() => {
    if (!key) return;
    supabase()
      .from("airports")
      .select("iata_code,name,municipality,country_code")
      .in("country_code", key.split(","))
      .eq("scheduled_service", true)
      .order("country_code")
      .order("iata_code")
      .then(
        (res) => setList(res.error ? [] : (must(res) as Airport[])),
        () => setList([]),
      );
  }, [key]);
  return list;
}
