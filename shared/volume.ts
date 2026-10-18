import { resultOf } from "./format.ts";
import type { ResolvedWorkout } from "./types.ts";

export interface WeekVolume {
  week: number;
  /** Minutes the required workouts ask for; distance steps are converted with your own pace. */
  plannedMin: number;
  doneMin: number;
  doneKm: number;
  runs: number;
}

/** Fallback when there are no runs yet to learn a pace from: a relaxed beginner pace. */
export const DEFAULT_PACE = 8.5;

/** Median minutes per km over the runs done so far. */
export function typicalPace(workouts: ResolvedWorkout[]): number {
  const paces = workouts
    .map(resultOf)
    .filter((r) => r?.distanceKm && r.minutes)
    .map((r) => r!.minutes! / r!.distanceKm!)
    .sort((a, b) => a - b);
  if (paces.length === 0) return DEFAULT_PACE;
  const mid = Math.floor(paces.length / 2);
  return paces.length % 2 ? paces[mid] : (paces[mid - 1] + paces[mid]) / 2;
}

export function weeklyVolume(workouts: ResolvedWorkout[]): { weeks: WeekVolume[]; pace: number } {
  const pace = typicalPace(workouts);
  const byWeek = new Map<number, WeekVolume>();
  for (const w of workouts) {
    const v = byWeek.get(w.week) ?? { week: w.week, plannedMin: 0, doneMin: 0, doneKm: 0, runs: 0 };
    if (w.status === "planned" && w.target) {
      v.plannedMin += w.target.minutes + (w.target.km ?? 0) * pace;
    }
    const r = resultOf(w);
    if (r) {
      v.doneMin += r.minutes ?? (r.distanceKm ?? 0) * pace;
      v.doneKm += r.distanceKm ?? 0;
      v.runs += 1;
    }
    byWeek.set(w.week, v);
  }
  const weeks = [...byWeek.values()]
    .sort((a, b) => a.week - b.week)
    .map((v) => ({
      ...v,
      plannedMin: Math.round(v.plannedMin),
      doneMin: Math.round(v.doneMin),
      doneKm: Math.round(v.doneKm * 10) / 10,
    }));
  return { weeks, pace };
}
