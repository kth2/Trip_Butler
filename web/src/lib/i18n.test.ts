import { afterEach, describe, expect, it } from "vitest";
import zhHans from "../i18n/zh-Hans.json";
import zhHant from "../i18n/zh-Hant.json";
import { withSiteLanguage } from "./booking";
import { day, duration, stopsLabel } from "./format";
import { fill, setLang, t, tn } from "./i18n";
import { airportCity, airportName, chineseName, placeName, placeSubName, rememberAirports, cityOf } from "./names";
import { parseOverpass, parseWikipedia, zhTag } from "./planner";
import { reasonText } from "./reasons";
import { fareStopsText, tradeOff, stopChoices } from "./stops";

// Every source file, as text, to find the English the app shows.
const sources = import.meta.glob(["../**/*.ts", "../**/*.tsx", "!../**/*.test.ts"], { query: "?raw", import: "default", eager: true }) as Record<string, string>;

const STR = String.raw`"(?:[^"\\]|\\.)*"`;
function keysInCode(): Set<string> {
  const one = new RegExp(String.raw`\bt[k]?\(\s*(${STR})`, "g");
  const two = new RegExp(String.raw`\btn\(\s*[^,]+?,\s*(${STR})\s*,\s*(${STR})`, "g");
  const out = new Set<string>();
  for (const src of Object.values(sources)) {
    for (const m of src.matchAll(one)) out.add(JSON.parse(m[1]));
    for (const m of src.matchAll(two)) {
      out.add(JSON.parse(m[1]));
      out.add(JSON.parse(m[2]));
    }
  }
  return out;
}
const holes = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

afterEach(() => setLang("en"));

describe("Chinese text tables", () => {
  it("translate every English text in the app", () => {
    const keys = keysInCode();
    expect(keys.size).toBeGreaterThan(500);
    const missing = [...keys].filter((k) => !(k in zhHans));
    expect(missing).toEqual([]);
  });

  it("keep every placeholder", () => {
    for (const table of [zhHans, zhHant] as Record<string, string>[]) {
      const bad = Object.entries(table).filter(([en, zh]) => holes(en).join() !== holes(zh).join());
      expect(bad).toEqual([]);
    }
  });

  it("have Traditional made from the current Simplified table (run node scripts/zh-hant.mjs)", () => {
    expect(Object.keys(zhHant).sort()).toEqual(Object.keys(zhHans).sort());
    expect((zhHant as Record<string, string>)["Settings"]).toBe("設定");
  });
});

describe("t()", () => {
  it("falls back to English and fills placeholders", () => {
    expect(t("Day {n}", { n: 2 })).toBe("Day 2");
    setLang("zh-Hans");
    expect(t("Day {n}", { n: 2 })).toBe("第 2 天");
    expect(t("Something not translated")).toBe("Something not translated");
    expect(tn(3, "{n} night", "{n} nights")).toBe("3 晚");
    setLang("zh-Hant");
    expect(t("Settings")).toBe("設定");
    expect(fill("{a}-{b}", { a: 1 })).toBe("1-{b}");
  });

  it("formats dates, durations and stops in Chinese", () => {
    expect(day("2027-03-10")).toBe("10 Mar 2027");
    setLang("zh-Hans");
    expect(day("2027-03-10")).toBe("2027年3月10日");
    expect(day("2027-03-10", false)).toBe("3月10日");
    expect(duration(265)).toBe("4小时25分");
    expect(stopsLabel(0)).toBe("直飞");
    expect(stopsLabel(1)).toBe("转机 1 次");
    expect(fareStopsText({ price: 1, stops: 2, out_stops: 1, back_stops: 1 })).toBe("每程转机 1 次");
    const row = (leg_stops: number, price: number, duration_minutes: number) =>
      ({ watch_id: "w", leg_stops, price, currency: "MYR", duration_minutes }) as never;
    expect(tradeOff(stopChoices([row(0, 410, 300), row(1, 300, 565)]))).toBe("直飞贵 RM110，节省 4小时25分。");
  });
});

describe("value engine reasons", () => {
  it("are shown in Chinese, unknown ones in English", () => {
    const r = "RM1,234 is cheaper than 80% of 12 fares seen for KUL→TPE in March 2027 (range RM900 to RM2,000).";
    expect(reasonText(r, "en")).toBe(r);
    expect(reasonText(r, "zh-Hans")).toBe("RM1,234 比 KUL→TPE（2027年3月）已见 12 个票价中的 80% 便宜（范围 RM900 至 RM2,000）。");
    expect(reasonText("In the cheapest 25% seen, so: Buy.", "zh-Hant")).toBe("屬於已見最便宜的 25%，所以：買。");
    expect(reasonText("Something new.", "zh-Hans")).toBe("Something new.");
  });
});

