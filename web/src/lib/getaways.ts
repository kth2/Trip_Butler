/** Trips out of town by high-speed train and other public transport.
 *
 * Two sources:
 * - GETAWAYS below: checked by hand for a few cities, with stations, times,
 *   fares, how many days to give it, and what to watch out for.
 * - Everywhere else, what the destination's Wikivoyage page says under
 *   "Get in" (transitFromGuide), kept on the place as `by`.
 *
 * One-day trips are arranged into the days like any other day trip. Trips
 * that need a night away are only offered: you pick the days, because the
 * hotel in the city is affected.
 */
import { distanceKm } from "./geo";
import { getLang, isChinese, t, tk, tn } from "./i18n";
import { script } from "./names";
import type { Place, PlanDay, PlanItem, Point } from "./planner";

/** When the times, fares and rules in GETAWAYS were last looked up. */
export const CHECKED = "2026-12-30";

export type Mode = "hsr" | "train" | "bus" | "ferry";

interface Name {
  en: string;
  zh: string;
}

export interface Leg {
  mode: Mode;
  from: Name;
  to: Name;
  /** Minutes on board, fastest and slowest of the usual services. */
  min: [number, number];
  /** Second class or bus fare in CNY; left out when it couldn't be checked. */
  cny?: [number, number];
}

interface Tip {
  text: string;
  /** Only for trips in these months (1 = January). */
  months?: number[];
}

export interface Getaway {
  id: string;
  name: string;
  name_zh: string;
  kind: string;
  lat: number;
  lon: number;
  wiki: string;
  /** Days to give it, the travel there and back included. */
  days: number;
  /** Places this close to it are reached the same way. */
  near: number;
  leg: Leg;
  /** From the station to the sight. */
  last: string;
  /** What each day holds, for trips of more than one day. */
  plan?: string[];
  tips: Tip[];
}

interface Hub extends Point {
  id: string;
  trips: Getaway[];
}

const CDE: Name = { en: "Chengdu East", zh: "成都东站" };
const XIPU: Name = { en: "Xipu", zh: "犀浦站" };
const CQN: Name = { en: "Chongqing North", zh: "重庆北站" };
const CQE: Name = { en: "Chongqing East", zh: "重庆东站" };

const DAZU = {
  id: "dazu",
  name: "Dazu Rock Carvings",
  name_zh: "大足石刻",
  kind: "sights",
  lat: 29.7497,
  lon: 105.7953,
  wiki: "https://en.wikipedia.org/wiki/Dazu_Rock_Carvings",
  days: 1,
  near: 8,
  last: tk("Taxi to Baodingshan about 50–60 min (¥80–100), or bus 204 then bus 205, about 2 hours (¥9)."),
  tips: [
    { text: tk("Only about eight trains a day stop at Dazu South. Buy the train back at the same time.") },
    { text: tk("Tickets are checked until about 16:10–16:30, so take a morning train.") },
  ],
};

