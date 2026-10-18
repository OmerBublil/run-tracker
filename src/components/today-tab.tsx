import { resultOf } from "../../shared/format.ts";
import type { Dashboard, ResolvedWorkout, Settings } from "../../shared/types.ts";
import type { LogPatch } from "../api.ts";
import { activityLabel, km, weekRange } from "../workout-view.ts";
import { DebriefCard } from "./debrief-card.tsx";
import { NextRun, nextWorkout } from "./next-run.tsx";
import { ReadinessCard } from "./readiness-card.tsx";
import { RaceDateBanner } from "./settings-tab.tsx";
import { WorkoutRow } from "./workout-row.tsx";

interface Props {
  data: Dashboard;
  onOpen: (w: ResolvedWorkout) => void;
  onLog: (id: string, patch: LogPatch) => Promise<void>;
  onSettings: (patch: Partial<Settings>) => void;
}

export function TodayTab({ data, onOpen, onLog, onSettings }: Props) {
  // The week to show: this week, or the week of the next run when the plan has not started yet.
  const week = data.currentWeek ?? nextWorkout(data.workouts)?.week ?? null;
  const workouts = week ? data.workouts.filter((w) => w.week === week) : [];
  const info = data.plan?.weeks.find((w) => w.week === week);
  const done = workouts.filter((w) => w.state === "done");
  const weekKm = done.reduce((s, w) => s + (resultOf(w)?.distanceKm ?? 0), 0);

  return (
    <>
      {!data.settings.raceDate && <RaceDateBanner settings={data.settings} onSave={onSettings} />}
      <ReadinessCard data={data} />
      <DebriefCard data={data} onOpen={onOpen} />
      <NextRun data={data} onOpen={onOpen} />

      {week != null && (
        <section className="card" aria-labelledby="this-week-title">
          <header className="card-head">
            <h2 id="this-week-title">{week === data.currentWeek ? "השבוע" : `שבוע ${week}`}</h2>
            <span className="card-meta">
              {done.length}/{workouts.length} · {km(Math.round(weekKm * 10) / 10)} ק״מ
              {workouts[0]?.weekStart && ` · ${weekRange(workouts[0].weekStart)}`}
            </span>
          </header>
          {info?.goal && (
            <p className="card-note">
              {info.note && <span className="tag tag-note">{info.note}</span>} {info.goal}
            </p>
          )}
          <div className="rows">
            {workouts.map((w) => (
              <WorkoutRow key={w.id} workout={w} onOpen={() => onOpen(w)} />
            ))}
          </div>
        </section>
      )}

      <UnmatchedRuns data={data} onLog={onLog} />
    </>
  );
}

const addWeek = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10);

function UnmatchedRuns({ data, onLog }: { data: Dashboard; onLog: (id: string, patch: LogPatch) => Promise<void> }) {
  if (data.unmatched.length === 0) return null;
  return (
    <section className="card" aria-labelledby="unmatched-title">
      <header className="card-head">
        <h2 id="unmatched-title">ריצות נוספות</h2>
        <span className="card-meta">{data.unmatched.length}</span>
      </header>
      <p className="card-note">ריצות מעבר לאימוני השבוע. אפשר לשייך כל אחת לאימון, והיא תחליף את מה שהיה בו.</p>
      <ul className="unmatched">
        {data.unmatched.map((a) => {
          const day = a.startLocal.slice(0, 10);
          // A run just before the plan starts can go to week 1.
          const options = data.workouts.filter(
            (w) => w.weekStart && day < addWeek(w.weekStart) && (day >= w.weekStart || w.week === 1),
          );
          return (
            <li key={a.id}>
              <span>{activityLabel(a)}</span>
              <select
                aria-label={`שיוך הריצה ${a.name} לאימון`}
                value=""
                onChange={(e) => e.target.value && void onLog(e.target.value, { activityId: a.id, skipped: false })}
              >
                <option value="">שיוך לאימון…</option>
                {options.map((w) => (
                  <option key={w.id} value={w.id}>
                    שבוע {w.week} · ריצה {w.index}
                    {w.state === "done" ? " (תחליף)" : ""}
                  </option>
                ))}
              </select>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
