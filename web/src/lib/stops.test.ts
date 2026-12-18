import { describe, expect, it } from "vitest";
import { fareStopsText, groupFares, stopChoices, tradeOff } from "./stops";
import type { BestByStops } from "./types";

const row = (leg_stops: number, price: number, duration_minutes: number | null): BestByStops =>
  ({ watch_id: "w", leg_stops, price, duration_minutes, currency: "MYR" }) as BestByStops;

describe("stop choices", () => {
  it("marks the cheapest and the fastest, fewest stops first", () => {
    const c = stopChoices([row(1, 410, 655), row(0, 520, 390)]);
    expect(c.map((x) => [x.label, x.cheapest, x.fastest])).toEqual([
      ["Direct", false, true],
      ["1 stop", true, false],
    ]);
    expect(tradeOff(c)).toBe("Direct costs RM110 more and saves 4h 25m.");
  });
  it("says when direct is also the cheapest, and hides a single choice", () => {
    expect(tradeOff(stopChoices([row(0, 300, 120), row(1, 350, 400)]))).toBe("Direct is also the cheapest.");
    expect(stopChoices([row(1, 300, 400)])).toEqual([]);
  });
  it("groups two or more stops", () => {
    const c = stopChoices([row(2, 900, 1500), row(1, 950, 1100)]);
    expect(c.map((x) => x.label)).toEqual(["1 stop", "2+ stops"]);
    expect(tradeOff(c)).toBe("1 stop costs RM50 more and saves 6h 40m.");
  });
});

describe("fares by kind", () => {
  it("keeps direct fares even when many 1-stop fares are cheaper", () => {
    const f = (price: number, stops: number, out?: number, back?: number) => ({ price, stops, out_stops: out ?? null, back_stops: back ?? null });
    const fares = [f(300, 2, 1, 1), f(310, 1), f(320, 1), f(330, 1), f(900, 0, 0, 0), f(1200, 3, 2, 1)];
    const g = groupFares(fares, 3);
    expect(g.map((x) => [x.label, x.fares.map((y) => y.price), x.more])).toEqual([
      ["Direct", [900], 0],
      ["1 stop", [300, 310, 320], 1],
      ["2+ stops", [1200], 0],
    ]);
  });
});

describe("fare list", () => {
  const f = (price: number, flights: string[], out: number, back: number) =>
    ({ price, stops: out + back, out_stops: String(out), back_stops: String(back), depart_date: "2027-04-01", return_date: "2027-04-07", flight_numbers: flights });
  it("shows a repeated itinerary once and an empty Direct group", () => {
    const g = groupFares([f(2450, ["CZ1", "CZ2"], 1, 1), f(2450, ["CZ1", "CZ2"], 1, 1), f(2450, ["CZ1", "CZ3"], 1, 1)], 3, [0, 1]);
    expect(g.map((x) => [x.label, x.fares.length])).toEqual([["Direct", 0], ["1 stop", 2]]);
  });
  it("says stops per direction", () => {
    expect(fareStopsText(f(1, [], 1, 1))).toBe("1 stop each way");
    expect(fareStopsText(f(1, [], 1, 0))).toBe("1 stop out, direct back");
    expect(fareStopsText(f(1, [], 0, 0))).toBe("Direct both ways");
    expect(fareStopsText({ price: 1, stops: 2 })).toBe("2 stops");
  });
});