const HUBS: Hub[] = [
  {
    id: "chengdu",
    lat: 30.6586,
    lon: 104.0647,
    trips: [
      {
        id: "sanxingdui",
        name: "Sanxingdui Museum",
        name_zh: "三星堆博物馆",
        kind: "museums",
        lat: 30.9931,
        lon: 104.2003,
        wiki: "https://en.wikipedia.org/wiki/Sanxingdui",
        days: 1,
        near: 5,
        leg: { mode: "hsr", from: CDE, to: { en: "Guanghan North", zh: "广汉北站" }, min: [18, 48], cny: [18, 33] },
        last: tk("Taxi about 10–20 min (¥35–45), or city bus 13."),
        tips: [
          { text: tk("Book the museum first: tickets (¥72) open at 20:00 five days before and need your passport number.") },
          { text: tk("Open on Mondays. Last entry 17:00.") },
        ],
      },
      {
        id: "dujiangyan",
        name: "Dujiangyan Irrigation System",
        name_zh: "都江堰",
        kind: "sights",
        lat: 31.0019,
        lon: 103.6111,
        wiki: "https://en.wikipedia.org/wiki/Dujiangyan",
        days: 1,
        near: 5,
        leg: { mode: "train", from: XIPU, to: { en: "Lidui Park", zh: "离堆公园站" }, min: [25, 30], cny: [10, 10] },
        last: tk("About a 10-minute walk to the south gate."),
        tips: [
          { text: tk("Metro line 2 goes to Xipu; the train leaves from the same station.") },
          { text: tk("Mount Qingcheng is 17 km on. Both in one day is possible but rushed.") },
        ],
      },
      {
        id: "qingcheng",
        name: "Mount Qingcheng",
        name_zh: "青城山",
        kind: "nature",
        lat: 30.9058,
        lon: 103.5717,
        wiki: "https://en.wikipedia.org/wiki/Mount_Qingcheng",
        days: 1,
        near: 5,
        leg: { mode: "train", from: XIPU, to: { en: "Qingchengshan", zh: "青城山站" }, min: [23, 40], cny: [10, 10] },
        last: tk("Bus 101 from the station to the front mountain gate."),
        tips: [
          { text: tk("The front mountain (temples) and back mountain (walks) have separate tickets. One is enough for a day.") },
          { text: tk("Weekend trains sell out. Buy ahead.") },
        ],
      },
      {
        id: "leshan",
        name: "Leshan Giant Buddha",
        name_zh: "乐山大佛",
        kind: "sights",
        lat: 29.5447,
        lon: 103.7733,
        wiki: "https://en.wikipedia.org/wiki/Leshan_Giant_Buddha",
        days: 1,
        near: 6,
        leg: { mode: "hsr", from: CDE, to: { en: "Leshan", zh: "乐山站" }, min: [41, 80], cny: [43, 54] },
        last: tk("Tourist bus K1 about 40 min (¥2), or taxi 20–25 min (¥25–30)."),
        tips: [
          { text: tk("The stairs down to the feet queue up to an hour from 11:00 to 14:00. Go before 9:00 or after 16:00, or see it by boat (¥70).") },
          { text: tk("Closes at 17:30 from October 8 to March 31, last entry about 16:30."), months: [10, 11, 12, 1, 2, 3] },
        ],
      },
      { ...DAZU, leg: { mode: "hsr", from: CDE, to: { en: "Dazu South", zh: "大足南站" }, min: [54, 76] } },
      {
        id: "emei",
        name: "Mount Emei",
        name_zh: "峨眉山",
        kind: "nature",
        lat: 29.5197,
        lon: 103.3325,
        wiki: "https://en.wikipedia.org/wiki/Mount_Emei",
        days: 2,
        near: 15,
        leg: { mode: "hsr", from: CDE, to: { en: "Emeishan", zh: "峨眉山站" }, min: [60, 90] },
        last: tk("City bus or taxi to Baoguo Temple, then the park bus up the mountain (¥90 for the round trip)."),
        plan: [
          tk("Morning train to Emeishan, park bus up to Leidongping, sleep near the top."),
          tk("Sunrise at the Golden Summit, down by way of Wannian Temple or Qingyin Pavilion, evening train back."),
        ],
        tips: [
          { text: tk("Get off at Emeishan (峨眉山), not Emei (峨眉). They are two stations.") },
          { text: tk("The buses to the top need a timed booking with your passport, open 15 days ahead.") },
          { text: tk("The summit is about 3,000 m: 10°C or more colder than Chengdu, and it can be icy in winter and early spring.") },
          { text: tk("Leshan is on the same railway line. With a third day, see the Giant Buddha on the way.") },
        ],
      },
      {
        id: "jiuzhaigou",
        name: "Jiuzhaigou and Huanglong",
        name_zh: "九寨沟、黄龙",
        kind: "nature",
        lat: 33.2653,
        lon: 103.9186,
        wiki: "https://en.wikipedia.org/wiki/Jiuzhaigou",
        days: 3,
        near: 25,
        leg: { mode: "hsr", from: CDE, to: { en: "Huanglongjiuzhai", zh: "黄龙九寨站" }, min: [93, 148], cny: [128, 148] },
        last: tk("The station is about 90 km from Jiuzhaigou: shuttle bus about 2 hours (about ¥50)."),
        plan: [
          tk("Train and shuttle bus to Jiuzhaigou, rest and get used to the height, sleep near the park gate."),
          tk("A full day in the Jiuzhaigou valley, second night there."),
          tk("Huanglong on the way back to the station, evening train to Chengdu."),
        ],
        tips: [
          { text: tk("High up: the lakes are at 2,000–3,100 m and Huanglong is higher. Take the first day easy.") },
          { text: tk("Park tickets open about 14 days ahead, with your passport, and aren't sold at the gate.") },
          { text: tk("Shuttle buses thin out in the evening. Arrive by mid-afternoon and check the last one back before you buy the train.") },
          { text: tk("Low season until March 31: cheaper (about ¥160 with the bus instead of ¥280), but fewer leaves and some ice."), months: [11, 12, 1, 2, 3] },
          { text: tk("Huanglong's cable car is closed from mid-December to March."), months: [12, 1, 2, 3] },
        ],
      },
      {
        id: "chongqing",
        name: "Chongqing",
        name_zh: "重庆",
        kind: "sights",
        lat: 29.5587,
        lon: 106.5772,
        wiki: "https://en.wikipedia.org/wiki/Chongqing",
        days: 2,
        near: 25,
        leg: { mode: "hsr", from: CDE, to: { en: "Chongqing North or Shapingba", zh: "重庆北站或沙坪坝站" }, min: [62, 120], cny: [85, 158] },
        last: tk("Both stations are on the metro. Chongqing West is far from the sights."),
        plan: [
          tk("Morning train, old town and Liziba, Hongya Cave after dark, sleep near Jiefangbei."),
          tk("Ciqikou old town or the Yangtze cable car, evening train back."),
        ],
        tips: [{ text: tk("If you fly home from Chongqing instead, you save the train back.") }],
      },
      {
        id: "langzhong",
        name: "Langzhong Ancient City",
        name_zh: "阆中古城",
        kind: "sights",
        lat: 31.5797,
        lon: 105.9703,
        wiki: "https://en.wikipedia.org/wiki/Langzhong",
        days: 2,
        near: 12,
        leg: { mode: "hsr", from: CDE, to: { en: "Langzhong", zh: "阆中站" }, min: [139, 199], cny: [87, 96] },
        last: tk("Taxi or city bus from the station to the old town."),
        plan: [tk("Train to Langzhong, the old streets and Zhang Fei's temple, sleep inside the old town."), tk("The river and the city from the hill opposite, afternoon train back.")],
        tips: [{ text: tk("Only about five direct trains a day. Buy both ways together.") }],
      },
      {
        id: "siguniang",
        name: "Mount Siguniang",
        name_zh: "四姑娘山",
        kind: "nature",
        lat: 31.0,
        lon: 102.84,
        wiki: "https://en.wikipedia.org/wiki/Mount_Siguniang",
        days: 3,
        near: 20,
        leg: { mode: "bus", from: { en: "Chadianzi bus station", zh: "茶店子客运站" }, to: { en: "Siguniangshan Town", zh: "四姑娘山镇" }, min: [240, 300], cny: [90, 120] },
        last: tk("The bus stops in the town by the park entrance. Park buses run into the valleys."),
        plan: [
          tk("Morning bus over Balang Mountain, easy afternoon to get used to the height."),
          tk("A full day in Shuangqiao Valley by park bus."),
          tk("Short walk in Changping Valley, afternoon bus back."),
        ],
        tips: [
          { text: tk("No train goes there. Buy the bus back as soon as you arrive.") },
          { text: tk("The town is at 3,200 m and the valleys reach 3,800 m. Altitude sickness is common; ask a doctor first if you have heart or lung trouble.") },
          { text: tk("From November to April the road can ice over or close. Check the day before."), months: [11, 12, 1, 2, 3, 4] },
        ],
      },
      {
        id: "xian",
        name: "Xi'an",
        name_zh: "西安",
        kind: "sights",
        lat: 34.2611,
        lon: 108.9423,
        wiki: "https://en.wikipedia.org/wiki/Xi%27an",
        days: 3,
        near: 45,
        leg: { mode: "hsr", from: CDE, to: { en: "Xi'an North", zh: "西安北站" }, min: [189, 270], cny: [210, 316] },
        last: tk("Metro into the old city."),
        plan: [
          tk("Morning train, the city wall and the Muslim Quarter, sleep inside the walls."),
          tk("A full day for the Terracotta Army."),
          tk("Shaanxi History Museum or the Big Wild Goose Pagoda, evening train back."),
        ],
        tips: [
          { text: tk("Over three hours each way. It fits better as a second stop, flying home from Xi'an.") },
          { text: tk("The Terracotta Army and the Shaanxi History Museum both need booking ahead with your passport.") },
        ],
      },
    ],
  },
  {
    id: "chongqing",
    lat: 29.5587,
    lon: 106.5772,
    trips: [
      { ...DAZU, leg: { mode: "hsr", from: CQN, to: { en: "Dazu South", zh: "大足南站" }, min: [21, 41], cny: [34, 49] } },
      {
        id: "wulong",
        name: "Wulong Three Natural Bridges",
        name_zh: "武隆天生三桥",
        kind: "nature",
        lat: 29.4372,
        lon: 107.7986,
        wiki: "https://en.wikipedia.org/wiki/Three_Natural_Bridges",
        days: 1,
        near: 15,
        leg: { mode: "hsr", from: CQE, to: { en: "Wulong South", zh: "武隆南站" }, min: [34, 45], cny: [52, 80] },
        last: tk("Shuttle bus 30–50 min to the Fairy Mountain Town visitor centre (¥9–16), then the park bus."),
        tips: [
          { text: tk("A long day, 8–9 hours. Two sights at most; stay a night to add Fairy Mountain or Furong Cave.") },
          { text: tk("Last entry about 16:30 from September to April."), months: [9, 10, 11, 12, 1, 2, 3, 4] },
        ],
      },
      {
        id: "chengdu",
        name: "Chengdu",
        name_zh: "成都",
        kind: "sights",
        lat: 30.6586,
        lon: 104.0647,
        wiki: "https://en.wikipedia.org/wiki/Chengdu",
        days: 2,
        near: 25,
        leg: { mode: "hsr", from: { en: "Chongqing North or Shapingba", zh: "重庆北站或沙坪坝站" }, to: CDE, min: [62, 120], cny: [85, 158] },
        last: tk("Metro lines 2 and 7 at Chengdu East."),
        plan: [tk("Morning train, Wuhou Shrine and Jinli, Kuanzhai Alley in the evening."), tk("Pandas early in the morning, People's Park, evening train back.")],
        tips: [{ text: tk("The panda base is best before 10:00 and needs booking ahead.") }],
      },
    ],
  },
];

