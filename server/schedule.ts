import {
  DEFAULT_RUN_DAYS,
  EARLY_START_DAYS,
  type Activity,
  type Plan,
  type ResolvedState,
  type ResolvedWorkout,
  type Settings,
  type WorkoutLog,
} from "../shared/types.ts";
import { targetOf } from "../shared/targets.ts";
import { addDays, startOfWeek } from "./dates.ts";

export interface ScheduleInput {
  plan: Plan;
  settings: Settings;
  activities: Activity[];
  logs: Record<string, WorkoutLog>;
  today: string;
}

export interface ScheduleResult {
  workouts: ResolvedWorkout[];
  unmatched: Activity[];
  currentWeek: number | null;
}

/** The day of run `index` (1-based) in the week starting `weekStart`. */
export function plannedDay(weekStart: string, index: number, settings: Settings): string {
  const days = settings.runDays?.length ? settings.runDays : DEFAULT_RUN_DAYS;
  const offsets = days.map((d) => (d - settings.weekStartsOn + 7) % 7).sort((a, b) => a - b);
  return addDays(weekStart, offsets[(index - 1) % offsets.length]);
}

/** Week 1's first day, counted back from the week the race falls in (the plan's last week). */
export function planStart(plan: Plan, settings: Settings): string | null {
  if (!settings.raceDate) return null;
  const lastWeek = Math.max(...plan.workouts.map((w) => w.week));
  return addDays(startOfWeek(settings.raceDate, settings.weekStartsOn), -(lastWeek - 1) * 7);
}

const day = (a: Activity) => a.startLocal.slice(0, 10);

/**
 * A watch started by mistake (a few dozen metres, a minute or two). Left out of matching and of the
 * extra-runs list, so it cannot take the slot of the real run that follows.
 */
export const isAccidental = (a: Activity) => a.distanceM < 500 || a.movingS < 240;

/**
 * Pairs runs with workouts. Pins win; then, per week, the week's remaining runs fill the
 * week's remaining workouts in order. With fewer runs than workouts, optional workouts are
 * dropped first, so two runs in a 1-2(optional)-3 week land on workouts 1 and 3. Week 1 also takes
 * runs from the few days before it starts (EARLY_START_DAYS).
 */
export function resolveSchedule({ plan, settings, activities, logs, today }: ScheduleInput): ScheduleResult {
  const start = planStart(plan, settings);
  const lastWeek = Math.max(...plan.workouts.map((w) => w.week));
  const weekStart = (week: number) => (start ? addDays(start, (week - 1) * 7) : null);
  const end = start ? addDays(start, lastWeek * 7) : null;

  const byId = new Map(activities.map((a) => [a.id, a]));
  const real = activities.filter((a) => !isAccidental(a));
  const used = new Set<number>();
  const assigned = new Map<string, { activity: Activity; by: "auto" | "manual" }>();

  for (const w of plan.workouts) {
    const pinned = logs[w.id]?.activityId;
    if (typeof pinned === "number" && byId.has(pinned)) {
      assigned.set(w.id, { activity: byId.get(pinned)!, by: "manual" });
      used.add(pinned);
    }
  }

  if (start) {
    for (let week = 1; week <= lastWeek; week++) {
      const to = addDays(weekStart(week)!, 7);
      const from = week === 1 ? addDays(start, -EARLY_START_DAYS) : weekStart(week)!;
      const runs = real
        .filter((a) => !used.has(a.id) && day(a) >= from && day(a) < to)
        .sort((a, b) => a.startLocal.localeCompare(b.startLocal));
      let open = plan.workouts
        .filter((w) => w.week === week && !assigned.has(w.id))
        .filter((w) => {
          const log = logs[w.id] ?? {};
          return log.activityId === undefined && !log.skipped && !log.manual;
        })
        .sort((a, b) => a.index - b.index);

      let extra = open.length - runs.length;
      if (extra > 0) {
        open = open.filter((w) => !(w.status === "optional" && extra-- > 0));
      }
      runs.slice(0, open.length).forEach((activity, i) => {
        assigned.set(open[i].id, { activity, by: "auto" });
        used.add(activity.id);
      });
    }
  }

  const workouts = plan.workouts.map<ResolvedWorkout>((w) => {
    const log = logs[w.id] ?? {};
    const match = assigned.get(w.id) ?? null;
    const ws = weekStart(w.week);
    let state: ResolvedState;
    if (match || log.manual) state = "done";
    else if (log.skipped) state = "skipped";
    else if (!ws) state = "unscheduled";
    else if (addDays(ws, 7) <= today) state = "missed";
    else if (ws <= today) state = "current";
    else state = "upcoming";
    return {
      ...w,
      weekStart: ws,
      plannedDate: ws ? plannedDay(ws, w.index, settings) : null,
      target: targetOf(w.description),
      state,
      activity: match?.activity ?? null,
      matchedBy: match ? match.by : log.manual ? "logged" : null,
      log,
    };
  });

  const unmatched =
    start && end
      ? real
          .filter((a) => !used.has(a.id) && day(a) >= addDays(start, -EARLY_START_DAYS) && day(a) < end)
          .sort((a, b) => b.startLocal.localeCompare(a.startLocal))
      : [];

  let currentWeek: number | null = null;
  if (start && today >= start && today < end!) {
    currentWeek = Math.floor((Date.parse(today) - Date.parse(start)) / (7 * 86_400_000)) + 1;
  }
  return { workouts, unmatched, currentWeek };
}
