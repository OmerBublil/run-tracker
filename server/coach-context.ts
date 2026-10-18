import { resultOf } from "../shared/format.ts";
import { zoneSplit } from "../shared/heart-rate.ts";
import { buildReport } from "../shared/interval-report.ts";
import { plannedBlocks } from "../shared/plan-steps.ts";
import { checkTarget } from "../shared/targets.ts";
import type { Dashboard, Plan, ResolvedWorkout } from "../shared/types.ts";

/**
 * The text the coach reads: the plan (fixed for a conversation, so it can be cached) and the
 * current status (sent again only when it changed). Plain, compact Hebrew/English lines; the
 * model needs facts, not formatting.
 */

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
const pace = (m: number, s: number) => (m > 50 ? mmss(s / (m / 1000)) : "-");

export function planText(plan: Plan): string {
  const lines = [`Plan: ${plan.name}`];
  if (plan.hrZone) lines.push(`Easy-run heart-rate zone (Zone 2): ${plan.hrZone.min}-${plan.hrZone.max} bpm`);
  const weeks = [...new Set(plan.workouts.map((w) => w.week))];
  for (const week of weeks) {
    const info = plan.weeks.find((w) => w.week === week);
    lines.push("", `Week ${week}${info?.note ? ` (${info.note})` : ""}${info?.goal ? ` - goal: ${info.goal}` : ""}`);
    for (const w of plan.workouts.filter((x) => x.week === week)) {
      lines.push(
        `- ${w.id} | run ${w.index} | ${w.type}${w.status === "optional" ? " | optional" : ""} | ${w.description}` +
          (w.intensity ? ` | intensity: ${w.intensity}` : ""),
      );
    }
  }
  if (plan.tips.length) {
    lines.push("", "How-to notes from the plan:");
    for (const t of plan.tips) lines.push(`- ${t.topic}: ${t.text}`);
  }
  return lines.join("\n");
}

function workoutLine(w: ResolvedWorkout, hrZone: Plan["hrZone"]): string {
  const parts = [`${w.id}: ${w.state}`];
  if (w.originalDescription != null) parts.push(`EDITED to "${w.description}" (was "${w.originalDescription}")`);
  const r = resultOf(w);
  if (r) {
    parts.push(
      `${r.date}`,
      r.distanceKm != null ? `${r.distanceKm} km` : "",
      r.minutes != null ? `${mmss(r.minutes * 60)} min` : "",
      r.pace ? `pace ${r.pace}/km` : "",
      r.avgHr != null ? `HR avg ${r.avgHr}${r.maxHr != null ? ` max ${r.maxHr}` : ""}` : "",
    );
    const check = checkTarget(w.target, r);
    if (check) parts.push(`target ${check.goal}${check.unit} -> ${check.verdict}`);
    const split = hrZone && w.activity?.hrHistogram ? zoneSplit(w.activity.hrHistogram, hrZone) : null;
    if (split) {
      const pct = (s: number) => Math.round((100 * s) / split.total);
      parts.push(`time below/in/above Zone 2: ${pct(split.below)}/${pct(split.inZone)}/${pct(split.above)}%`);
    }
    if (w.activity?.segments) {
      const report = buildReport(plannedBlocks(w.description), w.activity.segments);
      if (report?.mode === "intervals") {
        const reps = [...report.reps, ...report.extraReps]
          .map(
            (x) =>
              `#${x.rep} ${mmss(x.runS)}${x.plannedMin != null ? `/${x.plannedMin}min` : " extra"} pace ${pace(x.distanceM, x.runS)} HR ${x.avgHr ?? "-"}/${x.maxHr ?? "-"}` +
              (x.recoveryS != null ? ` walk ${mmss(x.recoveryS)}` : ""),
          )
          .join("; ");
        parts.push(`intervals ${report.reps.length}/${report.plannedReps}${report.extraReps.length ? ` +${report.extraReps.length} extra` : ""}: ${reps}`);
      } else if (report) {
        parts.push(`continuous: ran ${mmss(report.runS)} pace ${pace(report.runDistanceM, report.runS)}, ${report.walkBreaks} walk breaks (${mmss(report.walkBreakS)})`);
      }
    }
  }
  if (w.log.effort != null) parts.push(`effort ${w.log.effort}/10`);
  if (w.log.notes) parts.push(`notes: "${w.log.notes}"`);
  return parts.filter(Boolean).join(" | ");
}

/** Everything that changes as the plan goes on. Only workouts that have happened or are due are listed. */
export function statusText(d: Dashboard, today: string): string {
  const lines = [
    `Today: ${today}`,
    `Race date: ${d.settings.raceDate ?? "not set"}`,
    `Current week: ${d.currentWeek ?? "plan not running"} of ${d.workouts.at(-1)?.week ?? "?"}`,
  ];
  const first = d.workouts[0]?.weekStart;
  if (first) lines.push(`Week 1 started ${first}; weeks start on ${d.settings.weekStartsOn === 0 ? "Sunday" : "Monday"}`);
  const relevant = d.workouts.filter((w) => w.state !== "upcoming" && w.state !== "unscheduled");
  lines.push("", "Workouts so far:");
  if (!relevant.length) lines.push("- none yet");
  for (const w of relevant) lines.push(`- ${workoutLine(w, d.plan?.hrZone ?? null)}`);
  const edited = d.workouts.filter((w) => w.originalDescription != null && (w.state === "upcoming" || w.state === "unscheduled"));
  if (edited.length) {
    lines.push("", "Approved changes to upcoming workouts:");
    for (const w of edited) lines.push(`- ${w.id}: "${w.description}" (was "${w.originalDescription}")`);
  }
  if (d.readiness) {
    const r = d.readiness;
    lines.push(
      "",
      `This morning (Apple Health): HRV ${r.today.hrv ?? "-"} ms (baseline ${r.baseline.hrv?.toFixed(0) ?? "not enough days"}), resting HR ${r.today.restingHr ?? "-"} (baseline ${r.baseline.restingHr?.toFixed(0) ?? "not enough days"}), sleep ${r.today.sleepHours?.toFixed(1) ?? "-"} h -> readiness ${r.level}${r.reasons.length ? ` (${r.reasons.join("; ")})` : ""}`,
    );
  }
  if (d.unmatched.length) {
    lines.push("", "Runs not matched to any workout:");
    for (const a of d.unmatched) lines.push(`- ${a.startLocal.slice(0, 10)} ${(a.distanceM / 1000).toFixed(2)} km ${mmss(a.movingS)} min`);
  }
  return lines.join("\n");
}
