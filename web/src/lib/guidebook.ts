/** Must-see places and day trips from the city's Wikivoyage guide, and how
 * well known each place is from Wikipedia page views.
 *
 * Wikivoyage travellers list a city's sights under "See" and "Do", each with
 * its position, hours and price, including famous ones far out of town
 * (Sanxingdui is in Chengdu's "Greater Chengdu" list, 40 km away). "Go next"
 * lists places for a day or more away. All free, no account.
 */
import { distanceKm, kindFromDescription, type Place, type Point } from "./planner";

export interface Listing {
  name: string;
  alt: string | null;
  lat: number | null;
  lon: number | null;
  hours: string | null;
  price: string | null;
  wikipedia: string | null;
  content: string | null;
  section: string; // headings above it, e.g. "See > Greater Chengdu > Museums"
  type: string; // see, do
}

export interface GoNext {
  title: string; // the linked Wikivoyage article
  name: string; // what the line calls the place, e.g. Giant Buddha
  text: string;
  order: number;
}

/** Farthest a day trip goes, as the crow flies. */
export const DAY_TRIP_MAX_KM = 150;

/** Split a template's inside at top-level pipes. */
function splitParams(body: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (let i = 0; i < body.length; i++) {
    const two = body.slice(i, i + 2);
    if (two === "{{" || two === "[[") {
      depth++;
      cur += two;
      i++;
      continue;
    }
    if ((two === "}}" || two === "]]") && depth > 0) {
      depth--;
      cur += two;
      i++;
      continue;
    }
    if (body[i] === "|" && depth === 0) {
      out.push(cur);
      cur = "";
      continue;
    }
    cur += body[i];
  }
  out.push(cur);
  return out;
}

