import { afterEach, describe, expect, it } from "vitest";
import { getawaysFrom, getawayTo, keptTrips, legLine, legShort, placeTrip, removeTrip, saleDate, tipsFor, transitFromGuide, tripDays, tripNotices, withGetaways } from "./getaways";
import { plainText } from "./guidebook";
import { setLang } from "./i18n";
import { arrangeDays, datesBetween, isDayTrip, isStayTrip, rearrangeKeeping, type Place, type PlanDay } from "./planner";

const CHENGDU = { lat: 30.6586, lon: 104.0647 };
const DATES = datesBetween("2027-03-22", "2027-03-28");
const city = (id: string, lat: number, lon: number, score = 6): Place => ({ id, name: id, kind: "sights", lat, lon, dist_km: 2, score });
const CITY = Array.from({ length: 24 }, (_, i) => city(`c${i}`, 30.65 + (i % 5) * 0.01, 104.05 + (i % 7) * 0.01));
const all = withGetaways(CITY, CHENGDU);
const jzg = all.find((p) => p.route === "jiuzhaigou")!;
const nameOf = (x: { name: string }) => x.name;

afterEach(() => setLang("en"));

describe("trips by train", () => {
  it("knows the trips around Chengdu and none around an unchecked city", () => {
    expect(getawaysFrom(CHENGDU).map((g) => g.id)).toEqual(expect.arrayContaining(["sanxingdui", "leshan", "jiuzhaigou", "chongqing"]));
    expect(getawaysFrom({ lat: 24.15, lon: 120.67 })).toEqual([]);
    expect(withGetaways(CITY, { lat: 24.15, lon: 120.67 })).toEqual(CITY);
  });
  it("adds missing trips once and marks the guide's own entries", () => {
    const sxd: Place = { ...city("wv/Chengdu/1", 31.0043, 104.2149), name: "Sanxingdui", dist_km: 41 };
    const once = withGetaways([sxd], CHENGDU);
    expect(once.find((p) => p.id === sxd.id)).toMatchObject({ route: "sanxingdui", trip: "day" });
    expect(once.some((p) => p.id === "ga/sanxingdui")).toBe(false);
    expect(withGetaways(once, CHENGDU)).toEqual(once);
  });
  it("stops places that need a night from being day trips, unless you added them", () => {
    const sgn: Place = { ...city("wvgo/Siguniangshan", 31.05, 102.85), dist_km: 125, trip: "day" };
    const got = withGetaways([sgn], CHENGDU).find((p) => p.id === sgn.id)!;
    expect(isDayTrip(got)).toBe(false);
    expect(isStayTrip(got)).toBe(true);
    expect(isDayTrip(withGetaways([{ ...sgn, own: true }], CHENGDU).find((p) => p.id === sgn.id)!)).toBe(true);
  });
  it("arranges day trips but never a trip with a night away", () => {
    const items = arrangeDays(CHENGDU, all, DATES, 4).flatMap((d) => d.items);
    expect(items.some((i) => i.slot === "day" && i.id.startsWith("ga/"))).toBe(true);
    const stays = all.filter(isStayTrip).map((p) => p.id);
    expect(items.some((i) => stays.includes(i.id))).toBe(false);
  });
  it("writes the line in the chosen language", () => {
    const g = getawayTo({ lat: 29.55, lon: 103.77 }, CHENGDU)!;
    expect(legLine(g.leg)).toBe("High-speed train · Chengdu East (成都东站) → Leshan (乐山站) · 41–80 min · ¥43–54 one way");
    expect(legShort(getawayTo(jzg, CHENGDU)!.leg)).toBe("High-speed train · 1.6–2.5 hours · ¥128–148");
    setLang("zh-Hans");
    expect(legLine(g.leg)).toBe("高铁 · 成都东站 → 乐山站 · 41–80 分钟 · 单程 ¥43–54");
  });
  it("gives season tips only in season", () => {
    const g = getawayTo(jzg, CHENGDU)!;
    const has = (d: string) => tipsFor(g, d).some((x) => x.startsWith("Low season"));
    expect(has("2027-03-24")).toBe(true);
    expect(has("2027-07-24")).toBe(false);
    expect(saleDate("2027-03-24")).toBe("2027-03-10");
  });
});

