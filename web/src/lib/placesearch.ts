/** Look up a place you want to go to that the plan doesn't list.
 *
 * OpenStreetMap (Nominatim) knows addresses, small sights, shops and
 * restaurants; Wikipedia's search also finds sights that only mention the
 * words you typed. Both look around the plan's base first. Nominatim allows
 * one request a second and no search-as-you-type, so this runs only when you
 * tap Search.
 */
import { boundingBox } from "./geo";
import { addPopularity } from "./guidebook";
import { getLang, t } from "./i18n";
import { bothScripts, HAS_CJK, loadConverters } from "./names";
import { distanceKm, findPlaces, kindFromDescription, kindOf, samePlace, STYLE_FETCH_KINDS, zhTag, type Place, type Point } from "./planner";

/** A search answer: a place, and the street, town or area it is in. */
export interface Found extends Place {
  area?: string | null;
}

export interface SearchResult {
  places: Found[];
  /** Nothing matched around the base; these are elsewhere. */
  far: boolean;
}

/** How far around the base a search looks first: the longest day trip. */
export const SEARCH_KM = 150;

/** A kind for map features that aren't sights (a restaurant, a town). Shown without a label. */
export const OTHER = "other";

const round1 = (n: number) => Math.round(n * 10) / 10;

interface NominatimRow {
  osm_type?: string;
  osm_id?: number;
  lat: string;
  lon: string;
  category?: string;
  type?: string;
  name?: string;
  display_name: string;
  importance?: number;
  namedetails?: Record<string, string> | null;
  extratags?: Record<string, string> | null;
}

const SIGHT_CATEGORIES = ["tourism", "historic", "leisure", "natural"];
const isSight = (category: string, type: string) =>
  (SIGHT_CATEGORIES.includes(category) && !/^(hotel|hostel|guest_house|motel|apartment|information|picnic_site)$/.test(type)) ||
  (category === "amenity" && (type === "marketplace" || type === "place_of_worship")) ||
  (category === "shop" && type === "mall");

/** 1 when a name carries what was typed, in either Chinese script. */
function nameHit(p: { name: string; local_name?: string | null; name_zh?: string | null }, q: string): number {
  const names = [p.name, p.local_name, p.name_zh].filter(Boolean).flatMap((n) => bothScripts(n!.toLowerCase()));
  return bothScripts(q.trim().toLowerCase()).some((x) => names.some((n) => n.includes(x))) ? 1 : 0;
}

export function parseNominatim(rows: NominatimRow[], base: Point | null, q: string): Found[] {
  const out: Found[] = [];
  for (const [i, r] of rows.entries()) {
    const lat = Number(r.lat);
    const lon = Number(r.lon);
    const names = r.namedetails ?? {};
    const local = names.name || r.name || r.display_name.split(",")[0].trim();
    const name = names["name:en"] || names.int_name || local;
    if (!name || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const category = r.category ?? "";
    const type = r.type ?? "";
    const x = r.extratags ?? {};
    const wp = (x.wikipedia ?? "").match(/^([a-z-]+):(.+)$/);
    const dist = base ? distanceKm(base, { lat, lon }) : 0;
    const p: Found = {
      id: r.osm_type && r.osm_id ? `${r.osm_type}/${r.osm_id}` : `at/${lat.toFixed(5)},${lon.toFixed(5)}`,
      name,
      local_name: local !== name ? local : null,
      name_zh: zhTag(names),
      kind: isSight(category, type) ? kindOf({ [category]: type }) : OTHER,
      lat,
      lon,
      dist_km: round1(dist),
      wiki: wp ? `https://${wp[1]}.wikipedia.org/wiki/${encodeURIComponent(wp[2].replace(/ /g, "_"))}` : null,
      website: x.website || x["contact:website"] || null,
      hours: x.opening_hours || null,
      score: 0,
      // "Museum, Xi'an Road, Guanghan, Deyang, Sichuan, China": the part that tells places of one name apart.
      area: r.display_name.split(",").map((s) => s.trim()).filter((s) => s && s !== local && s !== name).slice(0, 3).join(", ") || null,
    };
    // A bus stop or road named after a sight comes after the sight itself.
    const passing = /^(highway|railway|public_transport)$/.test(category) || /^(bus_station|parking)$/.test(type);
    p.score = nameHit(p, q) * 10 + (p.kind !== OTHER ? 3 : 0) + (r.importance ?? 0) * 5 - i * 0.2 - Math.min(dist, 200) * 0.01 - (passing ? 9 : 0);
    out.push(p);
  }
  return out;
}

/** What a Chinese Wikipedia article is about, from its title and short description. */
export function kindFromChinese(title: string, desc = ""): string | null {
  const name = title.replace(/\s*[（(][^）)]*[）)]$/, "");
  const s = `${name} ${desc}`;
  if (/(站|大[学學]|[学學]校|中[学學]|小[学學]|[医醫]院|公司|政府|[线線]|公路|[机機][场場])$/.test(name)) return null;
  if (/博物[馆館]|美[术術][馆館]|[纪紀]念[馆館]|展[览覽][馆館]/.test(s)) return "museums";
  if (/(寺|[庙廟]|[观觀]|宫|宮|祠|教堂|清真寺|神社|佛塔)$/.test(name)) return "temples";
  if (/[动動]物[园園]|水族[馆館]|[乐樂][园園]|熊[猫貓].*基地/.test(s)) return "family";
  if (/夜市|市[场場]$/.test(name)) return "markets";
  if (/(山|湖|[岛島]|瀑布|溪|峡|峽|[温溫]泉|海[滩灘]|沟|溝|洞)$/.test(name)) return "nature";
  if (/公[园園]|植物[园園]/.test(name)) return "parks";
  if (/([遗遺]址|古[镇鎮]|古城|故居|城[墙牆]|塔|老街|巷子|[广廣][场場]|景[区區]|名[胜勝]|陵|堰|[桥橋])$/.test(name) || /景[点點区區]|古[迹蹟]|文物|[遗遺][产產址]/.test(desc)) return "sights";
  return null;
}