/** Wiki markup to plain text: links to their words, templates and tags out. */
export function plainText(s: string): string {
  let t = s;
  for (let i = 0; i < 3; i++) t = t.replace(/\{\{[^{}]*\}\}/g, "");
  return t
    .replace(/\[\[(?:[^|\]]*\|)?([^\]]*)\]\]/g, "$1")
    .replace(/\[https?:\/\/\S+\s+([^\]]*)\]/g, "$1")
    .replace(/\[https?:\/\/\S+\]/g, "")
    .replace(/'{2,}/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** The first sentence or so, for a one-line note. */
export function firstSentence(s: string | null, max = 160): string | null {
  if (!s) return null;
  const t = plainText(s);
  const m = t.match(/^(.{20,}?[.!?])(\s|$)/);
  const one = m ? m[1] : t;
  return one.length > max ? `${one.slice(0, max - 1).trimEnd()}…` : one || null;
}

const LISTING_TYPES = /^(see|do|listing)$/i;

/** Every See and Do listing in a Wikivoyage page's markup. */
export function parseListings(wikitext: string): Listing[] {
  const out: Listing[] = [];
  const heads: string[] = [];
  let i = 0;
  const lines = wikitext.split("\n");
  // Section headings by position, so each listing knows where it sits.
  const marks: { at: number; level: number; title: string }[] = [];
  let pos = 0;
  for (const line of lines) {
    const m = line.match(/^(={2,5})\s*([^=]+?)\s*\1\s*$/);
    if (m) marks.push({ at: pos, level: m[1].length, title: m[2] });
    pos += line.length + 1;
  }
  let mark = 0;
  while ((i = wikitext.indexOf("{{", i)) >= 0) {
    while (mark < marks.length && marks[mark].at <= i) {
      const { level, title } = marks[mark];
      heads.length = Math.max(0, level - 2);
      heads[level - 2] = title;
      mark++;
    }
    // Find the matching close.
    let depth = 0;
    let j = i;
    for (; j < wikitext.length - 1; j++) {
      if (wikitext.startsWith("{{", j)) {
        depth++;
        j++;
      } else if (wikitext.startsWith("}}", j)) {
        depth--;
        j++;
        if (depth === 0) break;
      }
    }
    const body = wikitext.slice(i + 2, j - 1);
    i += 2;
    const parts = splitParams(body);
    const kind = parts[0].trim();
    if (!LISTING_TYPES.test(kind)) continue;
    const p: Record<string, string> = {};
    for (const part of parts.slice(1)) {
      const eq = part.indexOf("=");
      if (eq > 0) p[part.slice(0, eq).trim().toLowerCase()] = part.slice(eq + 1).trim();
    }
    const type = kind.toLowerCase() === "listing" ? (p.type ?? "").toLowerCase() : kind.toLowerCase();
    const top = (heads[0] ?? "").toLowerCase();
    if (type !== "see" && type !== "do") continue;
    if (top && top !== "see" && top !== "do") continue;
    const name = plainText(p.name ?? "");
    if (!name) continue;
    const num = (v?: string) => (v && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : null);
    out.push({
      name,
      alt: plainText(p.alt ?? "") || null,
      lat: num(p.lat),
      lon: num(p.long ?? p.lon),
      hours: plainText(p.hours ?? "") || null,
      price: plainText(p.price ?? "") || null,
      wikipedia: (p.wikipedia ?? "").trim() || null,
      content: (p.content ?? "").trim() || null,
      section: heads.filter(Boolean).join(" > "),
      type,
    });
    i = j;
  }
  return out;
}

/** Places the "Go next" section names: the linked article, and the bold name when the line has one. */
export function parseGoNext(wikitext: string): GoNext[] {
  const m = wikitext.match(/^==\s*Go next\s*==\s*$([\s\S]*?)(?=^==[^=]|$(?![\s\S]))/m);
  if (!m) return [];
  const out: GoNext[] = [];
  for (const line of m[1].split("\n")) {
    if (!line.startsWith("*")) continue;
    const link = line.match(/\[\[(?!File:|Image:|Category:)([^|\]#]+)(?:#[^|\]]*)?(?:\|[^\]]*)?\]\]/i);
    if (!link) continue;
    const bold = line.match(/'''(?:\[\[(?:[^|\]]*\|)?([^\]]*)\]\]|\[https?:\/\/\S+\s+([^\]]*)\]|([^'[]+))/);
    const boldName = bold ? plainText(bold[1] ?? bold[2] ?? bold[3] ?? "") : "";
    const title = link[1].trim();
    if (out.some((g) => g.title === title)) continue;
    out.push({ title, name: boldName || title, text: plainText(line.replace(/^\*+/, "")), order: out.length });
  }
  return out;
}

/** District pages a big city splits its sights into ("Beijing/Dongcheng"). */
export function districtTitles(wikitext: string, city: string): string[] {
  const re = new RegExp(String.raw`\[\[(${city.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/[^|\]#]+)`, "g");
  return [...new Set([...wikitext.matchAll(re)].map((m) => m[1].trim()))];
}

/** What a listing is, from the heading it sits under and what it says. */
export function listingKind(l: Listing): string {
  const head = l.section.toLowerCase();
  if (/museum|galler|arts?\b/.test(head)) return "museums";
  if (/religio|temple|church|monaster|mosque|shrine/.test(head)) return "temples";
  if (/park|nature|garden|outdoor|mountain|beach/.test(head)) return "nature";
  if (/market|shopping/.test(head)) return "markets";
  if (/zoo|theme|amusement|family|kids|children/.test(head)) return "family";
  const fromText = kindFromDescription(`${l.name}. ${firstSentence(l.content) ?? ""}`.replace(/ (in|of|at|on|near) /gi, " "));
  if (fromText) return fromText;
  return "sights";
}

const ua = { headers: { "Api-User-Agent": "TripButler/1.0 (personal trip planner)" } };

async function getJson(url: string, fetcher: typeof fetch): Promise<unknown> {
  const r = await fetcher(url, ua);
  if (!r.ok) throw new Error(`${url.split("/")[2]} answered ${r.status}`);
  return r.json();
}

const WV = "https://en.wikivoyage.org/w/api.php";

/** The English Wikivoyage title for a city typed in Chinese, through the Chinese page's link. */
async function englishTitle(city: string, fetcher: typeof fetch): Promise<string | null> {
  const q = new URLSearchParams({ action: "query", format: "json", formatversion: "2", origin: "*", prop: "langlinks", lllang: "en", redirects: "1", titles: city });
  const j = (await getJson(`https://zh.wikivoyage.org/w/api.php?${q}`, fetcher)) as { query?: { pages?: { langlinks?: { title?: string }[] }[] } };
  return j.query?.pages?.[0]?.langlinks?.[0]?.title ?? null;
}

/** The markup of several Wikivoyage pages at once. */
async function pagesText(titles: string[], fetcher: typeof fetch): Promise<{ title: string; text: string }[]> {
  if (!titles.length) return [];
  const q = new URLSearchParams({
    action: "query",
    format: "json",
    formatversion: "2",
    origin: "*",
    prop: "revisions",
    rvprop: "content",
    rvslots: "main",
    redirects: "1",
    titles: titles.slice(0, 50).join("|"),
  });
  const j = (await getJson(`${WV}?${q}`, fetcher)) as {
    query?: { pages?: { title: string; missing?: boolean; revisions?: { slots?: { main?: { content?: string } } }[] }[] };
  };
  return (j.query?.pages ?? [])
    .filter((p) => !p.missing && p.revisions?.[0]?.slots?.main?.content)
    .map((p) => ({ title: p.title, text: p.revisions![0].slots!.main!.content! }));
}

/** Positions of Wikivoyage (or Wikipedia) articles, by title. */
async function articlePoints(host: string, titles: string[], fetcher: typeof fetch): Promise<Map<string, Point & { zh?: string }>> {
  const out = new Map<string, Point & { zh?: string }>();
  if (!titles.length) return out;
  const q = new URLSearchParams({ action: "query", format: "json", formatversion: "2", origin: "*", prop: "coordinates|langlinks", lllang: "zh", redirects: "1", titles: titles.slice(0, 50).join("|") });
  const j = (await getJson(`https://${host}/w/api.php?${q}`, fetcher)) as {
    query?: { redirects?: { from: string; to: string }[]; normalized?: { from: string; to: string }[]; pages?: { title: string; coordinates?: { lat: number; lon: number }[]; langlinks?: { title?: string }[] }[] };
  };
  const back = new Map<string, string>();
  for (const r of [...(j.query?.normalized ?? []), ...(j.query?.redirects ?? [])]) back.set(r.to, back.get(r.from) ?? r.from);
  for (const p of j.query?.pages ?? []) {
    const c = p.coordinates?.[0];
    if (!c) continue;
    const pt = { lat: c.lat, lon: c.lon, zh: p.langlinks?.[0]?.title?.replace(/\s*[（(][^）)]*[）)]$/, "") };
    out.set(p.title, pt);
    if (back.has(p.title)) out.set(back.get(p.title)!, pt);
  }
  return out;
}

export interface GuidePlaces {
  places: Place[];
  title: string | null;
}

/** Listings and day trips from the city's Wikivoyage guide, as places. */
export async function guidePlaces(city: string, base: Point, kinds: string[], fetcher: typeof fetch = fetch): Promise<GuidePlaces> {
  let title = city.trim();
  if (/[\u3400-\u9fff]/.test(title)) title = (await englishTitle(title, fetcher).catch(() => null)) ?? title;
  const [main] = await pagesText([title], fetcher);
  if (!main) return { places: [], title: null };
  let listings = parseListings(main.text);
  // Big cities keep their sights on district pages.
  if (listings.filter((l) => l.type === "see").length < 5) {
    const districts = districtTitles(main.text, main.title).slice(0, 20);
    for (const d of await pagesText(districts, fetcher).catch(() => [])) listings = listings.concat(parseListings(d.text));
  }
  const goNext = parseGoNext(main.text);

  // Listings without a position get the one from their Wikipedia article.
  const needPoint = listings.filter((l) => (l.lat === null || l.lon === null) && l.wikipedia).map((l) => l.wikipedia!);
  const [wpPoints, gnPoints] = await Promise.all([
    articlePoints("en.wikipedia.org", needPoint, fetcher).catch(() => new Map<string, Point & { zh?: string }>()),
    articlePoints("en.wikivoyage.org", goNext.map((g) => g.title), fetcher).catch(() => new Map<string, Point & { zh?: string }>()),
  ]);

  const out: Place[] = [];
  listings.forEach((l, n) => {
    const pt = l.lat !== null && l.lon !== null ? { lat: l.lat, lon: l.lon } : l.wikipedia ? wpPoints.get(l.wikipedia) : undefined;
    if (!pt) return;
    // A "Do" listing is kept only when it is well known (has a Wikipedia article): the rest are classes, shops and tours.
    if (l.type === "do" && !l.wikipedia) return;
    const kind = listingKind(l);
    if (!kinds.includes(kind) && !(kind === "nature" && kinds.includes("parks"))) return;
    const dist = distanceKm(base, pt);
    if (dist > DAY_TRIP_MAX_KM) return;
    out.push({
      id: `wv/${main.title}/${n}`,
      name: l.name,
      local_name: l.alt && /[\u3400-\u9fff]/.test(l.alt) ? null : l.alt,
      name_zh: l.alt && /[\u3400-\u9fff]/.test(l.alt) ? l.alt.split(/[;,(（]/)[0].trim() : null,
      kind,
      lat: pt.lat,
      lon: pt.lon,
      dist_km: Math.round(dist * 10) / 10,
      wiki: l.wikipedia ? `https://en.wikipedia.org/wiki/${encodeURIComponent(l.wikipedia.replace(/ /g, "_"))}` : null,
      hours: l.hours,
      price: l.price,
      blurb: firstSentence(l.content),
      must: true,
      score: 9 - dist * 0.05,
    });
  });
  for (const g of goNext) {
    const pt = gnPoints.get(g.title);
    if (!pt) continue;
    const dist = distanceKm(base, pt);
    if (dist < 15 || dist > DAY_TRIP_MAX_KM) continue;
    const kind = /mountain|national park|gorge|waterfall|lake|valley|glacier|beach|island|forest|nature|hik/i.test(g.text) ? "nature" : "sights";
    out.push({
      id: `wvgo/${g.title}`,
      name: g.name === g.title ? g.title : `${g.name} (${g.title})`,
      name_zh: g.text.match(/[\u3400-\u9fff]+/)?.[0] ?? pt.zh ?? null,
      kind,
      lat: pt.lat,
      lon: pt.lon,
      dist_km: Math.round(dist * 10) / 10,
      wiki: `https://en.wikivoyage.org/wiki/${encodeURIComponent(g.title.replace(/ /g, "_"))}`,
      blurb: firstSentence(g.text),
      must: true,
      // The guide lists the most popular first.
      score: 8 - g.order * 0.4,
      trip: "day",
    });
  }
  return { places: out, title: main.title };
}

/** Wikipedia page title from a place's link, when it is English Wikipedia. */
export function enWikiTitle(url: string | null | undefined): string | null {
  const m = (url ?? "").match(/^https:\/\/en\.wikipedia\.org\/wiki\/(.+)$/);
  return m ? decodeURIComponent(m[1]).replace(/_/g, " ") : null;
}

/** Views of each English Wikipedia article over the last 30 days, 50 titles a call. */
export async function pageViews(titles: string[], fetcher: typeof fetch = fetch): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const uniq = [...new Set(titles)].slice(0, 200);
  for (let i = 0; i < uniq.length; i += 50) {
    const batch = uniq.slice(i, i + 50);
    const q = new URLSearchParams({ action: "query", format: "json", formatversion: "2", origin: "*", prop: "pageviews", pvipdays: "30", redirects: "1", titles: batch.join("|") });
    const j = (await getJson(`https://en.wikipedia.org/w/api.php?${q}`, fetcher).catch(() => null)) as {
      query?: { redirects?: { from: string; to: string }[]; normalized?: { from: string; to: string }[]; pages?: { title: string; pageviews?: Record<string, number | null> }[] };
    } | null;
    if (!j) continue;
    const back = new Map<string, string[]>();
    for (const r of [...(j.query?.normalized ?? []), ...(j.query?.redirects ?? [])]) back.set(r.to, [...(back.get(r.to) ?? []), r.from, ...(back.get(r.from) ?? [])]);
    for (const p of j.query?.pages ?? []) {
      if (!p.pageviews) continue;
      const n = Object.values(p.pageviews).reduce<number>((a, b) => a + (b ?? 0), 0);
      out.set(p.title, n);
      for (const f of back.get(p.title) ?? []) out.set(f, n);
    }
  }
  return out;
}

/** Add how well known each place is (monthly Wikipedia views) and rank by it. */
export async function addPopularity(places: Place[], fetcher: typeof fetch = fetch): Promise<Place[]> {
  const titles = places.map((p) => enWikiTitle(p.wiki)).filter((x): x is string => !!x);
  const views = await pageViews(titles, fetcher).catch(() => new Map<string, number>());
  return places
    .map((p) => {
      const title = enWikiTitle(p.wiki);
      const v = title ? views.get(title) : undefined;
      if (v !== undefined) return { ...p, views: v, score: Math.round(rankScore(p, v) * 100) / 100 };
      // No English Wikipedia article: little known, unless the guide lists it.
      return p.must ? p : { ...p, score: Math.min(p.score, 5) };
    })
    .sort((a, b) => b.score - a.score || a.dist_km - b.dist_km);
}

/** Fame first (log of monthly views), a guidebook listing helps, distance a little. */
export function rankScore(p: Place, views: number): number {
  const fame = Math.log10(views + 1) * 2.2; // 100 views ≈ 4.4, 10,000 ≈ 8.8
  return fame + (p.must ? 2 : 0) - Math.min(p.dist_km, 15) * 0.1;
}
