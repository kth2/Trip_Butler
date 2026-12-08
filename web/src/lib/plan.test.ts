import { describe, expect, it } from "vitest";
import { bookingLinks, cleanUrl, compareQuote, DEFAULT_SITES, fillTemplate, nameKey, rateToMyr } from "./booking";
import {
  arrangeDays,
  cityGuide,
  datesBetween,
  dayCapacity,
  dayRouteUrl,
  distanceKm,
  overpassQuery,
  parseOverpass,
  pointFromText,
  type Place,
} from "./planner";

const stay = { hotel: "Star Hostel Taichung Parklane", city: "Taichung", checkin: "2027-03-10", checkout: "2027-03-14", adults: 2, rooms: 1 };

describe("booking links", () => {
  it("fills every placeholder, encoded", () => {
    const u = fillTemplate("https://x.test/?q={query}&in={checkin}&out={checkout_slash}&n={nights}&a={adults}&r={rooms}&{unknown}", stay);
    expect(u).toBe(
      "https://x.test/?q=Star%20Hostel%20Taichung%20Parklane%20Taichung&in=2027-03-10&out=2027%2F03%2F14&n=4&a=2&r=1&{unknown}",
    );
  });
  it("uses the city when there is no hotel", () => {
    expect(fillTemplate("{query}|{hotel}", { ...stay, hotel: null })).toBe("Taichung|Taichung");
  });
  it("lists switched-on sites, defaults when none are set", () => {
    const def = bookingLinks(undefined, stay);
    expect(def.map((l) => l.name)).toEqual(["Agoda", "Booking.com", "Trip.com", "Hostelworld"]);
    expect(def[1].url).toContain("checkin=2027-03-10&checkout=2027-03-14&group_adults=2");
    const own = bookingLinks([{ ...DEFAULT_SITES[0], on: false }, { name: "Bad", url: "javascript:alert(1)", on: true }, DEFAULT_SITES[1]], stay);
    expect(own.map((l) => l.name)).toEqual(["Booking.com"]);
  });
  it("matches hotel names however they are spelled", () => {
    expect(nameKey("Star Hostel  Taichung Parklane")).toBe(nameKey("star hostel taichung parklane"));
    expect(nameKey("星享道酒店 - 台中")).toBe("星享道酒店 台中");
  });
  it("cleans pasted web addresses", () => {
    expect(cleanUrl("www.example.com.tw/booking")).toBe("https://www.example.com.tw/booking");
    expect(cleanUrl("not a link")).toBeNull();
    expect(cleanUrl("")).toBeNull();
  });
  it("compares your price with Google's cheapest", () => {
    expect(compareQuote({ seller: "Official site", total_myr: 800 }, { seller: "Agoda", total_myr: 860 })).toBe(
      "Official site is RM60 cheaper than Google's cheapest (Agoda).",
    );
    expect(compareQuote({ seller: "Official site", total_myr: 900 }, { seller: null, total_myr: 860 })).toBe(
      "Official site is RM40 dearer than Google's cheapest.",
    );
    expect(compareQuote({ seller: "x", total_myr: null }, { seller: null, total_myr: 1 })).toBeNull();
  });
  it("finds a rate: stored first, then the ECB, then the backup feed", async () => {
    const calls: string[] = [];
    const fake = (answers: Record<string, unknown>) =>
      (async (url: string) => {
        calls.push(url);
        const key = Object.keys(answers).find((k) => url.includes(k));
        return { ok: !!key, json: async () => (key ? answers[key] : {}) } as Response;
      }) as unknown as typeof fetch;
    expect(await rateToMyr("MYR", async () => null)).toBe(1);
    expect(await rateToMyr("USD", async () => 4.5, fake({}))).toBe(4.5);
    expect(await rateToMyr("TWD", async () => null, fake({ "er-api": { rates: { MYR: 0.14 } } }))).toBe(0.14);
    expect(calls.some((c) => c.includes("frankfurter"))).toBe(true);
    expect(await rateToMyr("XXX", async () => null, fake({}))).toBeNull();
  });
});

const BASE = { lat: 24.1477, lon: 120.6736 }; // Taichung

function place(id: string, lat: number, lon: number, score = 1): Place {
  return { id, name: id, kind: "sights", lat, lon, dist_km: distanceKm(BASE, { lat, lon }), score };
}

