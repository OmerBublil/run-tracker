import type { ResolvedWorkout } from "./types.ts";

export interface ResultRow {
  date: string;
  distanceKm: number | null;
  minutes: number | null;
  pace: string;
  avgHr: number | null;
  maxHr: number | null;
}

export function paceText(minutes: number | null, km: number | null): string {
  if (!minutes || !km) return "";
  const perKm = minutes / km;
  let m = Math.floor(perKm);
  let s = Math.round((perKm - m) * 60);
  if (s === 60) [m, s] = [m + 1, 0];
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** The numbers a workout ended up with, from Strava or from a hand-entered log. */
export function resultOf(w: ResolvedWorkout): ResultRow | null {
  if (w.activity) {
    const km = Math.round(w.activity.distanceM / 10) / 100;
    const minutes = Math.round(w.activity.movingS / 6) / 10;
    return {
      date: w.activity.startLocal.slice(0, 10),
      distanceKm: km,
      minutes,
      pace: paceText(minutes, km),
      avgHr: w.activity.avgHr,
      maxHr: w.activity.maxHr,
    };
  }
  const m = w.log.manual;
  if (!m) return null;
  return { ...m, pace: paceText(m.minutes, m.distanceKm) };
}
