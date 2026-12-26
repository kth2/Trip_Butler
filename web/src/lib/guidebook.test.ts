import { describe, expect, it } from "vitest";
// Part of Wikivoyage's Chengdu page (CC BY-SA 4.0, https://en.wikivoyage.org/wiki/Chengdu).
import chengdu from "./fixtures/chengdu-wikivoyage.txt?raw";
import { addPopularity, districtTitles, firstSentence, guidePlaces, parseGoNext, parseListings, plainText, rankScore } from "./guidebook";
import { arrangeDays, closedDays, distanceKm, isDayTrip, styleScore, type Place } from "./planner";

const CHENGDU = { lat: 30.6586, lon: 104.0647 }; // Tianfu Square

describe("Wikivoyage guide", () => {
  it("reads See listings with position, hours and price, and where they sit", () => {
    const got = parseListings(chengdu);
    const sxd = got.find((l) => l.name === "Sanxingdui")!;
    expect(sxd).toMatchObject({ alt: "三星堆", lat: 31.004306, lon: 104.214942, price: "¥72 (¥36 for students)", wikipedia: "Sanxingdui", type: "see" });
    expect(sxd.hours).toBe("08:30-18:00, no entry after 17:00");
    expect(sxd.section).toBe("See > Greater Chengdu > Historical and archaeological sites");
    expect(got.find((l) => l.name === "Kuanzhai Alley")?.section).toBe("See > Central Chengdu > Streets and architecture");
  });
  it("reads Go next places with their bold names", () => {
    const g = parseGoNext(chengdu);
    expect(g[0]).toMatchObject({ title: "Leshan", name: "Giant Buddha", order: 0 });
    expect(g.map((x) => x.title)).toContain("Qingchengshan-Dujiangyan National Park");
    expect(g.map((x) => x.title)).toContain("Xi'an");
  });
  it("finds district pages and cleans markup", () => {
    expect(districtTitles("* [[Beijing/Dongcheng|Central]] and [[Beijing/Forbidden City]] [[Beijing]]", "Beijing")).toEqual(["Beijing/Dongcheng", "Beijing/Forbidden City"]);
    expect(plainText("'''[[Leshan|Giant]]''' is {{dead link|x}} [http://x.y nice]&nbsp;place")).toBe("Giant is nice place");
    expect(firstSentence("A big museum of Shu history. More text here.")).toBe("A big museum of Shu history.");
  });
  it("turns the guide into must-sees and day trips, near and far", async () => {
    const f = (async (url: string) => {
      if (url.includes("prop=revisions"))
        return { ok: true, json: async () => ({ query: { pages: [{ title: "Chengdu", revisions: [{ slots: { main: { content: chengdu } } }] }] } }) };
      if (url.includes("en.wikivoyage.org") && url.includes("coordinates"))
        return {
          ok: true,
          json: async () => ({
            query: {
              pages: [
                { title: "Leshan", coordinates: [{ lat: 29.552, lon: 103.766 }], langlinks: [{ title: "乐山市" }] },
                { title: "Xi'an", coordinates: [{ lat: 34.27, lon: 108.9 }] },
                { title: "Qingchengshan-Dujiangyan National Park", coordinates: [{ lat: 30.9, lon: 103.57 }] },
              ],
            },
          }),
        };
      return { ok: true, json: async () => ({ query: { pages: [] } }) };
    }) as unknown as typeof fetch;
    const { places, title } = await guidePlaces("Chengdu", CHENGDU, ["sights", "museums", "temples", "parks"], f);
    expect(title).toBe("Chengdu");
    const sxd = places.find((p) => p.name === "Sanxingdui")!;
    expect(sxd).toMatchObject({ must: true, name_zh: "三星堆", kind: "sights" });
    expect(sxd.dist_km).toBeGreaterThan(35);
    expect(isDayTrip(sxd)).toBe(true);
    const leshan = places.find((p) => p.id === "wvgo/Leshan")!;
    expect(leshan).toMatchObject({ name: "Giant Buddha (Leshan)", trip: "day" });
    // Too far for a day: Xi'an is 600 km away.
    expect(places.some((p) => p.id === "wvgo/Xi'an")).toBe(false);
    expect(places.find((p) => p.id.includes("Qingcheng"))?.kind).toBe("nature");
  });
  it("ranks by Wikipedia views", async () => {
    const mk = (id: string, title: string, score = 8): Place => ({ id, name: title, kind: "sights", lat: 0, lon: 0, dist_km: 2, score, wiki: `https://en.wikipedia.org/wiki/${title}` });
    const f = (async () => ({
      ok: true,
      json: async () => ({
        query: {
          normalized: [{ from: "Big_Place", to: "Big Place" }],
          pages: [
            { title: "Big Place", pageviews: { a: 9000, b: 1000 } },
            { title: "Small", pageviews: { a: 20, b: null } },
          ],
        },
      }),
    })) as unknown as typeof fetch;
    const got = await addPopularity([mk("1", "Small"), mk("2", "Big_Place"), { ...mk("3", "x"), wiki: null }], f);
    expect(got.map((p) => p.id)).toEqual(["2", "3", "1"]);
    expect(got[0].views).toBe(10000);
    expect(got[1].score).toBe(5); // unknown and not in the guide: capped
    expect(rankScore({ ...mk("4", "y"), must: true }, 10000)).toBeGreaterThan(rankScore(mk("5", "z"), 10000));
  });
});