describe("planner", () => {
  it("builds an Overpass query for the chosen kinds", () => {
    const q = overpassQuery(BASE, 5, ["museums", "markets"]);
    expect(q).toContain('nwr(around:5000,24.147700,120.673600)["tourism"~"^(museum|gallery)$"]["name"];');
    expect(q).toContain('["amenity"="marketplace"]["name"];');
    expect(q).not.toContain("viewpoint");
  });
  it("reads places, prefers English names and well-known places, drops duplicates", () => {
    const json = {
      elements: [
        { type: "node", id: 1, lat: 24.15, lon: 120.68, tags: { name: "小公園", tourism: "attraction" } },
        {
          type: "way",
          id: 2,
          center: { lat: 24.16, lon: 120.66 },
          tags: { name: "國立自然科學博物館", "name:en": "National Museum of Natural Science", tourism: "museum", wikipedia: "zh:國立自然科學博物館", wikidata: "Q1" },
        },
        { type: "node", id: 3, lat: 24.16, lon: 120.66, tags: { name: "National Museum of Natural Science", tourism: "museum" } },
        { type: "node", id: 4, tags: { name: "No position" } },
        { type: "node", id: 5, lat: 24.1, lon: 120.6, tags: { amenity: "marketplace" } },
      ],
    };
    const got = parseOverpass(json, BASE);
    expect(got.map((p) => p.id)).toEqual(["way/2", "node/1"]);
    expect(got[0].kind).toBe("museums");
    expect(got[0].local_name).toBe("國立自然科學博物館");
    expect(got[0].wiki).toContain("https://zh.wikipedia.org/wiki/");
  });
  it("counts days and gives arrival and departure days half", () => {
    expect(datesBetween("2027-03-30", "2027-04-02")).toEqual(["2027-03-30", "2027-03-31", "2027-04-01", "2027-04-02"]);
    expect(dayCapacity(4, 4)).toEqual([2, 4, 4, 2]);
    expect(dayCapacity(1, 5)).toEqual([5]);
    expect(dayCapacity(2, 3)).toEqual([2, 2]);
  });
  it("keeps each day on one side of town and fills the busy days first", () => {
    const north = [place("n1", 24.2, 120.67), place("n2", 24.21, 120.68), place("n3", 24.22, 120.66)];
    const south = [place("s1", 24.1, 120.67), place("s2", 24.09, 120.68), place("s3", 24.08, 120.66)];
    const days = arrangeDays(BASE, [...north, ...south], ["2027-03-10", "2027-03-11", "2027-03-12"], 3);
    expect(days.map((d) => d.items.length)).toEqual([2, 3, 1]);
    const sides = days.map((d) => new Set(d.items.map((i) => i.id[0])));
    for (const s of sides) expect(s.size).toBeLessThanOrEqual(1 + (sides.length > 2 ? 1 : 0));
    // The full middle day is all one side.
    expect(sides[1].size).toBe(1);
    // Within a day, nearest first.
    const mid = days[1].items;
    expect(distanceKm(BASE, mid[0] as never)).toBeLessThanOrEqual(distanceKm(BASE, mid[2] as never));
  });
  it("leaves out places beyond what the days can hold", () => {
    const many = Array.from({ length: 20 }, (_, i) => place(`p${i}`, 24.15 + i * 0.001, 120.67 + i * 0.001));
    const days = arrangeDays(BASE, many, ["2027-03-10", "2027-03-11"], 4);
    expect(days.flatMap((d) => d.items).length).toBe(4);
  });
  it("links a day's route in Google Maps, back to the hotel", () => {
    const u = dayRouteUrl(BASE, [
      { id: "a", name: "A", lat: 24.2, lon: 120.7 },
      { id: "b", name: "B", lat: 24.21, lon: 120.71 },
      { id: "c", name: "Custom" },
    ]);
    expect(u).toContain("origin=24.147700%2C120.673600");
    expect(u).toContain("destination=24.147700%2C120.673600");
    expect(u).toContain("waypoints=24.200000%2C120.700000%7C24.210000%2C120.710000");
    expect(dayRouteUrl(BASE, [{ id: "c", name: "Custom" }])).toBeNull();
  });
  it("reads coordinates from pasted map links", () => {
    expect(pointFromText("https://www.google.com/maps/place/Star+Hostel/@24.1434,120.6801,17z/data")).toEqual({ lat: 24.1434, lon: 120.6801 });
    expect(pointFromText("https://maps.google.com/?q=24.1434,120.6801")).toEqual({ lat: 24.1434, lon: 120.6801 });
    expect(pointFromText("24.1434, 120.6801")).toEqual({ lat: 24.1434, lon: 120.6801 });
    expect(pointFromText("Star Hostel")).toBeNull();
  });
  it("reads the Wikivoyage intro", async () => {
    const f = (async () => ({
      ok: true,
      json: async () => ({ query: { pages: { "1": { title: "Taichung", extract: "Taichung is a city in Taiwan." } } } }),
    })) as unknown as typeof fetch;
    expect(await cityGuide("Taichung", f)).toEqual({
      title: "Taichung",
      extract: "Taichung is a city in Taiwan.",
      url: "https://en.wikivoyage.org/wiki/Taichung",
    });
    const missing = (async () => ({ ok: true, json: async () => ({ query: { pages: { "-1": { title: "X", missing: "" } } } }) })) as unknown as typeof fetch;
    expect(await cityGuide("X", missing)).toBeNull();
  });
});

