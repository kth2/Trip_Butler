import { describe, expect, it } from "vitest";
import { arrangeDays, type Place } from "./planner";
import { addDays, capacityFromWindows, dayWindows, planDatesFromFlight, stayFromFlight } from "./stay";

const R = { stay_checkin_hour: 15, stay_checkout_hour: 12, stay_night_before_hour: 6, airport_buffer_minutes: 180, arrival_transfer_minutes: 90, plan_day_start_hour: 9, plan_day_end_hour: 20 };
const f = (arrive: string | null, ret: string | null) => ({ depart_date: "2027-03-10", return_date: "2027-03-14", arrive_time: arrive, return_depart_time: ret });

describe("hotel dates from the flight (same rules as the collector)", () => {
  it("daytime flights", () => {
    const s = stayFromFlight(f("2027-03-10T13:20:00", "2027-03-14T14:05:00"), R)!;
    expect([s.checkin, s.checkout]).toEqual(["2027-03-10", "2027-03-14"]);
    expect(s.notes[0]).toBe("You land Wed 10 Mar at 13:20.");
  });
  it("early landing books the night before, unless switched off", () => {
    expect(stayFromFlight(f("2027-03-11T05:40:00", null), R)!.checkin).toBe("2027-03-10");
    const off = stayFromFlight(f("2027-03-11T05:40:00", null), { ...R, stay_night_before_hour: 0 })!;
    expect(off.checkin).toBe("2027-03-11");
    expect(off.notes[0]).toContain("about 8 hours before the usual 15:00 check-in");
  });
  it("a flight home after midnight checks out the day before", () => {
    const s = stayFromFlight(f("2027-03-10T13:20:00", "2027-03-15T01:30:00"), R)!;
    expect(s.checkout).toBe("2027-03-14");
    expect(s.notes[1]).toContain("evening before");
  });
  it("an evening flight home suggests a late check-out", () => {
    expect(stayFromFlight(f("2027-03-10T13:20:00", "2027-03-14T21:30:00"), R)!.notes[1]).toContain("late check-out");
  });
  it("without times uses the dates; nothing without a date", () => {
    expect(stayFromFlight(f(null, null), R)).toMatchObject({ checkin: "2027-03-10", checkout: "2027-03-14" });
    expect(stayFromFlight({}, R)).toBeNull();
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
  });
});

describe("day plans around the flights", () => {
  const dates = ["2027-03-10", "2027-03-11", "2027-03-12", "2027-03-13", "2027-03-14"];
  it("runs from landing day to the day you leave for the airport", () => {
    expect(planDatesFromFlight(f("2027-03-11T05:40:00", "2027-03-15T01:30:00"), R)).toEqual({ start: "2027-03-11", end: "2027-03-14" });
  });
  it("gives the arrival and departure days only the free hours", () => {
    const w = dayWindows(dates, f("2027-03-10T13:20:00", "2027-03-14T14:05:00"), R);
    expect(w[0]).toEqual({ hours: 5.2, note: "Land 13:20" });
    expect(w[2]).toEqual({ hours: 11, note: null });
    expect(w[4].hours).toBe(2.1);
    expect(w[4].note).toBe("Leave for the airport by 11:05 (flight 14:05)");
    expect(capacityFromWindows(w, 4, R)).toEqual([2, 4, 4, 4, 1]);
    const late = dayWindows(dates, f("2027-03-10T22:50:00", "2027-03-15T01:30:00"), R);
    expect(late[0].hours).toBe(0);
    expect(late[4].note).toBe("Leave for the airport by 22:30 (flight 01:30 after midnight)");
    expect(late[4].hours).toBe(11);
  });
  it("arranges places into those capacities", () => {
    const base = { lat: 24.15, lon: 120.66 };
    const places: Place[] = Array.from({ length: 20 }, (_, i) => ({ id: `p${i}`, name: `p${i}`, kind: "sights", lat: 24.15 + Math.sin(i) * 0.02, lon: 120.66 + Math.cos(i) * 0.02, dist_km: 2, score: 1 }));
    const days = arrangeDays(base, places, dates, 4, [0, 4, 4, 4, 1]);
    expect(days.map((d) => d.items.length)).toEqual([0, 4, 4, 4, 1]);
  });
});
