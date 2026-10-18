import type { Dashboard, ResolvedWorkout } from "../../shared/types.ts";
import { KIND_LABEL, kindOf, km, stepsOf, weekdayDate } from "../workout-view.ts";

/** The first open workout of this week, the next one coming up, or (before a race date is set) the first one. */
export function nextWorkout(workouts: ResolvedWorkout[]): ResolvedWorkout | null {
  return (
    workouts.find((w) => w.state === "current") ??
    workouts.find((w) => w.state === "upcoming") ??
    workouts.find((w) => w.state === "unscheduled") ??
    null
  );
}

const EYEBROW: Partial<Record<ResolvedWorkout["state"], string>> = {
  current: "הריצה הבאה",
  upcoming: "הריצה הבאה",
  unscheduled: "הריצה הראשונה בתוכנית",
};

const todayLocal = () => {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
};

/** The one thing to do next, big enough to read at a glance before heading out. */
export function NextRun({ data, onOpen }: { data: Dashboard; onOpen: (w: ResolvedWorkout) => void }) {
  const w = nextWorkout(data.workouts);
  if (!w) {
    return (
      <section className="hero hero-done" aria-labelledby="next-run-title">
        <p className="hero-eyebrow">סיימת</p>
        <h2 id="next-run-title">אין עוד ריצות בתוכנית</h2>
      </section>
    );
  }
  const kind = kindOf(w);
  const zone = data.plan?.hrZone;
  const big = w.target ? (w.target.km != null ? km(w.target.km) : String(Math.round(w.target.minutes))) : null;
  const unit = w.target ? (w.target.km != null ? "ק״מ" : "דקות") : null;

  return (
    <section className={`hero kind-${kind}`} aria-labelledby="next-run-title">
      <p className="hero-eyebrow">
        {w.plannedDate && w.plannedDate === todayLocal()
          ? "הריצה של היום"
          : `${EYEBROW[w.state]}${w.plannedDate ? ` · ${weekdayDate(w.plannedDate)}` : ""}`}{" "}
        · שבוע {w.week}
      </p>
      <h2 id="next-run-title">
        ריצה {w.index} · {KIND_LABEL[kind]}
        {w.status === "optional" && <span className="hero-optional"> (אופציונלי)</span>}
      </h2>
      {big && (
        <p className="hero-target">
          <span className="hero-number">{big}</span> {unit}
        </p>
      )}
      <ol className="hero-steps">
        {stepsOf(w.description).map((step, i) => (
          <li key={i}>{step}</li>
        ))}
      </ol>
      {zone && kind !== "quality" && (
        <p className="hero-hint">
          טווח דופק: <bdi>{zone.min}–{zone.max}</bdi> · לדבר במשפטים מלאים
        </p>
      )}
      <button type="button" className="btn hero-btn" onClick={() => onOpen(w)}>
        פרטים ותיעוד
      </button>
    </section>
  );
}
