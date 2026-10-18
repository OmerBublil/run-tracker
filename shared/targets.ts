import type { ResultRow } from "./format.ts";

/**
 * What a workout asks for, read from its description. A workout with a distance step is judged
 * by distance; otherwise by total time (warm-up, repeats and cool-down added up).
 */
export interface Target {
  km: number | null;
  /** Minutes of the timed steps; for a distance workout that is warm-up and cool-down only. */
  minutes: number;
}

const NUM = String.raw`(\d+(?:\.\d+)?)(?:\s*[–-]\s*(\d+(?:\.\d+)?))?`;
const MINUTES = new RegExp(`${NUM}\\s*דק`, "g");
const KM = new RegExp(`${NUM}\\s*(?:ק[״"']?מ|km)`, "i");
const REPEAT = /(\d+)\s*(?:×|x|פעמים)\s*:?\s*\(?/i;

/** "5–10" counts as the middle of the range. */
const value = (from: string, to: string | undefined) => (to ? (Number(from) + Number(to)) / 2 : Number(from));

function minutesIn(text: string): number {
  let sum = 0;
  for (const m of text.matchAll(MINUTES)) sum += value(m[1], m[2]);
  return sum;
}

/** Drops alternatives ("… או 5 דק׳ ריצה/1 דק׳ הליכה") and side notes after "," or ";". */
const mainPart = (step: string) => step.split(/\sאו\s|[,;]/)[0];

export function targetOf(description: string): Target | null {
  let km: number | null = null;
  let minutes = 0;
  for (const raw of description.split("→")) {
    const step = mainPart(raw.replace(/^[^:]*יום המרוץ:/, ""));
    const distance = step.match(KM);
    if (distance) {
      km = (km ?? 0) + value(distance[1], distance[2]);
      continue;
    }
    const repeat = step.match(REPEAT);
    if (repeat) {
      minutes += Number(repeat[1]) * minutesIn(step.slice(repeat.index! + repeat[0].length));
      continue;
    }
    minutes += minutesIn(step);
  }
  if (km == null && minutes === 0) return null;
  return { km, minutes: Math.round(minutes * 10) / 10 };
}

export type TargetVerdict = "hit" | "short" | "over";

export interface TargetCheck {
  verdict: TargetVerdict;
  actual: number;
  goal: number;
  unit: "km" | "min";
}

/** Within 90%–130% of the goal counts as done as planned. */
export function checkTarget(target: Target | null, result: ResultRow | null): TargetCheck | null {
  if (!target || !result) return null;
  const byDistance = target.km != null;
  const goal = byDistance ? target.km! : target.minutes;
  const actual = byDistance ? result.distanceKm : result.minutes;
  if (actual == null || !goal) return null;
  const ratio = actual / goal;
  const verdict: TargetVerdict = ratio < 0.9 ? "short" : ratio > 1.3 ? "over" : "hit";
  return { verdict, actual, goal, unit: byDistance ? "km" : "min" };
}