/** Good to know for every train in China. */
const CHINA_RAIL: string[] = [
  tk("Trains go on sale about two weeks ahead on 12306 or Trip.com. Your name must match your passport, and you board with the passport itself."),
  tk("Be at the station 45 minutes early: there is a security check, and gates close a few minutes before departure."),
];

export const RAIL_URL = "https://www.12306.cn/en/index.html";

const km = (a: Point, b: Point) => distanceKm(a.lat, a.lon, b.lat, b.lon);

/** Checked trips from the city around this point; none for most cities. */
export function getawaysFrom(base: Point | null): Getaway[] {
  return (base && HUBS.find((h) => km(h, base) <= 40)?.trips) || [];
}

/** The checked trip that goes to a place, if there is one. */
export function getawayTo(p: Partial<Point> | { lat?: number | null; lon?: number | null }, base: Point | null): Getaway | null {
  if (p.lat === null || p.lat === undefined || p.lon === null || p.lon === undefined) return null;
  const at = { lat: p.lat, lon: p.lon };
  const all = getawaysFrom(base).filter((g) => km(g, at) <= g.near);
  return all.sort((a, b) => km(a, at) - km(b, at))[0] ?? null;
}

/** Ids of the entries made from GETAWAYS. */
export const GETAWAY_ID = "ga/";

