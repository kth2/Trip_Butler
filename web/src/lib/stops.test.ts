import { describe, expect, it } from "vitest";
import { stopChoices, tradeOff } from "./stops";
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
