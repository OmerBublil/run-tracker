/**
 * Morning readiness from Apple Health (sent by an iPhone Shortcut): heart-rate variability, resting
 * heart rate and sleep, each judged against the runner's own recent baseline rather than a norm.
 */

export interface ReadinessEntry {
  date: string;
  hrv: number | null; // ms
  restingHr: number | null; // bpm
  sleepHours: number | null;
}

export type ReadinessLevel = "good" | "watch" | "easy";

export interface ReadinessAssessment {
  today: ReadinessEntry;
  baseline: { hrv: number | null; restingHr: number | null; days: number };
  level: ReadinessLevel;
  reasons: string[];
}

const BASELINE_DAYS = 14;
const MIN_BASELINE_DAYS = 3;

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** First number in a value like 45, "45", "45 ms" or "52 bpm". */
export function looseNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const m = value.replace(",", ".").match(/-?\d+(\.\d+)?/);
  return m ? Number(m[0]) : null;
}

/** Sleep arrives as hours, minutes or seconds depending on how the Shortcut was built; the size tells which. */
export function sleepHours(value: unknown): number | null {
  const n = looseNumber(value);
  if (n == null || n <= 0) return null;
  if (n > 1000) return n / 3600; // seconds
  if (n > 24) return n / 60; // minutes
  return n;
}

export function assessReadiness(entries: ReadinessEntry[], today: string): ReadinessAssessment | null {
  const todays = entries.find((e) => e.date === today);
  if (!todays) return null;
  const prior = entries.filter((e) => e.date < today).sort((a, b) => b.date.localeCompare(a.date)).slice(0, BASELINE_DAYS);
  const hrvs = prior.map((e) => e.hrv).filter((v): v is number => v != null);
  const rhrs = prior.map((e) => e.restingHr).filter((v): v is number => v != null);
  const baseline = {
    hrv: hrvs.length >= MIN_BASELINE_DAYS ? median(hrvs) : null,
    restingHr: rhrs.length >= MIN_BASELINE_DAYS ? median(rhrs) : null,
    days: prior.length,
  };

  const reasons: string[] = [];
  if (todays.hrv != null && baseline.hrv) {
    const drop = 1 - todays.hrv / baseline.hrv;
    if (drop >= 0.15) reasons.push(`HRV נמוך ב-${Math.round(drop * 100)}% מהרגיל שלך`);
  }
  if (todays.restingHr != null && baseline.restingHr && todays.restingHr - baseline.restingHr >= 5) {
    reasons.push(`דופק במנוחה גבוה ב-${Math.round(todays.restingHr - baseline.restingHr)} מהרגיל`);
  }
  if (todays.sleepHours != null && todays.sleepHours < 6) {
    reasons.push(`רק ${todays.sleepHours.toFixed(1)} שעות שינה`);
  }
  const level: ReadinessLevel = reasons.length >= 2 ? "easy" : reasons.length === 1 ? "watch" : "good";
  return { today: todays, baseline, level, reasons };
}