describe("places from Wikipedia", () => {
  it("keeps places to visit and drops stations, schools and offices", async () => {
    const { kindFromDescription, parseWikipedia, mergePlaces } = await import("./planner");
    expect(kindFromDescription("Museum in North, Taichung, Taiwan")).toBe("museums");
    expect(kindFromDescription("Temple in North District, Taichung, Taiwan")).toBe("temples");
    expect(kindFromDescription("Public market in Central, Taichung, Taiwan")).toBe("markets");
    expect(kindFromDescription("Botanical garden in North, Taichung, Taiwan")).toBe("parks");
    expect(kindFromDescription("Opera house in Taichung")).toBe("sights");
    expect(kindFromDescription("Metro station in Taichung, Taiwan")).toBeNull();
    expect(kindFromDescription("Railway station located in Taichung")).toBeNull();
    expect(kindFromDescription("Residential skyscraper in Xitun, Taichung, Taiwan")).toBeNull();
    expect(kindFromDescription("Hotel in Xitun, Taichung, Taiwan")).toBeNull();
    expect(kindFromDescription(undefined)).toBeNull();
    const json = {
      query: {
        pages: {
          "1": { pageid: 1, title: "National Museum of Natural Science", description: "Museum in North, Taichung, Taiwan", coordinates: [{ lat: 24.1575, lon: 120.666 }] },
          "2": { pageid: 2, title: "Taichung railway station", description: "Railway station located in Taichung", coordinates: [{ lat: 24.137, lon: 120.686 }] },
          "3": { pageid: 3, title: "Taichung Park", description: "Park in North, Taichung, Taiwan" },
          "4": { pageid: 4, title: "Taichung Confucian Temple", description: "Temple in North, Taichung, Taiwan", coordinates: [{ lat: 24.153, lon: 120.686 }] },
        },
      },
    };
    const wiki = parseWikipedia(json, BASE, ["museums", "sights"]);
    expect(wiki.map((p) => p.name)).toEqual(["National Museum of Natural Science"]);
    expect(wiki[0].wiki).toBe("https://en.wikipedia.org/wiki/National_Museum_of_Natural_Science");
    // The same museum from OpenStreetMap is kept once.
    const osm = [{ ...place("way/2", 24.1576, 120.6661), name: "National Museum of Natural Science", hours: "Tu-Su 09:00-17:00" }, place("node/9", 24.2, 120.7)];
    const merged = mergePlaces(wiki, osm);
    expect(merged.length).toBe(2);
    expect(merged[0].id).toBe("wiki/1");
    expect(merged[0].hours).toBe("Tu-Su 09:00-17:00");
  });
  it("still finds places when one source is down", async () => {
    const { findPlaces } = await import("./planner");
    const f = (async (url: string) => {
      if (url.includes("wikipedia"))
        return {
          ok: true,
          json: async () => ({ query: { pages: { "1": { pageid: 1, title: "A Museum", description: "Museum in X", coordinates: [{ lat: 24.15, lon: 120.67 }] } } } }),
        };
      return { ok: true, json: async () => Promise.reject(new Error("HTML")) };
    }) as unknown as typeof fetch;
    expect((await findPlaces(BASE, 5, ["museums"], f)).map((p) => p.name)).toEqual(["A Museum"]);
    const down = (async () => ({ ok: false, status: 502 })) as unknown as typeof fetch;
    await expect(findPlaces(BASE, 5, ["museums"], down)).rejects.toThrow(/Couldn't load places/);
  });
});
