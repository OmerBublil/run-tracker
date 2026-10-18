import { describe, expect, it } from "vitest";
import type { ResolvedWorkout } from "../../shared/types.ts";
import { DEFAULT_PACE, weeklyVolume } from "../../shared/volume.ts";

const w = (
  week: number,
  target: ResolvedWorkout["target"],
  done: { km: number; min: number } | null,
  status: ResolvedWorkout["status"] = "planned",
): ResolvedWorkout => ({
  id: `w${week}-${Math.random()}`,
  week,
  index: 1,
  type: "",
  description: "",
  intensity: "",
  rule: "",
  status,
  weekStart: null,
  plannedDate: null,
  target,
  state: done ? "done" : "upcoming",
  activity: null,
  matchedBy: done ? "logged" : null,
  log: done ? { manual: { date: "2026-10-01", distanceKm: done.km, minutes: done.min, avgHr: null, maxHr: null } } : {},
});

describe("weeklyVolume", () => {
  it("uses the default pace before any run is done", () => {
    const { weeks, pace } = weeklyVolume([w(1, { km: 4, minutes: 10 }, null), w(1, { km: null, minutes: 30 }, null)]);
    expect(pace).toBe(DEFAULT_PACE);
    expect(weeks).toEqual([{ week: 1, plannedMin: 74, doneMin: 0, doneKm: 0, runs: 0 }]);
  });

  it("converts distance targets with your median pace and leaves optional workouts out of the plan", () => {
    const { weeks, pace } = weeklyVolume([
      w(1, { km: null, minutes: 35 }, { km: 4, min: 36 }),
      w(1, { km: null, minutes: 35 }, { km: 3, min: 30 }, "optional"),
      w(2, { km: 5, minutes: 10 }, null),
    ]);
    expect(pace).toBe(9.5);
    expect(weeks[0]).toEqual({ week: 1, plannedMin: 35, doneMin: 66, doneKm: 7, runs: 2 });
    expect(weeks[1].plannedMin).toBe(Math.round(10 + 5 * 9.5));
  });
});
