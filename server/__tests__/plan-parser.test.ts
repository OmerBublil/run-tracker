import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parsePlan, planNameFromFile } from "../plan-parser.ts";

const fixture = readFileSync(join(import.meta.dirname, "../../fixtures/plan-10k.xlsx"));

describe("parsePlan", () => {
  it("reads all 57 workouts of the 10K plan in order", () => {
    const plan = parsePlan(fixture, "תוכנית_10קמ_טבלאות_תקינות_RTL.xlsx");
    expect(plan.workouts).toHaveLength(57);
    expect(plan.workouts[0]).toMatchObject({ id: "w1-1", week: 1, index: 1, status: "planned" });
    expect(plan.workouts[1].status).toBe("optional");
    expect(plan.workouts.at(-1)!.description).toContain("יום המרוץ");
  });

  it("reads weekly goals, notes, tips and the heart-rate zone", () => {
    const plan = parsePlan(fixture, "x.xlsx");
    expect(plan.weeks).toHaveLength(19);
    expect(plan.weeks[3].note).toBe("שבוע הקלה");
    expect(plan.tips.length).toBeGreaterThan(10);
    expect(plan.hrZone).toEqual({ min: 141, max: 152 });
  });
});

describe("planNameFromFile", () => {
  it("drops the extension and formatting words", () => {
    expect(planNameFromFile("תוכנית_10קמ_טבלאות_תקינות_RTL.xlsx")).toBe("תוכנית 10קמ");
  });
});
