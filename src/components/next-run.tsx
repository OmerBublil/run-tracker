import type { Dashboard, ResolvedWorkout } from "../../shared/types.ts";
import { KIND_LABEL, kindOf, km, stepsOf, weekRange } from "../workout-view.ts";

/** The first open workout of this week, or the next one coming up. */
export function nextWorkout(workouts: ResolvedWorkout[]): ResolvedWorkout | null {
  return workouts.find((w) => w.state === "current") ?? workouts.find((w) => w.state === "upcoming") ?? null;
}

export function NextRun({ data }: { data: Dashboard }) {
  const w = nextWorkout(data.workouts);
  if (!w) return null;
  const kind = kindOf(w);
  const zone = data.plan?.hrZone;
  const target = w.target
    ? w.target.km != null
      ? `${km(w.target.km)} ק״מ`
      : `כ-${Math.round(w.target.minutes)} דקות`
    : null;

  return (
    <section className={`panel next-run kind-${kind}`} aria-labelledby="next-run-title">
      <p className="eyebrow">{w.state === "current" ? "הריצה הבאה השבוע" : "הריצה הבאה"}</p>
      <h2 id="next-run-title">
        שבוע {w.week} · ריצה {w.index} · {KIND_LABEL[kind]}
        {w.status === "optional" && <span className="tag tag-optional">אופציונלי</span>}
      </h2>
      <p className="next-meta">
        {target && <span className="target-chip">יעד {target}</span>}
        {w.weekStart && <span>{weekRange(w.weekStart)}</span>}
      </p>
      <ol className="steps">
        {stepsOf(w.description).map((step, i) => (
          <li key={i}>{step}</li>
        ))}
      </ol>
      {(w.intensity || zone) && (
        <p className="next-hint">
          {w.intensity}
          {zone && kind !== "quality" && (
            <>
              {w.intensity ? " · " : ""}
              טווח דופק: <bdi>{zone.min}–{zone.max}</bdi>
            </>
          )}
        </p>
      )}
      <a className="link-button" href={`#week-${w.week}`}>
        לשבוע {w.week}
      </a>
    </section>
  );
}
