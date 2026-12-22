/** Real photos of places.
 *
 * Common destinations come with the app (public/photos, listed with their
 * photographers in photos.json). Any other city, and the sights in a day plan,
 * use the lead photo of their Wikipedia article, looked up once and
 * remembered on the phone. A sight without one gets a Wikimedia Commons photo
 * that carries its name and was taken next to it. No photo found means none is
 * shown: the screens fall back to a plain panel, never to a picture of
 * somewhere else.
 */
import list from "./photos.json";

export interface Photo {
  src: string;
  /** A lighter copy for thumbnails. */
  small?: string;
  /** What the picture shows, e.g. "Osaka Castle". */
  place: string;
  /** Page with the photographer and licence. */
  page: string | null;
  by?: string | null;
  licence?: string | null;
}

interface Bundled {
  id: string;
  codes: string[];
  cities: string[];
  place: string;
  page: string;
  by: string;
  licence: string;
}

export const BUNDLED = list as Bundled[];

const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\bcity\b/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

const base = () => import.meta.env.BASE_URL || "/";

function toPhoto(b: Bundled): Photo {
  return { src: `${base()}photos/${b.id}.webp`, place: b.place, page: b.page, by: b.by, licence: b.licence };
}

/** The photo that comes with the app for an airport or a city name, if any. */
export function bundledPhoto(q: { code?: string | null; city?: string | null }): Photo | null {
  const code = q.code?.toUpperCase();
  const byCode = code ? BUNDLED.find((b) => b.codes.includes(code)) : undefined;
  if (byCode) return toPhoto(byCode);
  const city = q.city ? fold(q.city) : "";
  const byCity = city ? BUNDLED.find((b) => b.cities.some((c) => fold(c) === city)) : undefined;
  return byCity ? toPhoto(byCity) : null;
}

/** Lead images that aren't a photo of the place: maps, flags, logos, collages. */
export function isRealPhoto(url: string): boolean {
  const file = decodeURIComponent(url.split("?")[0].split("/").pop() ?? "").toLowerCase();
  if (/\.(svg|gif|tiff?)(\.png)?$/.test(file)) return false;
  return !/montage|collage|locat(ion|or)|\bmap\b|_map[_.]|flag|logo|seal_|coat_of_arms|emblem|diagram|poster/.test(file);
}

interface Summary {
  title?: string;
  type?: string;
  thumbnail?: { source: string; width: number; height: number };
  originalimage?: { source: string; width: number; height: number };
  content_urls?: { mobile?: { page?: string } };
}

export function photoFromSummary(j: Summary): Photo | null {
  const small = j.thumbnail?.source;
  if (!small || j.type === "disambiguation" || !isRealPhoto(j.originalimage?.source ?? small)) return null;
  // Wikimedia serves fixed widths: 960 is sharp across a phone, when the original is that wide.
  const src = (j.originalimage?.width ?? 0) > 960 ? small.replace(/\/\d+px-/, "/960px-") : small;
  return { src, small, place: j.title ?? "", page: j.content_urls?.mobile?.page ?? null };
}

const KEY = "trip-butler.photos";
const memory = new Map<string, Photo | null>();
const inFlight = new Map<string, Promise<Photo | null>>();
let loaded = false;

function remembered(): Map<string, Photo | null> {
  if (!loaded) {
    loaded = true;
    try {
      for (const [k, v] of Object.entries(JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, Photo | null>)) memory.set(k, v);
    } catch {
      /* nothing saved */
    }
  }
  return memory;
}

function remember(title: string, p: Photo | null): void {
  memory.set(title, p);
  try {
    // The newest 400 are plenty and keep the phone's storage small.
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries([...memory].slice(-400))));
  } catch {
    /* storage full or off: kept until the app closes */
  }
}

/** The article a Wikipedia link points to: its title, with the language in
 * front when it isn't English ("zh:武侯祠"). Null for other links. */
