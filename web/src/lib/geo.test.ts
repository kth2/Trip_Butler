import { describe, expect, it } from "vitest";
import { boundingBox, distanceKm, nearest } from "./geo";
import { staleAlertIds } from "./alerts";
import type { Alert } from "./types";

const KUL = { iata_code: "KUL", latitude: 2.7456, longitude: 101.71, airport_type: "large_airport" };
const SZB = { iata_code: "SZB", latitude: 3.1306, longitude: 101.549, airport_type: "medium_airport" };
const PEN = { iata_code: "PEN", latitude: 5.2971, longitude: 100.277, airport_type: "large_airport" };
const NONE = { iata_code: "XXX", latitude: null, longitude: null, airport_type: null };

describe("geo", () => {
  it("measures distance", () => {
    expect(Math.round(distanceKm(KUL.latitude, KUL.longitude, PEN.latitude, PEN.longitude))).toBeGreaterThan(300);
    expect(distanceKm(1, 1, 1, 1)).toBe(0);
  });
  it("finds the nearest airports from Kuala Lumpur city centre", () => {
    const got = nearest([PEN, KUL, SZB, NONE], 3.1478, 101.6953);
    expect(got.map((a) => a.iata_code)).toEqual(["SZB", "KUL"]);
    expect(got[0].km).toBeLessThan(20);
  });
  it("prefers a big airport when it is about as close", () => {
    // Halfway between: KUL is large, SZB medium.
    const got = nearest([SZB, KUL], 2.94, 101.63);
    expect(got[0].iata_code).toBe("KUL");
  });
  it("makes a box that holds the point", () => {
    const b = boundingBox(3, 101, 100);
    expect(b.minLat).toBeLessThan(3);
    expect(b.maxLon).toBeGreaterThan(101);
  });
});

describe("alerts", () => {
  const now = Date.parse("2026-12-18T00:00:00Z");
  const mk = (id: string, created: string, dismissed: string | null = null): Alert => ({
    id, watch_id: null, created_at: created, title: id, body: null, verify_url: null, price: null, dismissed_at: dismissed,
  });
  it("clears open alerts older than the setting", () => {
    const list = [mk("new", "2026-12-16T00:00:00Z"), mk("old", "2026-12-14T00:00:00Z"), mk("done", "2026-12-01T00:00:00Z", "2026-12-02T00:00:00Z")];
    expect(staleAlertIds(list, 3, now)).toEqual(["old"]);
    expect(staleAlertIds(list, 0, now)).toEqual([]);
  });
});
