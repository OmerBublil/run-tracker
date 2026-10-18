import { describe, expect, it } from "vitest";
import { buildHistogram, zoneSplit } from "../../shared/heart-rate.ts";

describe("buildHistogram", () => {
  it("credits each sample with the time since the previous one and skips pauses", () => {
    const time = [0, 5, 10, 100, 105];
    const hr = [130, 140, 150, 150, 160];
    // 0→5 at 140, 5→10 at 150, 10→100 is a pause, 100→105 at 160
    expect(buildHistogram(time, hr)).toEqual({ "140": 5, "150": 5, "160": 5 });
  });
});

describe("zoneSplit", () => {
  it("splits time below, inside and above the zone (bounds inclusive)", () => {
    const split = zoneSplit({ "130": 60, "141": 30, "152": 30, "160": 20 }, { min: 141, max: 152 });
    expect(split).toEqual({ below: 60, inZone: 60, above: 20, total: 140 });
  });

  it("returns null without data", () => {
    expect(zoneSplit({}, { min: 141, max: 152 })).toBeNull();
  });
});