export function wikiTitle(url: string | null | undefined): string | null {
  const m = (url ?? "").match(/^https:\/\/([a-z-]+)\.(?:m\.)?wikipedia\.org\/wiki\/([^#?]+)/);
  if (!m) return null;
  try {
    const title = decodeURIComponent(m[2]).replace(/_/g, " ");
    return m[1] === "en" ? title : `${m[1]}:${title}`;
  } catch {
    return null;
  }
}

/** The lead photo of a Wikipedia article. A failed lookup is tried again next time. */
export function articlePhoto(title: string, fetcher: typeof fetch = fetch): Promise<Photo | null> {
  const known = remembered().get(title);
  if (known !== undefined) return Promise.resolve(known);
  const running = inFlight.get(title);
  if (running) return running;
  const other = title.match(/^([a-z]{2,3}(?:-[a-z]+)*):(\S.*)$/);
  const [lang, name] = other ? [other[1], other[2]] : ["en", title];
  const p = fetcher(`https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(name.replace(/ /g, "_"))}`)
    .then(async (r) => {
      if (r.status === 404) {
        remember(title, null);
        return null;
      }
      if (!r.ok) return null;
      const photo = photoFromSummary((await r.json()) as Summary);
      remember(title, photo);
      return photo;
    })
    .catch(() => null)
    .finally(() => inFlight.delete(title));
  inFlight.set(title, p);
  return p;
}

/** A sight in a day plan, as far as finding its photo goes. */
export interface Sight {
  id: string;
  name: string;
  name_zh?: string | null;
  local_name?: string | null;
  lat?: number | null;
  lon?: number | null;
  wiki?: string | null;
  trip?: "day" | null;
}

interface CommonsPage {
  index?: number;
  title: string;
  imageinfo?: {
    thumburl?: string;
    width?: number;
    descriptionurl?: string;
    extmetadata?: Record<string, { value?: string } | undefined>;
  }[];
}

/** The names a sight goes by, without "(Chengdu)" or search syntax. */
function sightNames(s: Sight): string[] {
  const clean = [s.name, s.name_zh, s.local_name].map((n) => (n ?? "").replace(/[(（][^)）]*[)）]/g, " ").replace(/["\\]/g, " ").replace(/\s+/g, " ").trim());
  return [...new Set(clean)].filter((n) => n.length > 1);
}

/** Search words for photos that carry a sight's name and were taken near it. */
export function commonsSearch(s: Sight): string | null {
  const names = sightNames(s);
  if (!names.length || s.lat == null || s.lon == null) return null;
  return `${names.map((n) => `"${n}"`).join(" OR ")} filetype:bitmap nearcoord:${s.trip === "day" ? 10 : 3}km,${s.lat},${s.lon}`;
}

const STATION = /\b(metro|subway|station|bus stop)\b|地铁|地鐵|車站|车站|站/i;

/** The best of the search results: named after the sight, and not its metro station. */
export function pickCommons(s: Sight, pages: CommonsPage[]): Photo | null {
  const names = sightNames(s).map(fold);
  const isStation = STATION.test(sightNames(s).join(" "));
  const fits = [...pages]
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .filter((p) => {
      const info = p.imageinfo?.[0];
      return !!info?.thumburl && (info.width ?? 0) >= 600 && isRealPhoto(p.title.replace(/ /g, "_")) && (isStation || !STATION.test(p.title));
    });
  const best = fits.find((p) => names.some((n) => fold(p.title).includes(n))) ?? fits[0];
  const info = best?.imageinfo?.[0];
  if (!info?.thumburl) return null;
  const plain = (k: string) =>
    (info.extmetadata?.[k]?.value ?? "")
      .replace(/<[^>]*>/g, "")
      .replace(/&amp;/g, "&")
      .replace(/\s+/g, " ")
      .trim() || null;
  const small = info.thumburl;
  const src = (info.width ?? 0) > 960 ? small.replace(/\/\d+px-/, "/960px-") : small;
  return { src, small, place: s.name, page: info.descriptionurl ?? null, by: plain("Artist")?.slice(0, 60) ?? "Wikimedia Commons", licence: plain("LicenseShortName") };
}

const commonsKey = (s: Sight) => `commons:${s.id}`;

/** undefined: the search was busy or offline, so nothing is known yet. */
async function commonsPhoto(s: Sight, fetcher: typeof fetch): Promise<Photo | null | undefined> {
  const known = remembered().get(commonsKey(s));
  if (known !== undefined) return known;
  const search = commonsSearch(s);
  if (!search) return null;
  const q = new URLSearchParams({
    action: "query",
    format: "json",
    formatversion: "2",
    origin: "*",
    generator: "search",
    gsrsearch: search,
    gsrnamespace: "6",
    gsrlimit: "10",
    prop: "imageinfo",
    iiprop: "url|size|extmetadata",
    iiextmetadatafilter: "Artist|LicenseShortName",
    iiurlwidth: "330",
  });
  try {
    const r = await fetcher(`https://commons.wikimedia.org/w/api.php?${q}`);
    if (!r.ok) return undefined;
    const j = (await r.json()) as { error?: unknown; query?: { pages?: CommonsPage[] } };
    // "Search is too busy" comes as a normal answer.
    if (j.error) return undefined;
    const photo = pickCommons(s, j.query?.pages ?? []);
    remember(commonsKey(s), photo);
    return photo;
  } catch {
    return undefined;
  }
}

/** Photos for the sights of a plan: Wikipedia's first, a few at a time, then
 * Wikimedia Commons one by one for those still without. Sights whose search
 * was busy get a second go at the end, then wait for the next visit. */
export async function sightPhotos(sights: Sight[], onEach: (id: string, p: Photo) => void, fetcher: typeof fetch = fetch, pauseMs = 3000): Promise<void> {
  const queue = [...new Map(sights.map((s) => [s.id, s])).values()];
  const without = new Set<Sight>();
  const order = [...queue];
  const worker = async () => {
    for (let s = queue.shift(); s; s = queue.shift()) {
      const title = wikiTitle(s.wiki);
      const p = title ? await articlePhoto(title, fetcher) : null;
      if (p) onEach(s.id, p);
      else without.add(s);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  let left = order.filter((s) => without.has(s));
  for (const pass of [1, 2]) {
    const busy: Sight[] = [];
    for (const s of left) {
      const p = await commonsPhoto(s, fetcher);
      if (p) onEach(s.id, p);
      else if (p === undefined) busy.push(s);
    }
    left = busy;
    if (!left.length) return;
    if (pass === 1) await new Promise((r) => setTimeout(r, pauseMs));
  }
}