describe("trips with a night away", () => {
  const start: PlanDay[] = arrangeDays(CHENGDU, all, DATES, 4);
  const of = tripDays(jzg, getawayTo(jzg, CHENGDU));
  const placed = placeTrip(start, 2, jzg, of);
  const daysOf = (d: PlanDay[]) => d.map((x, i) => (x.items.some((it) => it.stay?.id === jzg.id) ? i : -1)).filter((i) => i >= 0);

  it("fills its days and leaves the others", () => {
    expect(of).toBe(3);
    expect(daysOf(placed)).toEqual([2, 3, 4]);
    expect(placed[3].items).toHaveLength(1);
    expect(placed[3].items[0]).toMatchObject({ stay: { n: 2, of: 3 }, slot: "day" });
    expect(placed[0]).toEqual(start[0]);
    expect(placeTrip(start, 5, jzg, of)).toBe(start);
  });
  it("moves, makes way for another trip whole, and goes out whole", () => {
    expect(daysOf(placeTrip(placed, 3, jzg, of))).toEqual([3, 4, 5]);
    const cq = all.find((p) => p.route === "chongqing")!;
    const other = placeTrip(placed, 4, cq, 2);
    expect(daysOf(other)).toEqual([]);
    expect(other[4].items[0].id).toBe(cq.id);
    expect(daysOf(removeTrip(placed, jzg.id))).toEqual([]);
  });
  it("says what changes", () => {
    const mid = tripNotices(start, 2, jzg, 3, nameOf).join(" ");
    expect(mid).toContain("Replaces: ");
    expect(mid).toContain("2 nights");
    expect(mid).not.toContain("departure");
    expect(tripNotices(start, 4, jzg, 3, nameOf).join(" ")).toContain("departure day");
    expect(tripNotices(start, 0, jzg, 3, nameOf).join(" ")).toContain("arrival day");
    expect(tripNotices(placed, 3, jzg, 3, nameOf).join(" ")).not.toContain("Jiuzhaigou");
  });
  it("stays when the days are arranged again, and goes when its dates do", () => {
    const again = rearrangeKeeping(CHENGDU, all, { places: all, days: placed }, DATES, 4, undefined, "nature");
    expect(daysOf(again.days)).toEqual([2, 3, 4]);
    expect(again.days.map((d) => d.date)).toEqual(DATES);
    expect(again.days[1].items.length).toBeGreaterThan(0);
    expect(keptTrips(placed, DATES.slice(0, 4)).size).toBe(0);
  });
});

describe("getting there from the guide", () => {
  const page = `==Understand==\nText.\n==Get in==\n===By plane===\nNo airport.\n===By train===\n[[File:x.jpg|thumb|Station in Kyoto]]\nThe station is close to the park and easy to find. From [[Kyoto]] Station, the '''JR Nara Line''' takes 45 minutes.\n===By bus===\nNight buses run from Tokyo every evening.\n==See==\n===By train===\nnot this`;
  it("prefers the sentence that names your city", () => {
    expect(transitFromGuide(page, "Kyoto", plainText)).toEqual({ modes: ["train", "bus"], text: "From Kyoto Station, the JR Nara Line takes 45 minutes." });
  });
  it("tells high-speed trains apart and says nothing without a section", () => {
    expect(transitFromGuide("==Get in==\n===By train===\nHigh-speed trains leave Hangzhou every half hour.", "Hangzhou", plainText)?.modes).toEqual(["hsr"]);
    expect(transitFromGuide("==Get in==\nBy road only.", "Kyoto", plainText)).toBeNull();
    expect(transitFromGuide("==Get in==\n===By train===\nThere is no train station on this island.", "Kyoto", plainText)).toBeNull();
  });
});