describe("arranging days", () => {
  const place = (id: string, lat: number, lon: number, extra: Partial<Place> = {}): Place => ({
    id,
    name: id,
    kind: "sights",
    lat,
    lon,
    dist_km: distanceKm(CHENGDU, { lat, lon }),
    score: 5,
    ...extra,
  });
  const city = Array.from({ length: 16 }, (_, i) => place(`c${i}`, 30.66 + Math.cos(i) * 0.03, 104.06 + Math.sin(i) * 0.03, { score: 6 - i * 0.1 }));
  const sxd = place("sxd", 31.0043, 104.2149, { must: true, score: 9, hours: "08:30-18:00" });
  const leshan = place("leshan", 29.552, 103.766, { trip: "day", must: true, score: 7.6, kind: "nature" });
  const dates = ["2027-03-08", "2027-03-09", "2027-03-10", "2027-03-11", "2027-03-12"]; // Mon to Fri

  it("puts the most famous far place on a whole day in the middle of the stay", () => {
    const days = arrangeDays(CHENGDU, [...city, sxd, leshan], dates, 4);
    expect(days[2].items).toEqual([expect.objectContaining({ id: "sxd", slot: "day" })]);
    expect(days.flatMap((d) => d.items).filter((i) => i.slot === "day").length).toBe(1);
    expect(days[1].items.map((i) => i.slot)).toEqual(["morning", "morning", "afternoon", "afternoon"]);
    // Arrival and departure days have no day trip.
    expect(days[0].items.every((i) => i.slot !== "day")).toBe(true);
  });
  it("gives each style its own plan", () => {
    const mixed = city.map((p, i) => ({ ...p, kind: ["museums", "parks", "temples", "viewpoints"][i % 4] }));
    const all = [...mixed, sxd, leshan];
    const plan = (st: "classic" | "relaxed" | "culture" | "nature") => arrangeDays(CHENGDU, all, dates, 4, undefined, st);
    const ids = (d: ReturnType<typeof plan>) => d.flatMap((x) => x.items.map((i) => i.id)).sort().join();
    const [classic, relaxed, culture, nature] = (["classic", "relaxed", "culture", "nature"] as const).map(plan);
    expect(new Set([ids(classic), ids(relaxed), ids(culture), ids(nature)]).size).toBe(4);
    // Themed styles take their own kinds first, and their own kind of day trip.
    const has = (d: ReturnType<typeof plan>, kinds: string[]) => mixed.filter((p) => kinds.includes(p.kind)).every((p) => ids(d).includes(p.id));
    expect(has(culture, ["museums", "temples"])).toBe(true);
    expect(has(nature, ["parks", "viewpoints"])).toBe(true);
    expect(has(classic, ["parks", "viewpoints"]) && has(classic, ["museums", "temples"])).toBe(false);
    expect(nature.flatMap((d) => d.items).find((i) => i.slot === "day")?.id).toBe("leshan");
    expect(culture.flatMap((d) => d.items).find((i) => i.slot === "day")?.id).toBe("sxd");
    // Relaxed: fewer stops, and no day trip with only two full days.
    expect(relaxed[1].items.length).toBe(2);
    expect(arrangeDays(CHENGDU, all, dates.slice(0, 4), 4, undefined, "relaxed").flatMap((d) => d.items).some((i) => i.slot === "day")).toBe(false);
    expect(styleScore({ ...sxd, kind: "museums" }, "culture")).toBeGreaterThan(styleScore({ ...sxd, kind: "parks" }, "culture"));
  });
  it("a three-day stay with one full day still gets the famous day trip", () => {
    const days = arrangeDays(CHENGDU, [...city, sxd], dates.slice(0, 3), 4);
    expect(days[1].items).toEqual([expect.objectContaining({ id: "sxd", slot: "day" })]);
  });
  it("short stays get no day trip", () => {
    const days = arrangeDays(CHENGDU, [...city, sxd], dates.slice(0, 2), 4);
    expect(days.flatMap((d) => d.items).some((i) => i.id === "sxd")).toBe(false);
  });
  it("reads closing days from opening hours", () => {
    expect(closedDays("Tu-Su 09:00-17:00")).toEqual([1]);
    expect(closedDays("Mo-Su 09:00-17:00")).toEqual([]);
    expect(closedDays("09:00-17:00, closed Mondays")).toEqual([1]);
    expect(closedDays("Mo off; Tu-Su 9-5")).toEqual([1]);
    expect(closedDays("Daily 8AM-6PM")).toEqual([]);
    expect(closedDays("We-Su 10:00-18:00")).toEqual([1, 2]);
    expect(closedDays("09:00-17:00, closed on weekends")).toEqual([0, 6]);
    expect(closedDays("09:00-17:00, closed on Mondays (except during the summer holiday period)")).toEqual([1]);
    expect(closedDays(null)).toEqual([]);
  });
  it("moves a place off its closing day", () => {
    const museum = place("museum", 30.67, 104.07, { score: 9, hours: "Tu-Su 09:00-17:00" });
    // Monday 8 March is the arrival day; with the museum ranked first it would land on a busy day.
    for (const style of ["classic", "culture"] as const) {
      const days = arrangeDays(CHENGDU, [museum, ...city], dates, 4, [4, 4, 4, 4, 2], style);
      const d = days.findIndex((x) => x.items.some((i) => i.id === "museum"));
      expect(d).toBeGreaterThanOrEqual(0);
      expect(new Date(`${dates[d]}T00:00:00Z`).getUTCDay()).not.toBe(1);
    }
  });
  it("leaves night markets for the evening", () => {
    const night = place("Jinli Night Market", 30.65, 104.05, { kind: "markets", score: 9 });
    const days = arrangeDays(CHENGDU, [night, ...city], dates, 4);
    const day = days.find((d) => d.items.some((i) => i.id === "Jinli Night Market"))!;
    expect(day.items[day.items.length - 1]).toMatchObject({ id: "Jinli Night Market", slot: "evening" });
  });
});
