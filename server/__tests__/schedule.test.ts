import { describe, expect, it } from "vitest";
import type { Activity, Plan, Workout } from "../../shared/types.ts";
import { planStart, resolveSchedule } from "../schedule.ts";

const workout = (week: number, index: number, status: Workout["status"] = "planned"): Workout => ({
  id: `w${week}-${index}`,
  week,
  index,
  type: "",
  description: "",
  intensity: "",
  rule: "",
  status,
});

const plan: Plan = {
  name: "t",
  uploadedAt: "",
  weeks: [],
  tips: [],
  hrZone: null,
  workouts: [workout(1, 1), workout(1, 2, "optional"), workout(1, 3), workout(2, 1), workout(2, 2), workout(2, 3)],
};

const run = (id: number, startLocal: string): Activity => ({
  id,
  name: `run ${id}`,
  sportType: "Run",
  startLocal,
  distanceM: 5000,
  movingS: 1800,
  elapsedS: 1900,
  avgHr: 145,
  maxHr: 160,
});

// Race on Saturday 2026-11-14 with Sunday weeks: week 2 starts 2026-11-08, week 1 on 2026-11-01.
const settings = { raceDate: "2026-11-14", weekStartsOn: 0 as const };

describe("resolveSchedule", () => {
  it("counts weeks back from the race week", () => {
    expect(planStart(plan, settings)).toBe("2026-11-01");
    expect(planStart(plan, { ...settings, weekStartsOn: 1 })).toBe("2026-11-02");
  });

  it("fills workouts strictly in order, optional ones included", () => {
    // The real case: a run on the Saturday before week 1 and one on Monday of week 1.
    const r = resolveSchedule({
      plan,
      settings,
      logs: {},
      today: "2026-11-02",
      activities: [run(2, "2026-11-02T07:12:00"), run(1, "2026-10-31T19:03:00")],
    });
    const byId = Object.fromEntries(r.workouts.map((w) => [w.id, w]));
    expect(byId["w1-1"].activity?.id).toBe(1);
    expect(byId["w1-2"].activity?.id).toBe(2); // optional, but next in line
    expect(byId["w1-3"].state).toBe("current");
  });

  it("leaves the last workouts of a finished week missed when runs were fewer", () => {
    const r = resolveSchedule({
      plan,
      settings,
      logs: {},
      today: "2026-11-09",
      activities: [run(1, "2026-11-02T07:00:00"), run(2, "2026-11-05T07:00:00")],
    });
    const byId = Object.fromEntries(r.workouts.map((w) => [w.id, w]));
    expect([byId["w1-1"].activity?.id, byId["w1-2"].activity?.id]).toEqual([1, 2]);
    expect(byId["w1-3"].state).toBe("missed");
    expect(byId["w2-1"].state).toBe("current");
    expect(r.currentWeek).toBe(2);
  });

  it("honours pins, blocks and skips, and lists leftover runs", () => {
    const r = resolveSchedule({
      plan,
      settings,
      today: "2026-11-20",
      logs: { "w1-3": { activityId: 1 }, "w1-1": { activityId: null }, "w2-1": { skipped: true } },
      activities: [
        run(1, "2026-11-02T07:00:00"),
        run(2, "2026-11-03T07:00:00"),
        run(3, "2026-11-10T07:00:00"),
        run(4, "2026-11-11T07:00:00"),
        run(5, "2026-11-12T07:00:00"),
        run(9, "2026-10-01T07:00:00"),
      ],
    });
    const byId = Object.fromEntries(r.workouts.map((w) => [w.id, w]));
    expect(byId["w1-3"]).toMatchObject({ matchedBy: "manual", state: "done" });
    expect(byId["w1-1"].activity).toBeNull();
    expect(byId["w1-2"].activity?.id).toBe(2);
    expect(byId["w2-1"].state).toBe("skipped");
    expect(byId["w2-2"].activity?.id).toBe(3);
    expect(byId["w2-3"].activity?.id).toBe(4);
    // Run 5 has no workout left in its week; run 9 is before the plan and is ignored.
    expect(r.unmatched.map((a) => a.id)).toEqual([5]);
    expect(r.currentWeek).toBeNull();
  });

  it("ignores a watch started by mistake, so the real run that follows gets the slot", () => {
    const blip = { ...run(7, "2026-11-02T06:58:00"), distanceM: 110, movingS: 76 };
    const r = resolveSchedule({
      plan,
      settings,
      logs: {},
      today: "2026-11-03",
      activities: [blip, run(8, "2026-11-02T07:03:00")],
    });
    expect(r.workouts.find((w) => w.id === "w1-1")?.activity?.id).toBe(8);
    expect(r.unmatched).toEqual([]);
  });

  it("counts a run from the days just before week 1 as week 1", () => {
    const r = resolveSchedule({
      plan,
      settings,
      logs: {},
      today: "2026-11-01",
      // Saturday before week 1 (which starts Sunday 2026-11-01), and one far too early.
      activities: [run(1, "2026-10-31T19:03:00"), run(2, "2026-10-20T07:00:00")],
    });
    expect(r.workouts.find((w) => w.id === "w1-1")?.activity?.id).toBe(1);
    expect(r.unmatched).toEqual([]);
  });

  it("leaves everything unscheduled without a race date", () => {
    const r = resolveSchedule({
      plan,
      settings: { raceDate: null, weekStartsOn: 0 },
      logs: {},
      activities: [run(1, "2026-11-02T07:00:00")],
      today: "2026-11-02",
    });
    expect(r.workouts.every((w) => w.state === "unscheduled")).toBe(true);
  });
});
