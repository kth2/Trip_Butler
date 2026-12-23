/** Place names in the chosen language.
 *
 * Chinese names come from Wikidata (airports and cities), OpenStreetMap's
 * name:zh tags and Chinese Wikipedia (attractions). Sources mix Simplified
 * and Traditional, so names are converted to the script you chose with
 * OpenCC (character tables only, about 60 KB, loaded the first time Chinese
 * is used). Until the tables arrive a name shows as the source wrote it.
 */
import { getLang, isChinese, type Lang } from "./i18n";

type Convert = (s: string) => string;
let toHans: Convert | null = null;
let toHant: Convert | null = null;
let loading: Promise<void> | null = null;
const ready = new Set<() => void>();

/** Load the Simplified <-> Traditional tables (once). */
export function loadConverters(): Promise<void> {
  loading ??= (async () => {
    const [{ ConverterFactory }, st, stv, ts] = await Promise.all([
      import("opencc-js/core"),
      import("opencc-js/dict/STCharacters"),
      import("opencc-js/dict/TWVariants"),
      import("opencc-js/dict/TSCharacters"),
    ]);
    toHant = ConverterFactory([st.default], [stv.default]);
    toHans = ConverterFactory([ts.default]);
    ready.forEach((f) => f());
  })().catch(() => {
    loading = null;
  });
  return loading;
}

/** Called once the tables are loaded, so names already on screen can redraw. */
export function onConvertersReady(f: () => void): () => void {
  ready.add(f);
  return () => ready.delete(f);
}

export const HAS_CJK = /[\u3400-\u9fff\uf900-\ufaff]/;

/** Text in the chosen Chinese script (unchanged in English or before the tables load). */
export function script(text: string, lang: Lang = getLang()): string {
  if (lang === "zh-Hans" && toHans) return toHans(text);
  if (lang === "zh-Hant" && toHant) return toHant(text);
  return text;
}

/** Both scripts of a search term, so 台北 finds 臺北 and 台北. */
export function bothScripts(text: string): string[] {
  const out = new Set([text]);
  if (toHans) out.add(toHans(text));
  if (toHant) out.add(toHant(text));
  return [...out];
}

/** The best Chinese name out of several, in the chosen script. */
export function chineseName(hans?: string | null, hant?: string | null, lang: Lang = getLang()): string | null {
  const raw = lang === "zh-Hant" ? hant || hans : hans || hant;
  return raw ? script(raw, lang) : null;
}

export interface NamedAirport {
  iata_code: string;
  name: string;
  municipality?: string | null;
  country_code?: string;
  name_zh_hans?: string | null;
  name_zh_hant?: string | null;
  city_zh_hans?: string | null;
  city_zh_hant?: string | null;
}

/** Airport name in the chosen language (English when no Chinese name is known). */
export function airportName(a: NamedAirport, lang: Lang = getLang()): string {
  return (isChinese(lang) && chineseName(a.name_zh_hans, a.name_zh_hant, lang)) || a.name;
}

/** City an airport serves, in the chosen language. */
export function airportCity(a: NamedAirport, lang: Lang = getLang()): string | null {
  return (isChinese(lang) && chineseName(a.city_zh_hans, a.city_zh_hant, lang)) || a.municipality || null;
}

// Airports seen by the app, so a route can show its city by code.
const known = new Map<string, NamedAirport>();

export function rememberAirports(list: NamedAirport[]): void {
  list.forEach((a) => known.set(a.iata_code, a));
}

/** "Taipei" / "台北" for a code, when the airport has been loaded. */
export function cityOf(code: string | null | undefined): string | null {
  const a = code ? known.get(code) : undefined;
  return a ? airportCity(a) : null;
}

/** The country code of an airport, when the airport has been loaded. */
export function countryOf(code: string | null | undefined): string | null {
  return (code && known.get(code)?.country_code) || null;
}

/** The English city name for an airport code, for looking things up in English sources. */
export function englishCityOf(code: string | null | undefined): string | null {
  return (code && known.get(code)?.municipality) || null;
}