interface WikiPage {
  pageid: number;
  title: string;
  index?: number;
  description?: string;
  coordinates?: { lat: number; lon: number }[];
  langlinks?: { title?: string }[];
}

export function parseWikiSearch(json: unknown, lang: "en" | "zh", base: Point, q: string): Found[] {
  const pages = (json as { query?: { pages?: WikiPage[] } })?.query?.pages ?? [];
  const out: Found[] = [];
  const bare = (s: string) => s.replace(/\s*[（(][^）)]*[）)]$/, "");
  for (const p of pages) {
    const c = p.coordinates?.[0];
    if (!c) continue;
    const other = p.langlinks?.[0]?.title;
    const own = bare(p.title);
    const names = lang === "zh" ? { name: other ? bare(other) : own, name_zh: own } : { name: own, name_zh: other ? bare(other) : null };
    const kind = lang === "zh" ? kindFromChinese(p.title, p.description) : kindFromDescription(p.description);
    const hit = nameHit(names, q);
    // An article that only mentions the words counts when it is a place to visit.
    if (!kind && !hit) continue;
    const dist = distanceKm(base, c);
    out.push({
      id: lang === "zh" ? `zhwiki/${p.pageid}` : `wiki/${p.pageid}`,
      ...names,
      kind: kind ?? OTHER,
      lat: c.lat,
      lon: c.lon,
      dist_km: round1(dist),
      wiki: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(p.title.replace(/ /g, "_"))}`,
      score: hit * 10 + (kind ? 4 : 0) - (/(站|station)$/i.test(own) ? 9 : 0) - (p.index ?? 10) * 0.2 - dist * 0.01,
      area: p.description ?? null,
    });
  }
  return out;
}

async function nominatim(q: string, box: Point | null, limit: number, fetcher: typeof fetch): Promise<NominatimRow[]> {
  const lang = getLang() === "en" ? "en" : getLang() === "zh-Hant" ? "zh-TW,zh,en" : "zh-CN,zh,en";
  const p = new URLSearchParams({ format: "jsonv2", limit: String(limit), namedetails: "1", extratags: "1", "accept-language": lang, q });
  if (box) {
    const b = boundingBox(box.lat, box.lon, SEARCH_KM);
    p.set("viewbox", [b.minLon, b.maxLat, b.maxLon, b.minLat].map((n) => n.toFixed(4)).join(","));
    p.set("bounded", "1");
  }
  const r = await fetcher(`https://nominatim.openstreetmap.org/search?${p}`, { headers: { Accept: "application/json" } });
  if (!r.ok) throw new Error(t("Map search answered {status}", { status: r.status }));
  return (await r.json()) as NominatimRow[];
}

async function wikiSearch(q: string, base: Point, fetcher: typeof fetch): Promise<Found[]> {
  const lang = HAS_CJK.test(q) ? "zh" : "en";
  const words = q.replace(/["\\:~*?!()[\]{}|]/g, " ").replace(/\s+/g, " ").trim();
  if (!words) return [];
  // Chinese is matched as a phrase, or every article sharing single characters would come up.
  const p = new URLSearchParams({
    action: "query",
    format: "json",
    formatversion: "2",
    origin: "*",
    generator: "search",
    gsrsearch: `${lang === "zh" ? `"${words}"` : words} nearcoord:${SEARCH_KM}km,${base.lat.toFixed(5)},${base.lon.toFixed(5)}`,
    gsrlimit: "12",
    prop: "coordinates|description|langlinks",
    colimit: "max",
    lllang: lang === "zh" ? "en" : "zh",
    lllimit: "max",
  });
  const r = await fetcher(`https://${lang}.wikipedia.org/w/api.php?${p}`);
  if (!r.ok) throw new Error(t("Wikipedia answered {status}", { status: r.status }));
  return parseWikiSearch(await r.json(), lang, base, q);
}

/** One entry per place, best match first. The map's entry wins: it has hours and an exact position. */
export function joinFound(map: Found[], wiki: Found[]): Found[] {
  const out: Found[] = [];
  for (const p of [...map, ...wiki]) {
    const i = out.findIndex((x) => samePlace(x, p));
    if (i < 0) {
      out.push(p);
      continue;
    }
    const a = out[i];
    out[i] = {
      ...a,
      name: HAS_CJK.test(a.name) && !HAS_CJK.test(p.name) ? p.name : a.name,
      local_name: a.local_name ?? (HAS_CJK.test(a.name) && !HAS_CJK.test(p.name) ? a.name : null),
      name_zh: a.name_zh ?? p.name_zh,
      kind: a.kind === OTHER ? p.kind : a.kind,
      wiki: a.wiki ?? p.wiki,
      hours: a.hours ?? p.hours,
      website: a.website ?? p.website,
      score: Math.max(a.score, p.score),
    };
  }
  return out.sort((a, b) => b.score - a.score || a.dist_km - b.dist_km);
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Places matching what you typed, around the base; elsewhere only when nothing there matches. */
export async function searchPlaces(q: string, city: string, base: Point | null, fetcher: typeof fetch = fetch, wait = 1100): Promise<SearchResult> {
  const text = q.trim();
  if (!text) return { places: [], far: false };
  if (HAS_CJK.test(text)) await loadConverters();
  if (!base) return { places: joinFound(parseNominatim(await nominatim(`${text}, ${city}`, null, 12, fetcher), null, text), []).slice(0, 12), far: false };
  // Maps in Taiwan and Hong Kong carry Traditional names, so try the other script too.
  const onMap = async () => {
    const forms = bothScripts(text).slice(0, 3);
    for (const [i, form] of forms.entries()) {
      if (i) await pause(wait);
      const rows = await nominatim(form, base, 12, fetcher);
      if (rows.length) return parseNominatim(rows, base, text);
    }
    return [];
  };
  const [map, wiki] = await Promise.allSettled([onMap(), wikiSearch(text, base, fetcher)]);
  const near = joinFound(map.status === "fulfilled" ? map.value : [], wiki.status === "fulfilled" ? wiki.value : []);
  if (near.length) return { places: near.slice(0, 15), far: false };
  if (map.status === "rejected") throw new Error(t("Couldn't search ({error}). Try again in a minute.", { error: (map.reason as Error).message }));
  await pause(wait);
  const far = parseNominatim(await nominatim(text, null, 5, fetcher), base, text);
  return { places: joinFound(far, []), far: far.length > 0 };
}

/** How far around a found place "What's near here" looks. */
export const NEAR_KM = 5;

/** Sights around a place, best known first, with distances from the plan's base. */
export async function placesAround(at: Place, base: Point | null, fetcher: typeof fetch = fetch): Promise<Found[]> {
  const got = await addPopularity(await findPlaces(at, NEAR_KM, STYLE_FETCH_KINDS, fetcher), fetcher);
  return got
    .filter((p) => !samePlace(p, at))
    .slice(0, 20)
    .map((p) => ({ ...p, dist_km: base ? round1(distanceKm(base, p)) : p.dist_km }));
}
