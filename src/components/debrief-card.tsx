import type { Dashboard, ResolvedWorkout } from "../../shared/types.ts";
import { KIND_LABEL, kindOf, weekdayDate } from "../workout-view.ts";

const RECENT_MS = 3 * 86_400_000;

/** The summary of the most recent run, for a few days after it. */
export function DebriefCard({ data, onOpen }: { data: Dashboard; onOpen: (w: ResolvedWorkout) => void }) {
  const latest = Object.values(data.debriefs)
    .filter((d) => Date.now() - Date.parse(d.at) < RECENT_MS)
    .sort((a, b) => b.at.localeCompare(a.at))[0];
  const w = latest && data.workouts.find((x) => x.id === latest.workoutId && x.activity?.id === latest.activityId);
  if (!latest || !w) return null;
  return (
    <section className="card debrief" aria-labelledby="debrief-title">
      <header className="card-head">
        <h2 id="debrief-title">סיכום הריצה האחרונה</h2>
        <span className="card-meta">{w.activity ? weekdayDate(w.activity.startLocal) : ""}</span>
      </header>
      <p className="debrief-text">{latest.text}</p>
      <button type="button" className="link-button" onClick={() => onOpen(w)}>
        שבוע {w.week} · ריצה {w.index} · {KIND_LABEL[kindOf(w)]}: לניתוח המלא
      </button>
    </section>
  );
}

/** The same summary inside the workout sheet. */
export function DebriefNote({ data, workout }: { data: Dashboard; workout: ResolvedWorkout }) {
  const d = data.debriefs[workout.id];
  if (!d || d.activityId !== workout.activity?.id) return null;
  return (
    <section className="sheet-section debrief-note" aria-label="סיכום הריצה">
      <p>{d.text}</p>
      {d.source === "claude" && <small>נכתב על ידי המאמן</small>}
    </section>
  );
}