describe("place names", () => {
  const kul = {
    iata_code: "KUL",
    name: "Kuala Lumpur International Airport",
    municipality: "Sepang",
    name_zh_hans: "吉隆坡国际机场",
    name_zh_hant: null,
    city_zh_hans: null,
    city_zh_hant: "雪邦",
  };

  it("pick the Chinese airport and city names when the app is in Chinese", () => {
    expect(airportName(kul, "en")).toBe("Kuala Lumpur International Airport");
    expect(airportName(kul, "zh-Hans")).toBe("吉隆坡国际机场");
    // Only a Traditional city name known: used as it is until the converter loads.
    expect(airportCity(kul, "zh-Hans")).toBe("雪邦");
    expect(airportCity({ ...kul, city_zh_hant: null }, "zh-Hans")).toBe("Sepang");
    expect(chineseName(null, null, "zh-Hant")).toBeNull();
    rememberAirports([kul]);
    expect(cityOf("KUL")).toBe("Sepang");
    setLang("zh-Hans");
    expect(cityOf("KUL")).toBe("雪邦");
  });

  it("use a Chinese local name for places in China and Taiwan", () => {
    const p = { name: "Taichung Park", local_name: "臺中公園" };
    expect(placeName(p, "en")).toBe("Taichung Park");
    expect(placeName(p, "zh-Hant")).toBe("臺中公園");
    expect(placeSubName(p, "zh-Hant")).toBe("Taichung Park");
    expect(placeName({ name: "Senso-ji", local_name: "浅草寺", name_zh: "淺草寺" }, "zh-Hant")).toBe("淺草寺");
    expect(placeName({ name: "Merlion Park" }, "zh-Hans")).toBe("Merlion Park");
  });

  it("read Chinese names from OpenStreetMap tags and Wikipedia language links", () => {
    expect(zhTag({ "name:zh-Hant": "臺中公園", "name:zh-Hans": "台中公园" }, "zh-Hant")).toBe("臺中公園");
    expect(zhTag({ "name:zh-Hant": "臺中公園", "name:zh-Hans": "台中公园" }, "zh-Hans")).toBe("台中公园");
    expect(zhTag({ name: "Park" }, "zh-Hans")).toBeNull();
    const base = { lat: 24.14, lon: 120.68 };
    const osm = parseOverpass(
      { elements: [{ type: "node", id: 1, lat: 24.145, lon: 120.684, tags: { name: "臺中公園", "name:en": "Taichung Park", "name:zh": "臺中公園", leisure: "park" } }] },
      base,
    );
    expect(osm[0]).toMatchObject({ name: "Taichung Park", local_name: "臺中公園", name_zh: "臺中公園" });
    const wiki = parseWikipedia(
      {
        query: {
          pages: {
            "1": {
              pageid: 1,
              title: "National Taichung Theater",
              description: "Opera house in Taichung",
              coordinates: [{ lat: 24.163, lon: 120.64 }],
              langlinks: [{ lang: "zh", "*": "臺中國家歌劇院 (建築)" }],
            },
          },
        },
      },
      base,
      ["sights"],
    );
    expect(wiki[0].name_zh).toBe("臺中國家歌劇院");
  });
});

describe("booking sites in Chinese", () => {
  it("open Agoda, Booking.com, Trip.com and Google in the chosen language", () => {
    expect(withSiteLanguage("https://www.agoda.com/search?x=1", "en")).toBe("https://www.agoda.com/search?x=1");
    expect(withSiteLanguage("https://www.agoda.com/search?x=1", "zh-Hans")).toContain("locale=zh-cn");
    expect(withSiteLanguage("https://www.booking.com/searchresults.html?ss=a", "zh-Hant")).toContain("lang=zh-tw");
    expect(withSiteLanguage("https://www.trip.com/hotels/list?keyword=a", "zh-Hant")).toContain("locale=zh-TW");
    expect(withSiteLanguage("https://www.google.com/travel/flights?q=a&hl=en", "zh-Hans")).toContain("hl=zh-CN");
    expect(withSiteLanguage("https://www.google.com/maps/search/?api=1&query=1,2", "zh-Hans")).toContain("hl=zh-CN");
    expect(withSiteLanguage("https://example.com/?q=1", "zh-Hans")).toBe("https://example.com/?q=1");
  });
});
