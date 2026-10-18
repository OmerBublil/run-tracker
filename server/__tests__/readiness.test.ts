import { describe, expect, it } from "vitest";
import { assessReadiness, looseNumber, sleepHours, type ReadinessEntry } from "../../shared/readiness.ts";

const day = (date: string, hrv: number | null, restingHr: number | null, sleep: number | null): ReadinessEntry => ({
  date,
  hrv,
  restingHr,
  sleepHours: sleep,
});

const history = [
  day("2026-10-10", 50, 56, 7.5),
  day("2026-10-11", 52, 55, 7),
  day("2026-10-12", 48, 57, 8),
  day("2026-10-13", 51, 56, 7.2),
];

describe("readiness input parsing", () => {
  it("reads numbers with or without units", () => {
    expect(looseNumber(45)).toBe(45);
    expect(looseNumber("45 ms")).toBe(45);
    expect(looseNumber("52,5")).toBe(52.5);
    expect(looseNumber("n/a")).toBeNull();
  });

  it("tells hours, minutes and seconds of sleep apart by size", () => {
    expect(sleepHours(7.5)).toBe(7.5);
    expect(sleepHours("450")).toBe(7.5);
    expect(sleepHours(27000)).toBe(7.5);
    expect(sleepHours(0)).toBeNull();
  });
});

describe("assessReadiness", () => {
  it("is good when today looks like the baseline", () => {
    const r = assessReadiness([...history, day("2026-10-14", 50, 56, 7)], "2026-10-14")!;
    expect(r.level).toBe("good");
    expect(r.baseline).toEqual({ hrv: 50.5, restingHr: 56, days: 4 });
  });

  it("suggests an easy day when HRV drops and resting heart rate rises", () => {
    const r = assessReadiness([...history, day("2026-10-14", 38, 63, 7)], "2026-10-14")!;
    expect(r.level).toBe("easy");
    expect(r.reasons).toEqual(["HRV נמוך ב-25% מהרגיל שלך", "דופק במנוחה גבוה ב-7 מהרגיל"]);
  });

  it("flags short sleep even before a baseline exists", () => {
    const r = assessReadiness([day("2026-10-14", 40, 60, 5.2)], "2026-10-14")!;
    expect(r.baseline.hrv).toBeNull();
    expect(r).toMatchObject({ level: "watch", reasons: ["רק 5.2 שעות שינה"] });
  });

  it("returns nothing when today's data has not arrived", () => {
    expect(assessReadiness(history, "2026-10-14")).toBeNull();
  });
});
