import type { PlannedBlock } from "./plan-steps.ts";
import type { Segment } from "./segments.ts";

/**
 * Lines the detected running/walking stretches up against the planned blocks: rep by rep for an
 * interval workout, or as running time and walk breaks for a continuous one.
 */

export interface RepResult {
  rep: number;
  plannedMin: number | null;
  runS: number;
  distanceM: number;
  avgHr: number | null;
  maxHr: number | null;
  /** The walk that followed this rep, if any, against the planned recovery. */
  recoveryS: number | null;
  plannedRecoveryMin: number | null;
}

export interface Bookend {
  plannedMin: number;
  actualS: number;
}

export interface IntervalReport {
  mode: "intervals" | "continuous";
  reps: RepResult[];
  plannedReps: number;
  /** Running stretches beyond the planned reps. */
  extraReps: RepResult[];
  warmup: Bookend | null;
  cooldown: Bookend | null;
  runS: number;
  runDistanceM: number;
  /** Time-weighted average heart rate while running. */
  runAvgHr: number | null;
  /** Walking stretches between the first and the last run (continuous workouts). */
  walkBreaks: number;
  walkBreakS: number;
}

const dur = (s: Segment) => s.end - s.start;

function weightedHr(segments: Segment[]): number | null {
  const withHr = segments.filter((s) => s.avgHr != null);
  const total = withHr.reduce((sum, s) => sum + dur(s), 0);
  return total ? Math.round(withHr.reduce((sum, s) => sum + s.avgHr! * dur(s), 0) / total) : null;
}

export function buildReport(blocks: PlannedBlock[], segments: Segment[]): IntervalReport | null {
  const runs = segments.filter((s) => s.kind === "run");
  if (!blocks.length || !runs.length) return null;

  const plannedRuns = blocks.filter((b) => b.kind === "run" && b.rep != null);
  const mode = plannedRuns.length >= 2 ? "intervals" : "continuous";

  const repResult = (seg: Segment, i: number, planned: PlannedBlock | undefined): RepResult => {
    const next = segments[segments.indexOf(seg) + 1];
    const plannedRecovery = planned ? blocks[blocks.indexOf(planned) + 1] : undefined;
    const isLastRun = seg === runs.at(-1);
    return {
      rep: i + 1,
      plannedMin: planned?.minutes ?? null,
      runS: dur(seg),
      distanceM: seg.distanceM,
      avgHr: seg.avgHr,
      maxHr: seg.maxHr,
      // The walk after the last run is the cool-down, not a recovery.
      recoveryS: next?.kind === "walk" && !isLastRun ? dur(next) : null,
      plannedRecoveryMin: plannedRecovery && plannedRecovery.rep != null ? plannedRecovery.minutes : null,
    };
  };

  const reps =
    mode === "intervals" ? runs.slice(0, plannedRuns.length).map((seg, i) => repResult(seg, i, plannedRuns[i])) : [];
  const extraReps =
    mode === "intervals" ? runs.slice(plannedRuns.length).map((seg, i) => repResult(seg, plannedRuns.length + i, undefined)) : [];

  const first = blocks[0];
  const last = blocks.at(-1)!;
  const warmup =
    first.kind === "walk" && first.minutes != null && segments[0].kind === "walk"
      ? { plannedMin: first.minutes, actualS: dur(segments[0]) }
      : null;
  const cooldown =
    last.kind === "walk" && last.minutes != null && last.rep == null && segments.length > 1 && segments.at(-1)!.kind === "walk"
      ? { plannedMin: last.minutes, actualS: dur(segments.at(-1)!) }
      : null;

  const firstRun = segments.indexOf(runs[0]);
  const lastRun = segments.indexOf(runs.at(-1)!);
  const breaks = segments.slice(firstRun, lastRun + 1).filter((s) => s.kind === "walk");

  return {
    mode,
    reps,
    plannedReps: plannedRuns.length,
    extraReps,
    warmup,
    cooldown,
    runS: runs.reduce((sum, s) => sum + dur(s), 0),
    runDistanceM: runs.reduce((sum, s) => sum + s.distanceM, 0),
    runAvgHr: weightedHr(runs),
    walkBreaks: breaks.length,
    walkBreakS: breaks.reduce((sum, s) => sum + dur(s), 0),
  };
}
