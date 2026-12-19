import { describe, expect, it } from "vitest";
import { progressView } from "./progress";

const T0 = Date.parse("2026-12-19T00:00:00Z");
const at = (s: number) => new Date(T0 + s * 1000).toISOString();

describe("progressView", () => {
  it("creeps through start-up, then says it is slow", () => {
    const v = progressView(null, at(0), T0 + 30_000);
    expect(v.label).toBe("Starting the search");
    expect(v.percent).toBeGreaterThan(5);
    expect(v.percent).toBeLessThan(15);
    expect(v.elapsed).toBe("0:30");
    const slow = progressView(null, at(0), T0 + 400_000);
    expect(slow.slow).toBe(true);
    expect(slow.left).toBeNull();
  });

  it("says how many routes are ahead", () => {
    expect(progressView({ stage: "queued", ahead: 2 }, at(0), T0).label).toBe("Waiting for 2 other routes to finish");
    expect(progressView({ stage: "queued", ahead: 0 }, at(0), T0).label).toBe("About to search");
  });

  it("estimates time left from the dates already searched", () => {
    // 2 of 6 dates took 20 s, so 4 more take about 40 s.
    const v = progressView({ stage: "searching", done: 2, total: 6, started: at(60) }, at(0), T0 + 80_000);
    expect(v.label).toBe("Searching dates: 2 of 6 done");
    expect(v.left).toBe("about 45s left");
    expect(v.percent).toBeGreaterThan(40);
    expect(v.percent).toBeLessThan(50);
    expect(v.elapsed).toBe("1:20");
  });

  it("ends with saving", () => {
    const v = progressView({ stage: "saving", done: 6, total: 6 }, at(0), T0);
    expect(v.label).toBe("Saving prices");
    expect(v.percent).toBe(97);
  });
});