export interface Named {
  name: string;
  local_name?: string | null;
  name_zh?: string | null;
}

/** A place, hotel or attraction by its Chinese name when known, else as saved.
 * A local name already in Chinese (places in China, Taiwan, Hong Kong) counts. */
export function placeName(p: Named, lang: Lang = getLang()): string {
  if (!isChinese(lang)) return p.name;
  const zh = p.name_zh || (p.local_name && HAS_CJK.test(p.local_name) ? p.local_name : null) || (HAS_CJK.test(p.name) ? p.name : null);
  return zh ? script(zh, lang) : p.name;
}

/** The other name to show under a place: English under Chinese, or the local name. */
export function placeSubName(p: Named, lang: Lang = getLang()): string | null {
  const main = placeName(p, lang);
  if (main !== p.name) return p.name;
  return p.local_name && p.local_name !== p.name ? p.local_name : null;
}

/** The Chinese city name for an airport code, or null (English mode, or none known). */
export function chineseCityOf(code: string | null | undefined, lang: Lang = getLang()): string | null {
  const a = code ? known.get(code) : undefined;
  return a && isChinese(lang) ? chineseName(a.city_zh_hans, a.city_zh_hant, lang) : null;
}

/** Fetch and remember airports by code (for names on screens that list many). */
export async function loadAirports(codes: (string | null | undefined)[], fetchRows: (codes: string[]) => Promise<NamedAirport[]>): Promise<void> {
  const want = [...new Set(codes.filter((c): c is string => !!c && !known.has(c)))];
  if (!want.length) return;
  rememberAirports(await fetchRows(want).catch(() => []));
}

// -- hotel names -------------------------------------------------------------

const HOTEL_KINDS = new Set(["hotel", "guest_house", "hostel", "apartment", "motel", "chalet"]);
const hotelCache = new Map<string, string | null>();
const CACHE_KEY = "trip-butler.hotel-zh";

function cacheGet(key: string): string | null | undefined {
  if (hotelCache.has(key)) return hotelCache.get(key);
  try {
    const all = JSON.parse(localStorage.getItem(CACHE_KEY) ?? "{}") as Record<string, string | null>;
    if (key in all) {
      hotelCache.set(key, all[key]);
      return all[key];
    }
  } catch {
    /* no cache */
  }
  return undefined;
}

function cacheSet(key: string, v: string | null): void {
  hotelCache.set(key, v);
  try {
    const all = JSON.parse(localStorage.getItem(CACHE_KEY) ?? "{}") as Record<string, string | null>;
    all[key] = v;
    localStorage.setItem(CACHE_KEY, JSON.stringify(all));
  } catch {
    /* no cache */
  }
}

/** The Chinese name OpenStreetMap has for a hotel, or null. Only an answer
 * that is a place to stay counts, so a shop or street of the same name is
 * never shown as the hotel. Answers are kept on the phone. */
export async function hotelChineseName(hotel: string, city: string, fetcher: typeof fetch = fetch): Promise<string | null> {
  const key = `${hotel}|${city}`.toLowerCase();
  const hit = cacheGet(key);
  if (hit !== undefined) return hit;
  const q = new URLSearchParams({ format: "jsonv2", limit: "3", namedetails: "1", q: `${hotel}, ${city}` });
  const r = await fetcher(`https://nominatim.openstreetmap.org/search?${q.toString()}`, { headers: { Accept: "application/json" } });
  if (!r.ok) return null;
  const rows = (await r.json()) as { category?: string; type?: string; namedetails?: Record<string, string> }[];
  const stay = rows.find((x) => x.category === "tourism" && HOTEL_KINDS.has(x.type ?? ""));
  const n = stay?.namedetails ?? {};
  const zh =
    n["name:zh-Hans"] || n["name:zh-Hant"] || n["name:zh"] || n["name:zh-CN"] || n["name:zh-TW"] || (n.name && HAS_CJK.test(n.name) ? n.name : null) || null;
  cacheSet(key, zh);
  return zh;
}
