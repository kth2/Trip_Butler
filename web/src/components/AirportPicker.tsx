import { useEffect, useState } from "react";
import { must, supabase } from "../lib/supabase";
import { boundingBox, nearest } from "../lib/geo";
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

type Nearby = Airport & { km: number };

function locate(): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (!("geolocation" in navigator)) return reject(new Error("This browser can't share your location."));
    navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: false, timeout: 15000, maximumAge: 600000 });
  });
}

async function airportsNear(lat: number, lon: number): Promise<Nearby[]> {
  const km = 250;
  const b = boundingBox(lat, lon, km);
  const res = await supabase()
    .from("airports")
    .select("iata_code,name,municipality,country_code,latitude,longitude,airport_type")
    .eq("scheduled_service", true)
    .gte("latitude", b.minLat)
    .lte("latitude", b.maxLat)
    .gte("longitude", b.minLon)
    .lte("longitude", b.maxLon)
    .limit(200);
  if (res.error) throw new Error(res.error.message);
  return nearest((res.data as Airport[]) ?? [], lat, lon, km, 5) as Nearby[];
}

function locationError(e: unknown): string {
  const code = (e as GeolocationPositionError)?.code;
  if (code === 1) return "Location is blocked for this app. Allow it in your browser's site settings, or type the airport below.";
  if (code === 2 || code === 3) return "Couldn't get your location just now. Try again, or type the airport below.";
  return (e as Error)?.message || "Couldn't find your location.";
}

/**
 * Pick departure airports: quick chips for your departure countries, the
 * airports nearest your phone, or any airport you type (for trips that start
 * somewhere you aren't yet).
 */
export function OriginChips({
  airports,
  value,
  onChange,
}: {
  airports: Airport[];
  value: string[];
  onChange: (codes: string[]) => void;
}) {
  const [nearby, setNearby] = useState<Nearby[]>([]);
  const [locating, setLocating] = useState(false);
  const [geoMsg, setGeoMsg] = useState<string | null>(null);
  const [typing, setTyping] = useState(false);
  const toggle = (code: string) =>
    onChange(value.includes(code) ? value.filter((c) => c !== code) : [...value, code]);
  const add = (code: string) => code && !value.includes(code) && onChange([...value, code]);

  const near = async () => {
    setLocating(true);
    setGeoMsg(null);
    try {
      const pos = await locate();
      const list = await airportsNear(pos.coords.latitude, pos.coords.longitude);
      setNearby(list);
      if (list.length === 0) setGeoMsg("No airports with scheduled flights within 250 km. Type one below.");
      else if (value.length === 0) onChange([list[0].iata_code]);
    } catch (e) {
      setGeoMsg(locationError(e));
    } finally {
      setLocating(false);
    }
  };

  // Airports chosen by location or typing that aren't among the quick chips.
  const shown = new Set([...airports, ...nearby].map((a) => a.iata_code));
  const others = value.filter((c) => !shown.has(c));

  const chip = (code: string, sub: string | null | undefined, title?: string) => {
    const on = value.includes(code);
    return (
      <button
        key={code}
        type="button"
        onClick={() => toggle(code)}
        title={title}
        className={`chip ${
          on
            ? "bg-brand-700 text-white ring-brand-700"
            : "bg-white text-slate-700 ring-slate-300 dark:bg-slate-950 dark:text-slate-300 dark:ring-slate-700"
        }`}
      >
        {code}
        {sub && <span className={`ml-1 text-xs ${on ? "text-brand-100" : "text-slate-400"}`}>{sub}</span>}
        {on && !airports.some((a) => a.iata_code === code) && <span className="ml-1 text-xs">✕</span>}
      </button>
    );
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <button type="button" className="chip bg-white text-brand-700 ring-brand-700 dark:bg-slate-950 dark:text-brand-500" onClick={near} disabled={locating}>
          {locating ? "Finding you…" : "📍 Near me"}
        </button>
        <button
          type="button"
          className="chip bg-white text-brand-700 ring-brand-700 dark:bg-slate-950 dark:text-brand-500"
          onClick={() => setTyping(!typing)}
        >
          ⌨️ Type an airport
        </button>
      </div>
      {geoMsg && <p className="hint">{geoMsg}</p>}
      {typing && (
        <AirportSearch
          value=""
          onChange={(code) => {
            add(code);
            setTyping(false);
          }}
        />
      )}
      {nearby.length > 0 && (
        <div>
          <p className="hint mb-1">Nearest to you</p>
          <div className="flex flex-wrap gap-2">
            {nearby.map((a) => chip(a.iata_code, `${a.municipality || a.name} · ${Math.round(a.km)} km`, a.name))}
          </div>
        </div>
      )}
      {others.length > 0 && <div className="flex flex-wrap gap-2">{others.map((c) => chip(c, null, "Tap to remove"))}</div>}
      {airports.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {airports
            .filter((a) => !nearby.some((n) => n.iata_code === a.iata_code))
            .map((a) => chip(a.iata_code, a.municipality, a.name))}
        </div>
      ) : (
        <p className="hint">No quick picks loaded yet. Use Near me or type an airport.</p>
      )}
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
