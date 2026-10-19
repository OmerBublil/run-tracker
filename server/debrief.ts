import Anthropic from "@anthropic-ai/sdk";
import { resultOf } from "../shared/format.ts";
import { zoneSplit } from "../shared/heart-rate.ts";
import { buildReport } from "../shared/interval-report.ts";
import { plannedBlocks } from "../shared/plan-steps.ts";
import { checkTarget } from "../shared/targets.ts";
import type { Dashboard, Debrief, ResolvedWorkout } from "../shared/types.ts";
import { COACH_MODEL, coachConfigured, getClient } from "./coach.ts";
import { planText, statusText } from "./coach-context.ts";
import { addDays } from "./dates.ts";
import { load, save } from "./store.ts";

/**
 * A short summary of each new run. A template version is written at once from the numbers; when
 * the coach is configured, Claude rewrites it in the background. Either way listeners are told
 * (the push notification hangs off that).
 */

/** Runs older than this when they first sync (catching up on history) get no summary. */
const FRESH_DAYS = 3;

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
const WEEKDAYS = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];

export function nextAfter(w: ResolvedWorkout, d: Dashboard): ResolvedWorkout | null {
  return d.workouts.find((x) => (x.week > w.week || (x.week === w.week && x.index > w.index)) && (x.state === "current" || x.state === "upcoming")) ?? null;
}

export function autoDebrief(w: ResolvedWorkout, d: Dashboard): string {
  const r = resultOf(w)!;
  const parts: string[] = [];
  const check = checkTarget(w.target, r);
  const verdict = check ? (check.verdict === "hit" ? "עמדת ביעד" : check.verdict === "short" ? "קצת פחות מהיעד" : "מעבר ליעד") : "בוצע";
  parts.push(`${verdict}: ${r.distanceKm ?? "–"} ק״מ ב-${r.minutes != null ? mmss(r.minutes * 60) : "–"}${r.pace ? `, קצב ${r.pace}` : ""}.`);

  const report = w.activity?.segments ? buildReport(plannedBlocks(w.description), w.activity.segments) : null;
  if (report?.mode === "intervals") {
    parts.push(
      `${report.reps.length} מתוך ${report.plannedReps} קטעי ריצה${report.extraReps.length ? `, ועוד ${report.extraReps.length} מעבר לתוכנית` : ""}${report.runAvgHr ? `, דופק ממוצע בריצה ${report.runAvgHr}` : ""}.`,
    );
  } else if (report) {
    parts.push(`${mmss(report.runS)} דק׳ ריצה${report.walkBreaks ? ` עם ${report.walkBreaks} הפסקות הליכה` : " בלי הפסקות"}.`);
  }

  const zone = d.plan?.hrZone;
  const split = zone && w.activity?.hrHistogram ? zoneSplit(w.activity.hrHistogram, zone) : null;
  if (split) parts.push(`${Math.round((100 * split.inZone) / split.total)}% מהזמן ב-Zone 2.`);

  const next = nextAfter(w, d);
  if (next) {
    const when = next.plannedDate ? `ביום ${WEEKDAYS[new Date(`${next.plannedDate}T00:00:00Z`).getUTCDay()]}` : "";
    const target = next.target ? (next.target.km != null ? `${next.target.km} ק״מ` : `כ-${Math.round(next.target.minutes)} דק׳`) : "";
    parts.push(`הבא: שבוע ${next.week}, ריצה ${next.index}${when ? ` ${when}` : ""}${target ? `, ${target}` : ""}.`);
  }
  return parts.join(" ");
}

const SYSTEM = `You write a short debrief, in Hebrew, of a beginner's run that just synced from their watch, for a notification and a card in their training app.
Three or four sentences, plain text, no lists or headings. Start with how it went against the plan (target, intervals as planned, effort), mention one thing worth noticing in the numbers (heart rate, pace in the run stretches, walk breaks, consistency), and end with what comes next and one practical tip for it.
Use only the numbers given. Be warm and specific, not generic praise. Follow the plan's philosophy: easy running, walking breaks are fine, do not chase pace. You are not a doctor.`;

async function claudeDebrief(w: ResolvedWorkout, d: Dashboard, today: string): Promise<string | null> {
  const message = await getClient().beta.messages.create({
    model: COACH_MODEL,
    max_tokens: 4000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    thinking: { type: "adaptive" },
    output_config: { effort: "low" },
    system: [{ type: "text", text: `${SYSTEM}\n\n<plan>\n${planText(d.plan!)}\n</plan>`, cache_control: { type: "ephemeral" } }],
    messages: [
      {
        role: "user",
        content: `<status>\n${statusText(d, today)}\n</status>\n\nWrite the debrief for workout ${w.id} (run on ${resultOf(w)?.date}).`,
      },
    ],
  });
  if (message.stop_reason === "refusal") return null;
  const text = message.content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();
  return text || null;
}

type Listener = (debrief: Debrief, w: ResolvedWorkout) => void | Promise<void>;
const listeners: Listener[] = [];
export function onDebrief(fn: Listener) {
  listeners.push(fn);
}
async function announce(debrief: Debrief, w: ResolvedWorkout) {
  for (const fn of listeners) {
    try {
      await fn(debrief, w);
    } catch (e) {
      console.error("debrief listener:", e);
    }
  }
}

/** Runs that just got a fresh activity and have no summary for it yet. */
export function needingDebrief(d: Dashboard, today: string): ResolvedWorkout[] {
  const debriefs = load().debriefs;
  return d.workouts.filter((w) => {
    const r = resultOf(w);
    return w.activity && r && r.date >= addDays(today, -FRESH_DAYS) && debriefs[w.id]?.activityId !== w.activity.id;
  });
}

/**
 * Writes the template summaries now and returns them; the Claude versions follow in the returned
 * promise (callers usually do not wait for it). Listeners hear about the final version only.
 */
export function writeDebriefs(d: Dashboard, today: string): { written: Debrief[]; refined: Promise<void> } {
  // A run that moved to another workout (re-matched or linked by hand) takes its summary with it.
  const owner = new Map(d.workouts.filter((w) => w.activity).map((w) => [w.activity!.id, w.id]));
  save((db) => {
    for (const [id, debrief] of Object.entries(db.debriefs)) {
      if (owner.get(debrief.activityId) !== id) delete db.debriefs[id];
    }
  });
  const written: Debrief[] = [];
  for (const w of needingDebrief(d, today)) {
    const debrief: Debrief = { workoutId: w.id, activityId: w.activity!.id, text: autoDebrief(w, d), source: "auto", at: new Date().toISOString() };
    save((db) => {
      db.debriefs[w.id] = debrief;
    });
    written.push(debrief);
  }
  const refined = (async () => {
    for (const debrief of written) {
      const w = d.workouts.find((x) => x.id === debrief.workoutId)!;
      let final = debrief;
      if (coachConfigured()) {
        try {
          const text = await claudeDebrief(w, d, today);
          if (text) {
            final = { ...debrief, text, source: "claude", at: new Date().toISOString() };
            save((db) => {
              // Only if a newer activity has not replaced this one meanwhile.
              if (db.debriefs[w.id]?.activityId === debrief.activityId) db.debriefs[w.id] = final;
            });
          }
        } catch (e) {
          console.error("debrief via Claude failed, keeping the template version:", (e as Error).message);
        }
      }
      await announce(final, w);
    }
  })();
  return { written, refined };
}
