import { useEffect, useState } from "react";
import type { Dashboard, ResolvedWorkout } from "../../shared/types.ts";
import { weekRange } from "../workout-view.ts";
import { WorkoutRow } from "./workout-row.tsx";

interface Props {
  data: Dashboard;
  /** A week to open and scroll to, e.g. after tapping it on the progress tab. */
  focusWeek: number | null;
  onOpen: (w: ResolvedWorkout) => void;
}

export function PlanTab({ data, focusWeek, onOpen }: Props) {
  const weeks = [...new Set(data.workouts.map((w) => w.week))];
  const [open, setOpen] = useState<Set<number>>(() => new Set([focusWeek ?? data.currentWeek ?? weeks[0]]));

  useEffect(() => {
    const week = focusWeek ?? data.currentWeek;
    if (week == null) return;
    setOpen((s) => new Set(s).add(week));
    document.getElementById(`week-${week}`)?.scrollIntoView({ block: "start" });
  }, [focusWeek, data.currentWeek]);

  const toggle = (week: number, isOpen: boolean) =>
    setOpen((s) => {
      const next = new Set(s);
      if (isOpen) next.add(week);
      else next.delete(week);
      return next;
    });

  return (
    <>
      <div className="weeks">
        {weeks.map((week) => {
          const ws = data.workouts.filter((w) => w.week === week);
          const info = data.plan?.weeks.find((w) => w.week === week);
          const done = ws.filter((w) => w.state === "done").length;
          const isCurrent = week === data.currentWeek;
          return (
            <details
              key={week}
              id={`week-${week}`}
              className={`week${isCurrent ? " week-current" : ""}`}
              open={open.has(week)}
              onToggle={(e) => toggle(week, (e.currentTarget as HTMLDetailsElement).open)}
            >
              <summary>
                <span className="week-title">
                  <strong>שבוע {week}</strong>
                  {isCurrent && <span className="tag tag-now">השבוע</span>}
                  {info?.note && <span className="tag tag-note">{info.note}</span>}
                </span>
                <span className="week-dots" aria-label={`${done} מתוך ${ws.length} בוצעו`}>
                  {ws.map((w) => (
                    <i key={w.id} className={`dot dot-${w.state}`} aria-hidden="true" />
                  ))}
                </span>
                {ws[0]?.weekStart && <span className="week-dates">{weekRange(ws[0].weekStart)}</span>}
              </summary>
              {info?.goal && <p className="week-goal">{info.goal}</p>}
              <div className="rows">
                {ws.map((w) => (
                  <WorkoutRow key={w.id} workout={w} onOpen={() => onOpen(w)} />
                ))}
              </div>
            </details>
          );
        })}
      </div>
      <Tips data={data} />
    </>
  );
}

function Tips({ data }: { data: Dashboard }) {
  const tips = data.plan?.tips ?? [];
  if (tips.length === 0) return null;
  return (
    <details className="card tips">
      <summary>
        <h2>איך לבצע</h2>
        {data.plan?.hrZone && (
          <span className="tag tag-zone">
            Zone 2: <bdi>{data.plan.hrZone.min}–{data.plan.hrZone.max}</bdi>
          </span>
        )}
      </summary>
      <dl>
        {tips.map((t) => (
          <div key={t.topic}>
            <dt>{t.topic}</dt>
            <dd>{t.text}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
