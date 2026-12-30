import { afterEach, describe, expect, it, vi } from "vitest";
import { setLang } from "./i18n";
import { kindFromChinese, parseNominatim, parseWikiSearch, searchPlaces } from "./placesearch";
import { rearrangeKeeping, samePlace, withOwn, type Place } from "./planner";

const chengdu = { lat: 30.657, lon: 104.066 };
const museum = {
  osm_type: "way", osm_id: 7, lat: "30.9930", lon: "104.2030", category: "tourism", type: "museum", importance: 0.3,
  name: "三星堆博物馆", display_name: "三星堆博物馆, 西安路, 三星堆镇, 广汉市, 四川省, 中国",
  namedetails: { name: "三星堆博物馆", "name:en": "Sanxingdui Museum" }, extratags: { opening_hours: "08:30-18:00", wikipedia: "zh:三星堆博物馆" },
};
const stop = { ...museum, osm_type: "node", osm_id: 8, lat: "30.90", category: "highway", type: "bus_stop", name: "三星堆站", namedetails: { name: "三星堆站" }, extratags: null };
const wiki = {
  query: {
    pages: [
      { pageid: 1, index: 1, title: "三星堆博物馆", coordinates: [{ lat: 30.9931, lon: 104.2031 }], langlinks: [{ title: "Sanxingdui Museum" }] },
      { pageid: 2, index: 2, title: "金沙遗址", coordinates: [{ lat: 30.68, lon: 104.01 }], langlinks: [{ title: "Jinsha site" }] },
      { pageid: 3, index: 3, title: "广汉市", coordinates: [{ lat: 30.97, lon: 104.28 }] },
    ],
  },
};
const json = (x: unknown) => ({ ok: true, status: 200, json: async () => x }) as Response;

afterEach(() => setLang("en"));

describe("searching for a place", () => {
  it("reads names, kind, hours, distance and area, and puts a bus stop last", () => {
    const got = parseNominatim([stop, museum], chengdu, "三星堆").sort((a, b) => b.score - a.score);
    expect(got[0]).toMatchObject({ id: "way/7", name: "Sanxingdui Museum", local_name: "三星堆博物馆", kind: "museums", hours: "08:30-18:00", area: "西安路, 三星堆镇, 广汉市" });
    expect(got[0].dist_km).toBeCloseTo(39.6, 0);
    expect(got[1].kind).toBe("other");
  });

  it("keeps related sights from Wikipedia and leaves out towns that only mention the words", () => {
    expect(parseWikiSearch(wiki, "zh", chengdu, "三星堆").map((p) => p.name)).toEqual(["Sanxingdui Museum", "Jinsha site"]);
    expect(kindFromChinese("成都东站")).toBeNull();
    expect(kindFromChinese("都江堰")).toBe("sights");
    expect(kindFromChinese("青城山")).toBe("nature");
  });

  it("searches around the hotel and lists each place once", async () => {
    const fetcher = vi.fn(async (u: unknown) => json(String(u).includes("nominatim") ? [museum, stop] : wiki));
    const got = await searchPlaces("三星堆", "成都", chengdu, fetcher as never, 0);
    expect(got.far).toBe(false);
    expect(got.places.map((p) => p.id)).toEqual(["way/7", "zhwiki/2", "node/8"]);
    const urls = fetcher.mock.calls.map((c) => new URL(String(c[0])));
    expect(urls.find((u) => u.host.startsWith("nominatim"))!.searchParams.get("bounded")).toBe("1");
    expect(urls.find((u) => u.host === "zh.wikipedia.org")!.searchParams.get("gsrsearch")).toContain("nearcoord:150km,30.65700,104.06600");
  });

  it("still answers when Wikipedia is busy, and says when everything is far away", async () => {
    const f = async (u: unknown) => {
      const url = new URL(String(u));
      if (url.host.includes("wikipedia")) throw new Error("busy");
      return json(url.searchParams.get("bounded") ? [] : [museum]);
    };
    const got = await searchPlaces("Sanxingdui", "Taichung", { lat: 24.1, lon: 120.7 }, f as never, 0);
    expect(got.far).toBe(true);
    expect(got.places).toHaveLength(1);
    await expect(searchPlaces("x", "y", chengdu, (async () => { throw new Error("offline"); }) as never, 0)).rejects.toThrow("offline");
  });
});

const place = (id: string, over: Partial<Place> = {}): Place => ({ id, name: id, kind: "sights", lat: 30.66, lon: 104.07, dist_km: 1, score: 9, ...over });

describe("places you added yourself", () => {
  const dates = ["2027-03-10", "2027-03-11", "2027-03-12"];
  const fresh = Array.from({ length: 12 }, (_, i) => place(`n${i}`, { lat: 30.65 + i * 0.002 }));

  it("reuse the listed entry instead of doubling it", () => {
    const listed = place("wv/1", { name: "Sanxingdui Museum", hours: "Tu-Su", lat: 30.993, lon: 104.203 });
    const found = place("way/7", { name: "Sanxingdui Museum", lat: 30.9931, lon: 104.203 });
    expect(samePlace(listed, found)).toBe(true);
    const got = withOwn([listed], found);
    expect(got.places).toHaveLength(1);
    expect(got.place).toMatchObject({ id: "wv/1", own: true, hours: "Tu-Su" });
  });

  it("stay, with their notes, when the days are arranged again", () => {
    const near = place("mine", { own: true, score: 1000, kind: "other" });
    const far1 = place("far1", { own: true, score: 1000, lat: 31.0, dist_km: 40 });
    const far2 = place("far2", { own: true, score: 1000, lat: 30.3, dist_km: 40 });
    const out = place("out", { own: true, score: 1000 });
    const item = (id: string, note?: string) => ({ id, name: id, note });
    const old = { places: [near, far1, far2, out], days: [{ date: dates[0], items: [item("mine", "book first")] }, { date: dates[1], items: [item("far1")] }, { date: dates[2], items: [item("far2")] }] };
    for (const style of ["classic", "relaxed", "culture", "nature"] as const) {
      const got = rearrangeKeeping(chengdu, fresh, old, dates, 4, undefined, style);
      const ids = got.days.flatMap((d) => d.items.map((i) => i.id));
      for (const id of ["mine", "far1", "far2"]) expect(ids.filter((x) => x === id)).toHaveLength(1);
      expect(ids).not.toContain("out");
      expect(got.days.flatMap((d) => d.items).find((i) => i.id === "mine")!.note).toBe("book first");
    }
  });

  it("change nothing for plans without any", () => {
    const got = rearrangeKeeping(chengdu, fresh, { places: fresh, days: [] }, dates, 4);
    // Chengdu also gets its checked train trips.
    expect(got.places.filter((p) => !p.id.startsWith("ga/"))).toEqual(fresh);
  });
});
