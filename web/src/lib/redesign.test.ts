import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "./i18n";
import zhHans from "../i18n/zh-Hans.json";
import { articlePhoto, articlePhotos, BUNDLED, bundledPhoto, isRealPhoto, photoFromSummary, wikiTitle } from "./photos";
import { countdown, greeting } from "./trip";
import { monthChoices } from "./watchForm";

const files = Object.keys(import.meta.glob("../../public/photos/*.webp", { query: "?url" }));

afterEach(() => setLang("en"));

const summary = (file: string, width = 3000) => ({
  title: "Osaka Castle",
  type: "standard",
  thumbnail: { source: `https://thumb.wikimedia.org/a/ab/${file}/330px-${file}?utm=1`, width: 330, height: 220 },
  originalimage: { source: `https://upload.wikimedia.org/a/ab/${file}`, width, height: 2000 },
  content_urls: { mobile: { page: "https://en.m.wikipedia.org/wiki/Osaka_Castle" } },
});

describe("photos that come with the app", () => {
  it("are all there, credited, and claim each airport once", () => {
    for (const b of BUNDLED) {
      expect(files, b.id).toContain(`../../public/photos/${b.id}.webp`);
      expect(b.by && b.licence && b.page.startsWith("https://commons.wikimedia.org/wiki/File:"), b.id).toBeTruthy();
    }
    const codes = BUNDLED.flatMap((b) => b.codes);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it("are found by airport or city name, and never guessed", () => {
    expect(bundledPhoto({ code: "KIX" })?.place).toBe("Osaka Castle");
    expect(bundledPhoto({ city: "taipei city" })?.src).toContain("taipei.webp");
    expect(bundledPhoto({ code: "XXX", city: "Nowhere" })).toBeNull();
    expect(bundledPhoto({})).toBeNull();
  });
});

it("every bundled photo has a Chinese caption", () => {
  expect(BUNDLED.map((b) => b.place).filter((p) => !(p in zhHans))).toEqual([]);
});

describe("photos from Wikipedia", () => {
  it("take the lead photo at a phone-sized width", () => {
    const p = photoFromSummary(summary("Castle.jpg"));
    expect(p?.src).toContain("/960px-Castle.jpg");
    expect(p?.small).toContain("/330px-Castle.jpg");
    // Never ask for more pixels than the original has.
    expect(photoFromSummary(summary("Castle.jpg", 700))?.src).toContain("/330px-");
  });

  it("skip maps, flags, logos and collages", () => {
    for (const f of ["Taipei_montage.jpg", "Flag_of_Japan.svg", "Taipei_101_logo.svg", "Osaka_location_map.png", "Collage_of_Seoul.jpg"]) {
      expect(isRealPhoto(`https://upload.wikimedia.org/a/ab/${f}`), f).toBe(false);
    }
    expect(isRealPhoto("https://upload.wikimedia.org/a/ab/Mapo_Bridge.jpg")).toBe(true);
    expect(photoFromSummary({ title: "Nothing" })).toBeNull();
  });

  it("read article titles from links", () => {
    expect(wikiTitle("https://en.wikipedia.org/wiki/Kinkaku-ji")).toBe("Kinkaku-ji");
    expect(wikiTitle("https://en.wikipedia.org/wiki/S%C3%A9oul_Tower#x")).toBe("Séoul Tower");
    expect(wikiTitle("https://en.wikivoyage.org/wiki/Osaka")).toBeNull();
    expect(wikiTitle(null)).toBeNull();
  });

  it("are looked up once, but a failed lookup is tried again", async () => {
    let calls = 0;
    const busy = (async () => (calls++, { ok: false, status: 429 })) as unknown as typeof fetch;
    expect(await articlePhoto("A", busy)).toBeNull();
    const ok = (async () => (calls++, { ok: true, status: 200, json: async () => summary("A.jpg") })) as unknown as typeof fetch;
    expect((await articlePhoto("A", ok))?.src).toContain("A.jpg");
    await articlePhoto("A", ok);
    expect(calls).toBe(2);
    const seen: string[] = [];
    await articlePhotos(["A", "B", "B", "C"], (t) => seen.push(t), ok);
    expect(seen.sort()).toEqual(["A", "B", "C"]);
  });
});

describe("words that depend on the day", () => {
  it("count down to a booked trip", () => {
    const now = new Date(2026, 11, 22, 23, 30);
    expect(countdown("2026-12-22", now)).toBe("Today!");
    expect(countdown("2026-12-23", now)).toBe("Tomorrow");
    expect(countdown("2027-01-11", now)).toBe("20 days to go");
    expect(countdown("2026-12-21", now)).toBeNull();
    expect(countdown(null, now)).toBeNull();
    setLang("zh-Hans");
    expect(countdown("2027-01-11", now)).toBe("还有 20 天出发");
  });

  it("greet by the clock", () => {
    expect(greeting(new Date(2026, 1, 1, 8))).toBe("Good morning");
    expect(greeting(new Date(2026, 1, 1, 20))).toBe("Good evening");
  });

  it("offer the next months as departure windows", () => {
    const m = monthChoices(3, new Date(2026, 11, 22));
    expect(m.map((x) => [x.from, x.to, x.month])).toEqual([
      ["2026-12-23", "2026-12-31", 12],
      ["2027-01-01", "2027-01-31", 1],
      ["2027-02-01", "2027-02-28", 2],
    ]);
    // Too little of this month left to be worth offering.
    expect(monthChoices(1, new Date(2026, 11, 29))[0].from).toBe("2027-01-01");
  });
});
