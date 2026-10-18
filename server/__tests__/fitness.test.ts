import { describe, expect, it } from "vitest";
import { fitnessPoint, fitnessSummary, REF_HR } from "../../shared/fitness.ts";
import type { ResolvedWorkout } from "../../shared/types.ts";

/** A run/walk workout: walk 2 min, run 5 min at `kmh` with heart rate rising to `hr`, walk 2 min. */
function workout(id: string, date: string, kmh: number, hr: number, maxHr = 175): ResolvedWorkout {
  const t: number[] = [];
  const speeds: number[] = [];
  const rates: number[] = [];
  for (let s = 0; s < 540; s += 10) {
    const running = s >= 120 && s < 420;
    t.push(s);
    speeds.push(running ? kmh : 5.5);
    // Heart rate lags: it only reaches `hr` after the first 90 s of running.
    rates.push(running ? (s - 120 < 90 ? 130 : hr) : 125);
  }
  return {
    id,
    week: 1,
    index: 1,
    type: "",
    description: "",
    intensity: "",
    rule: "",
    status: "planned",
    weekStart: null,
    plannedDate: null,
    target: null,
    state: "done",
    matchedBy: "auto",
    log: {},
    activity: {
      id: 1,
      name: "",
      sportType: "Run",
      startLocal: `${date}T07:00:00`,
      distanceM: 1000,
      movingS: 540,
      elapsedS: 540,
      avgHr: hr,
      maxHr,
      segments: [
        { kind: "walk", start: 0, end: 120, distanceM: 180, avgHr: 125, maxHr: 130 },
        { kind: "run", start: 120, end: 420, distanceM: 600, avgHr: hr, maxHr: hr },
        { kind: "walk", start: 420, end: 540, distanceM: 180, avgHr: 125, maxHr: 130 },
      ],
      series: { t, kmh: speeds, hr: rates },
    },
  };
}

describe("fitnessPoint", () => {
  it("uses only settled running stretches", () => {
    const p = fitnessPoint(workout("w1-1", "2026-10-17", 7.5, 160))!;
    // 7.5 km/h at 160 bpm -> at 150 bpm 7.03 km/h -> 8:32 per km. The walk and the first 90 s are ignored.
    expect(p.efficiency).toBeCloseTo(7.5 / 160, 5);
    expect(Math.round(p.paceAtRef)).toBe(Math.round(3600 / ((7.5 / 160) * REF_HR)));
  });

  it("needs at least two minutes of settled running", () => {
    const w = workout("w1-1", "2026-10-17", 7.5, 160);
    w.activity!.segments = [{ kind: "run", start: 120, end: 300, distanceM: 300, avgHr: 160, maxHr: 160 }];
    expect(fitnessPoint(w)).toBeNull();
  });
});

describe("fitnessSummary", () => {
  it("waits for three runs before showing a trend or an estimate", () => {
    const s = fitnessSummary([workout("a", "2026-10-17", 7.5, 160), workout("b", "2026-10-20", 7.6, 160)]);
    expect(s.points).toHaveLength(2);
    expect(s.trendPerWeek).toBeNull();
    expect(s.estimate10k).toBeNull();
  });

  it("reports improvement as a falling pace and gives a 10 km range", () => {
    const s = fitnessSummary([
      workout("a", "2026-10-17", 7.4, 162),
      workout("b", "2026-10-24", 7.6, 160),
      workout("c", "2026-10-31", 7.8, 158),
    ]);
    expect(s.trendPerWeek!).toBeLessThan(0);
    const { low, high, raceHr } = s.estimate10k!;
    expect(raceHr).toBe(158); // 90% of 175
    expect(low).toBeLessThan(high);
    // About 1:20-1:30 for these numbers.
    expect(low / 60).toBeGreaterThan(75);
    expect(high / 60).toBeLessThan(95);
  });
});