export function getawayPlace(g: Getaway, base: Point): Place {
  return {
    id: GETAWAY_ID + g.id,
    name: g.name,
    name_zh: g.name_zh,
    kind: g.kind,
    lat: g.lat,
    lon: g.lon,
    dist_km: Math.round(km(g, base) * 10) / 10,
    wiki: g.wiki,
    must: true,
    score: 9,
    trip: g.days > 1 ? "stay" : "day",
    route: g.id,
  };
}

/** Mark the places a checked trip reaches, and add the trips the list lacks.
 * Places that need a night away are no longer day trips. */
export function withGetaways(places: Place[], base: Point): Place[] {
  const out = places.map((p) => {
    const g = getawayTo(p, base);
    if (!g) return p;
    // A place you added yourself goes on the day you chose.
    return { ...p, route: g.id, trip: p.own ? p.trip : g.days > 1 ? ("stay" as const) : ("day" as const) };
  });
  for (const g of getawaysFrom(base)) {
    const there = out.some((p) => p.id === GETAWAY_ID + g.id || (p.route === g.id && km(p, g) <= 2.5));
    if (!there) out.push(getawayPlace(g, base));
  }
  return out;
}

// -- trips of several days --------------------------------------------------

/** Nights away for a trip whose length nobody checked. */
export const UNKNOWN_DAYS = 2;

