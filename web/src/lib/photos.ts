/** Real photos of places.
 *
 * Common destinations come with the app (public/photos, listed with their
 * photographers in photos.json). Any other city, and the sights in a day plan,
 * use the lead photo of their Wikipedia article, looked up once and
 * remembered on the phone. No photo found means none is shown: the screens
 * fall back to a plain panel, never to a picture of somewhere else.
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

/** The English Wikipedia title in an article link, or null for other links. */
export function wikiTitle(url: string | null | undefined): string | null {
  const m = (url ?? "").match(/^https:\/\/en\.(?:m\.)?wikipedia\.org\/wiki\/([^#?]+)/);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]).replace(/_/g, " ");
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
  const p = fetcher(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, "_"))}`)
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

/** Photos for many articles, a few at a time. */
export async function articlePhotos(titles: string[], onEach: (title: string, p: Photo) => void, fetcher: typeof fetch = fetch): Promise<void> {
  const queue = [...new Set(titles)];
  const worker = async () => {
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
      const p = await articlePhoto(next, fetcher);
      if (p) onEach(next, p);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
}
