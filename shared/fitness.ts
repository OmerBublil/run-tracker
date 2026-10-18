import type { ResolvedWorkout } from "./types.ts";

/**
 * Aerobic fitness from the runs themselves: how fast you run per heartbeat. Expressed as the pace you
 * would hold at REF_HR, so it reads like a pace and falls as fitness improves.
 */

export const REF_HR = 150;
/** Heart rate trails effort; the start of each running stretch is left out. */
const SETTLE_S = 90;
const MIN_SAMPLE_S = 120;
const STEP_S = 10; // series resolution

export interface FitnessPoint {
  date: string;
  workoutId: string;
  /** Seconds per km at REF_HR. */
  paceAtRef: number;
  /** km/h per bpm. */
  efficiency: number;
}

export function fitnessPoint(w: ResolvedWorkout): FitnessPoint | null {
  const a = w.activity;
  if (!a?.series || !a.segments) return null;
  const runs = a.segments.filter((s) => s.kind === "run");
  let kmh = 0;
  let hr = 0;
  let n = 0;
  a.series.t.forEach((t, i) => {
    const h = a.series!.hr[i];
    if (h == null || a.series!.kmh[i] < 3) return;
    if (!runs.some((s) => t >= s.start + SETTLE_S && t < s.end)) return;
    kmh += a.series!.kmh[i];
    hr += h;
    n++;
  });
  if (n * STEP_S < MIN_SAMPLE_S) return null;
  const efficiency = kmh / n / (hr / n);
  return {
    date: a.startLocal.slice(0, 10),
    workoutId: w.id,
    paceAtRef: 3600 / (efficiency * REF_HR),
    efficiency,
  };
}

export interface FitnessSummary {
  points: FitnessPoint[];
  /** Change in pace at REF_HR, seconds per km per week (negative is faster). Null under 3 runs. */
  trendPerWeek: number | null;
  /** Rough 10 km finish time range in seconds, or null under 3 runs. */
  estimate10k: { low: number; high: number; raceHr: number } | null;
}

function slopePerDay(points: FitnessPoint[]): number {
  const xs = points.map((p) => Date.parse(p.date) / 86_400_000);
  const ys = points.map((p) => p.paceAtRef);
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  const num = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0);
  const den = xs.reduce((s, x) => s + (x - mx) ** 2, 0);
  return den ? num / den : 0;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * The estimate assumes a race at about 90% of the highest heart rate seen so far, with the recent
 * efficiency, and a 5% slowdown for holding it over 10 km. It is a rough guide for a beginner, not a
 * prediction, and the range says so.
 */
export function fitnessSummary(workouts: ResolvedWorkout[]): FitnessSummary {
  const points = workouts
    .map(fitnessPoint)
    .filter((p): p is FitnessPoint => p != null)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (points.length < 3) return { points, trendPerWeek: null, estimate10k: null };

  const maxHr = Math.max(...workouts.map((w) => w.activity?.maxHr ?? 0));
  const raceHr = Math.round(maxHr * 0.9);
  const recent = median(points.slice(-3).map((p) => p.efficiency));
  const seconds = (10 * 3600) / (recent * raceHr) * 1.05;
  return {
    points,
    trendPerWeek: slopePerDay(points) * 7,
    estimate10k: raceHr > 100 ? { low: seconds * 0.96, high: seconds * 1.04, raceHr } : null,
  };
}