/** The items a trip puts on its days, one a day. */
export function stayItems(p: Place, of: number): PlanItem[] {
  return Array.from({ length: of }, (_, i) => ({
    id: i ? `${p.id}#${i + 1}` : p.id,
    name: p.name,
    name_zh: p.name_zh ?? null,
    local_name: p.local_name ?? null,
    kind: p.kind,
    lat: p.lat,
    lon: p.lon,
    slot: "day",
    ...(of > 1 ? { stay: { id: p.id, n: i + 1, of } } : {}),
  }));
}

/** The place id behind an item, for later days of a trip too. */
export function placeId(itemId: string): string {
  return itemId.replace(/#\d+$/, "");
}

/** Put a trip on `of` days from `start`, replacing what was there. Another
 * trip that loses one of its days is taken out whole. */
export function placeTrip(days: PlanDay[], start: number, p: Place, of: number): PlanDay[] {
  if (start < 0 || start + of > days.length) return days;
  const inside = (i: number) => i >= start && i < start + of;
  const cut = new Set<string>([p.id]);
  days.forEach((d, i) => inside(i) && d.items.forEach((x) => x.stay && cut.add(x.stay.id)));
  const items = stayItems(p, of);
  return days.map((d, i) =>
    inside(i) ? { ...d, items: [items[i - start]] } : { ...d, items: d.items.filter((x) => !cut.has(x.stay?.id ?? placeId(x.id))) },
  );
}

/** Take a trip out of all its days. */
export function removeTrip(days: PlanDay[], id: string): PlanDay[] {
  return days.map((d) => ({ ...d, items: d.items.filter((x) => x.stay?.id !== id) }));
}

/** Days held by trips of several days that still fit the plan's dates, by date. */
export function keptTrips(old: PlanDay[], dates: string[]): Map<string, PlanItem[]> {
  const out = new Map<string, PlanItem[]>();
  const trips = new Map<string, { date: string; item: PlanItem; items: PlanItem[] }[]>();
  for (const d of old) for (const it of d.items) if (it.stay) trips.set(it.stay.id, [...(trips.get(it.stay.id) ?? []), { date: d.date, item: it, items: d.items }]);
  for (const list of trips.values()) {
    if (list.length !== list[0].item.stay!.of || !list.every((x) => dates.includes(x.date))) continue;
    for (const x of list) out.set(x.date, x.items);
  }
  return out;
}

// -- from Wikivoyage --------------------------------------------------------

/** How a place is reached, read from its Wikivoyage page. */
export interface ByTransit {
  modes: Mode[];
  /** A sentence from the guide, in English. */
  text: string | null;
}

/** The part of a page under a heading, down to the next heading of its level. */
function section(text: string, head: RegExp): string | null {
  const lines = text.split("\n");
  const level = (l: string) => l.match(/^(={2,6})[^=].*?\1\s*$/)?.[1].length ?? 0;
  const from = lines.findIndex((l) => level(l) && head.test(l.replace(/=/g, "").trim()));
  if (from < 0) return null;
  const end = lines.findIndex((l, i) => i > from && level(l) > 0 && level(l) <= level(lines[from]));
  return lines.slice(from + 1, end < 0 ? undefined : end).join("\n");
}

/** Modes and one useful sentence from the "Get in" section: the one naming the
 * city you come from when there is one. `plain` turns markup into text. */
export function transitFromGuide(wikitext: string, from: string, plain: (s: string) => string): ByTransit | null {
  const getIn = section(wikitext, /^get in$/i);
  if (!getIn) return null;
  const parts: [Mode, string | null][] = [
    ["train", section(getIn, /\b(train|rail)\b/i)],
    ["bus", section(getIn, /\b(bus|coach)\b/i)],
    ["ferry", section(getIn, /\b(boat|ferry|ship)\b/i)],
  ];
  const modes: Mode[] = [];
  let text: string | null = null;
  for (const [mode, raw] of parts) {
    if (!raw) continue;
    const sentences = raw
      .split("\n")
      .filter((l) => !/^\s*(\||\}\}|\{\{(go|marker|listing)|\[\[(File|Image):)/i.test(l))
      .map((l) => plain(l.replace(/^[*#:]+/, "")))
      .flatMap((l) => l.match(/[^.!?]+(?:[.!?](?!\s|$)[^.!?]*)*[.!?]?/g) ?? [])
      .map((x) => x.trim())
      .filter((x) => x.length >= 25)
      // A name that sat in a template is gone: "connected via ."
      .filter((x) => !/\s[.,;]/.test(x));
    if (!sentences.length) continue;
    // "There is no train station" and the like.
    if (/\b(no|nearest|closest|not have|n't have)\b[^.]*\b(train|rail|railway|station|bus|ferry)/i.test(sentences[0])) continue;
    const named = sentences.find((x) => x.toLowerCase().includes(from.toLowerCase()));
    const fast = mode === "train" && /high.speed|shinkansen|bullet train|\bKTX\b|\bHSR\b|\bTGV\b|\bAVE\b|\bICE\b/i.test(named ?? sentences[0]);
    modes.push(fast ? "hsr" : mode);
    const best = named ?? sentences[0];
    text ??= best.length > 220 ? `${best.slice(0, 219).trimEnd()}…` : best;
  }
  return modes.length ? { modes, text } : null;
}

// -- words ------------------------------------------------------------------

export const MODES: Record<Mode, string> = {
  hsr: tk("High-speed train"),
  train: tk("Train"),
  bus: tk("Bus"),
  ferry: tk("Ferry"),
};

/** "Chengdu East (成都东站)" in English, since signs and drivers use Chinese. */
export function stationName(n: Name): string {
  return isChinese() ? script(n.zh) : `${n.en} (${n.zh})`;
}

function range([a, b]: [number, number]): string {
  return a === b ? String(a) : `${a}–${b}`;
}

/** "41–80 min", or hours for long rides. */
export function rideTime(min: [number, number]): string {
  if (min[1] <= 90) return t("{n} min", { n: range(min) });
  const h = min.map((m) => Math.round(m / 6) / 10) as [number, number];
  return t("{n} hours", { n: range(h) });
}

/** "High-speed train · Chengdu East → Leshan · 41–80 min · ¥43–54". */
export function legLine(l: Leg): string {
  return [t(MODES[l.mode]), `${stationName(l.from)} → ${stationName(l.to)}`, rideTime(l.min), l.cny ? t("¥{n} one way", { n: range(l.cny) }) : ""].filter(Boolean).join(" · ");
}

/** The same without station names, for lists. */
export function legShort(l: Leg): string {
  return [t(MODES[l.mode]), rideTime(l.min), l.cny ? `¥${range(l.cny)}` : ""].filter(Boolean).join(" · ");
}

export function lengthLabel(days: number): string {
  return days > 1 ? t("{d} days, {n}", { d: days, n: tn(days - 1, "{n} night", "{n} nights") }) : t("There and back in a day");
}

/** What to know before going, for the months of the trip. */
export function tipsFor(g: Getaway, date: string): string[] {
  const month = Number(date.slice(5, 7));
  return [...g.tips.filter((x) => !x.months || x.months.includes(month)).map((x) => t(x.text)), ...(g.leg.mode === "bus" ? [] : CHINA_RAIL.map((x) => t(x)))];
}

/** First day tickets for a train on this date can be bought (15 days, the day itself included). */
export function saleDate(date: string): string {
  return new Date(Date.parse(`${date.slice(0, 10)}T00:00:00Z`) - 14 * 86400000).toISOString().slice(0, 10);
}

/** Transport from the base to a place on Google Maps. */
export function transitUrl(base: Point, p: Point): string {
  const q = new URLSearchParams({ api: "1", origin: `${base.lat},${base.lon}`, destination: `${p.lat},${p.lon}`, travelmode: "transit" });
  if (getLang() !== "en") q.set("hl", getLang() === "zh-Hant" ? "zh-TW" : "zh-CN");
  return `https://www.google.com/maps/dir/?${q}`;
}

/** Days a trip takes: checked, or a guess for a far place. */
export function tripDays(p: Place, g: Getaway | null): number {
  return p.trip === "stay" ? (g?.days ?? UNKNOWN_DAYS) : 1;
}

/** One line on how to get to a place outside town; null when nothing is known. */
export function transitLine(p: Pick<Place, "lat" | "lon"> & { by?: ByTransit | null }, base: Point | null, short = false): string | null {
  const g = getawayTo(p, base);
  if (g) return short ? legShort(g.leg) : legLine(g.leg);
  return p.by ? p.by.modes.map((m) => t(MODES[m])).join(" / ") : null;
}

/** What putting a trip on these days changes, to read before saying yes. */
export function tripNotices(days: PlanDay[], start: number, p: Place, of: number, nameOf: (it: PlanItem) => string): string[] {
  const inside = days.slice(start, start + of);
  const out: string[] = [];
  const lost = inside.flatMap((d) => d.items).filter((x) => (x.stay?.id ?? placeId(x.id)) !== p.id);
  if (lost.length) out.push(t("Replaces: {places}.", { places: [...new Set(lost.map(nameOf))].join(isChinese() ? "、" : ", ") }));
  const cut = new Set(lost.flatMap((x) => (x.stay && x.stay.of > 1 ? [x.stay.id] : [])));
  if (cut.size) out.push(t("The other trip with a night away is taken out of all its days."));
  if (of > 1) out.push(tn(of - 1, "You sleep there {n} night. Leave that night out when you book the hotel in town, or you pay for two rooms.", "You sleep there {n} nights. Leave those nights out when you book the hotel in town, or you pay for two rooms."));
  if (days.length > 1 && start === 0) out.push(t("Starts on your arrival day: check that you land early enough for the train or bus."));
  if (days.length > 1 && start + of === days.length) out.push(t("Ends on your departure day: a late train or bus could make you miss the flight."));
  return out;
}
