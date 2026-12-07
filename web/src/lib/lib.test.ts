import { airlineName, searchAirlines } from "./airlines";
import { describe, expect, it } from "vitest";
import { buildChart } from "./chart";
import { normalizeUrl } from "./supabase";
import { ago, day, money, nightsBetween, tripDates } from "./format";
import { formFromWatch, rowFromForm, validate } from "./watchForm";

describe("format", () => {
  it("shows ringgit", () => {
    expect(money(1234.6)).toBe("RM1,235");
    expect(money(null)).toBe("–");
    expect(money(50, "USD")).toBe("USD 50");
  });
  it("formats calendar dates without timezone shifts", () => {
    expect(day("2027-03-10")).toBe("10 Mar 2027");
    expect(tripDates("2027-03-10", "2027-03-15")).toBe("10 Mar – 15 Mar 2027");
    expect(nightsBetween("2027-03-28", "2027-04-02")).toBe(5);
  });
  it("says how long ago", () => {
    const now = new Date("2026-12-02T12:00:00Z");
    expect(ago("2026-12-02T11:30:00Z", now)).toBe("30 min ago");
    expect(ago(null, now)).toBe("never");
  });
});

describe("chart", () => {
  it("puts the cheapest day lowest and spans the width", () => {
    const g = buildChart([500, 400, 600], 320, 100, 10);
    expect(g.points[0].x).toBe(10);
    expect(g.points[2].x).toBe(310);
    expect(g.points[2].y).toBeLessThan(g.points[1].y); // higher price = higher on screen
    expect(g.points[1].y).toBe(90);
    expect(g.path.startsWith("M10.0,")).toBe(true);
  });
  it("includes the budget line in the scale", () => {
    const g = buildChart([500, 600], 320, 100, 10, 300);
    expect(g.yMin).toBe(300);
    expect(g.budgetY).toBe(90);
  });
  it("handles empty and flat data", () => {
    expect(buildChart([], 320, 100).path).toBe("");
    expect(buildChart([5, 5], 320, 100).points[0].y).toBe(50);
  });
});

describe("watch form", () => {
  it("blank fields become null so they follow defaults", () => {
    const f = { ...formFromWatch(), destination: "BKK" };
    expect(validate(f)).toBeNull();
    const row = rowFromForm(f);
    expect(row.origins).toBeNull();
    expect(row.adults).toBeNull();
    expect(row.check_interval_hours).toBeNull();
    expect(row.budget_myr).toBeNull();
    expect(row.trip_type).toBe("round_trip");
  });
  it("keeps what was set", () => {
    const f = { ...formFromWatch(), destination: "NRT", origins: ["KUL", "PEN"], adults: "2", nights_min: "5", budget_myr: "3500", check_interval_hours: "6" };
    const row = rowFromForm(f);
    expect(row).toMatchObject({ origins: ["KUL", "PEN"], adults: 2, trip_nights_min: 5, trip_nights_max: 5, budget_myr: 3500, check_interval_hours: 6 });
  });
  it("catches mistakes", () => {
    const base = { ...formFromWatch(), destination: "NRT" };
    expect(validate({ ...base, destination: "" })).toMatch(/destination/);
    expect(validate({ ...base, origins: ["NRT"] })).toMatch(/can't be one/);
    expect(validate({ ...base, depart_from: "2027-03-10" })).toMatch(/both/);
    expect(validate({ ...base, depart_from: "2027-03-10", depart_to: "2027-03-01" })).toMatch(/before/);
    expect(validate({ ...base, nights_min: "7", nights_max: "3" })).toMatch(/longer/);
    expect(validate({ ...base, check_interval_hours: "2" })).toMatch(/6 hours/);
  });
  it("one way drops trip length", () => {
    const row = rowFromForm({ ...formFromWatch(), destination: "BKK", trip_type: "one_way", nights_min: "5" });
    expect(row.trip_nights_min).toBeNull();
  });
});

describe("supabase url", () => {
  it("strips suffixes people copy by accident", () => {
    for (const u of ["https://x.supabase.co", "https://x.supabase.co/", " https://x.supabase.co/rest/v1/ ", "https://x.supabase.co/auth/v1"])
      expect(normalizeUrl(u)).toBe("https://x.supabase.co");
  });
});

import { rankDestinations, watchFromResult } from "./explore";
import type { ExploreResult } from "./types";

const row = (o: Partial<ExploreResult>): ExploreResult => ({
  id: 1, request_id: "r", origin: "KUL", destination_airport: "BKK", destination_name: "Bangkok", country: "Thailand",
  depart_date: "2027-03-10", return_date: "2027-03-15", price: 500, currency: "MYR", airline: null, stops: 0,
  duration_minutes: null, image_url: null, confirmed_observation_id: null, confirmed_price: null, confirmed_at: null,
  confirm_error: null, ...o,
});

describe("explore ranking", () => {
  it("one row per destination, confirmed fare wins, sorted, budget filtered", () => {
    const rows = [
      row({ id: 1, price: 400 }),
      row({ id: 2, price: 450, confirmed_price: 470 }),
      row({ id: 3, destination_airport: "TPE", destination_name: "Taipei", price: 900 }),
      row({ id: 4, destination_airport: "NRT", destination_name: "Tokyo", price: 2500 }),
      row({ id: 5, destination_airport: "HKT", destination_name: "Phuket", price: null }),
    ];
    const { within, over } = rankDestinations(rows, 1000);
    expect(within.map((d) => d.key)).toEqual(["BKK", "TPE"]);
    expect(within[0]).toMatchObject({ price: 470, confirmed: true, options: 2 });
    expect(over).toBe(1);
    expect(rankDestinations(rows, null).within).toHaveLength(3);
  });

  it("prefills a watch around the found dates", () => {
    const w = watchFromResult(row({ depart_date: "2099-03-10", return_date: "2099-03-15" }));
    expect(w).toMatchObject({ destination: "BKK", origins: ["KUL"], depart_from: "2099-03-03", depart_to: "2099-03-17", trip_nights_min: 5 });
  });
});

describe("airlines", () => {
  it("finds airlines by name or code, common ones first", () => {
    const found = searchAirlines("airasia");
    expect(found[0]).toBe("AK");
    expect(found).toEqual(expect.arrayContaining(["D7", "FD"]));
    expect(searchAirlines("MH")[0]).toBe("MH");
    expect(airlineName("OD")).toBe("Batik Air Malaysia");
  });

  it("a route follows Settings until it chooses its own airlines", () => {
    const base = { ...formFromWatch(), destination: "BKK" };
    expect(rowFromForm(base)).toMatchObject({ airlines_only: null, airlines_blocked: null });
    const own = rowFromForm({ ...base, airlines_custom: true, airlines_blocked: ["AK"] });
    expect(own).toMatchObject({ airlines_only: [], airlines_blocked: ["AK"] });
    expect(formFromWatch({ airlines_blocked: [] }).airlines_custom).toBe(true);
  });
});
