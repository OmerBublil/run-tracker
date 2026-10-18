import { resultOf } from "../../shared/format.ts";
import { checkTarget } from "../../shared/targets.ts";
import type { Dashboard } from "../../shared/types.ts";
import { daysUntil, km } from "../workout-view.ts";
import { FitnessChart } from "./fitness-chart.tsx";
import { VolumeChart } from "./volume-chart.tsx";

export function ProgressTab({ data, onWeek }: { data: Dashboard; onWeek: (week: number) => void }) {
  const required = data.workouts.filter((w) => w.status === "planned");
  const done = data.workouts.filter((w) => w.state === "done");
  const requiredDone = required.filter((w) => w.state === "done").length;
  const pastRequired = required.filter((w) => w.state === "done" || w.state === "missed").length;
  const totalKm = done.reduce((sum, w) => sum + (resultOf(w)?.distanceKm ?? 0), 0);
  const pct = required.length ? Math.round((requiredDone / required.length) * 100) : 0;
  const checks = done.map((w) => checkTarget(w.target, resultOf(w))).filter((c) => c != null);
  const onTarget = checks.filter((c) => c.verdict !== "short").length;
  const raceIn = data.settings.raceDate ? daysUntil(data.settings.raceDate) : null;

  return (
    <>
      <section className="card progress-card" aria-labelledby="progress-title">
        <h2 id="progress-title" className="visually-hidden">
          התקדמות
        </h2>
        <div className="progress-top">
          <span className="progress-pct">{pct}%</span>
          <span className="card-meta">
            {requiredDone} מתוך {required.length} אימוני חובה
          </span>
        </div>
        <div className="progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="התקדמות בתוכנית">
          <span style={{ inlineSize: `${pct}%` }} />
        </div>
        <dl className="tiles">
          <div>
            <dt>ק״מ שנרשמו</dt>
            <dd>{km(Math.round(totalKm * 10) / 10)}</dd>
          </div>
          <div>
            <dt>ריצות</dt>
            <dd>{done.length}</dd>
          </div>
          <div>
            <dt>עקביות</dt>
            <dd>{pastRequired ? Math.round((requiredDone / pastRequired) * 100) : 100}%</dd>
          </div>
          <div>
            <dt>עמידה ביעד</dt>
            <dd>{checks.length ? `${onTarget}/${checks.length}` : "–"}</dd>
          </div>
          <div>
            <dt>עד המרוץ</dt>
            <dd>{raceIn == null ? "–" : raceIn < 0 ? "✓" : `${raceIn} ימים`}</dd>
          </div>
          <div>
            <dt>שבוע</dt>
            <dd>
              {data.currentWeek ?? "–"}/{data.workouts.at(-1)?.week ?? 0}
            </dd>
          </div>
        </dl>
      </section>

      <FitnessChart workouts={data.workouts} />

      <VolumeChart workouts={data.workouts} currentWeek={data.currentWeek} />

      <WeekGrid data={data} onWeek={onWeek} />
    </>
  );
}

function WeekGrid({ data, onWeek }: { data: Dashboard; onWeek: (week: number) => void }) {
  const weeks = [...new Set(data.workouts.map((w) => w.week))];
  return (
    <section className="card" aria-labelledby="grid-title">
      <header className="card-head">
        <h2 id="grid-title">שבוע אחרי שבוע</h2>
        <span className="card-meta">נקודה מלאה = ריצה שבוצעה</span>
      </header>
      <div className="week-grid">
        {weeks.map((week) => {
          const ws = data.workouts.filter((w) => w.week === week);
          const done = ws.filter((w) => w.state === "done").length;
          const missed = ws.some((w) => w.state === "missed" && w.status === "planned");
          const status = done === ws.length ? "full" : done > 0 ? "part" : missed ? "missed" : "empty";
          return (
            <button
              key={week}
              type="button"
              className={`grid-cell grid-${status}${week === data.currentWeek ? " grid-current" : ""}`}
              aria-label={`שבוע ${week}: ${done} מתוך ${ws.length} בוצעו. פתיחה בתוכנית`}
              onClick={() => onWeek(week)}
            >
              <span>{week}</span>
              <i aria-hidden="true">
                {ws.map((w) => (
                  <b key={w.id} className={w.state === "done" ? "on" : ""} />
                ))}
              </i>
            </button>
          );
        })}
      </div>
    </section>
  );
}
