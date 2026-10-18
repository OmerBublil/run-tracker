import { resultOf } from "../../shared/format.ts";
import { checkTarget } from "../../shared/targets.ts";
import type { Activity, Dashboard, ResolvedWorkout, WeekInfo } from "../../shared/types.ts";
import type { LogPatch } from "../api.ts";
import { activityLabel, daysUntil, km, weekRange } from "../workout-view.ts";
import { WorkoutCard } from "./workout-card.tsx";

export function Overview({ data }: { data: Dashboard }) {
  const required = data.workouts.filter((w) => w.status === "planned");
  const done = data.workouts.filter((w) => w.state === "done");
  const requiredDone = required.filter((w) => w.state === "done").length;
  const pastRequired = required.filter((w) => w.state === "done" || w.state === "missed").length;
  const totalKm = done.reduce((sum, w) => sum + (resultOf(w)?.distanceKm ?? 0), 0);
  const raceIn = data.settings.raceDate ? daysUntil(data.settings.raceDate) : null;
  const pct = required.length ? Math.round((requiredDone / required.length) * 100) : 0;
  const lastWeek = data.workouts.at(-1)?.week ?? 0;
  const checks = done.map((w) => checkTarget(w.target, resultOf(w))).filter((c) => c != null);
  const onTarget = checks.filter((c) => c.verdict !== "short").length;

  return (
    <section className="overview" aria-label="סיכום">
      <div className="stat hero">
        <span className="stat-label">התקדמות בתוכנית</span>
        <span className="stat-value">{pct}%</span>
        <div className="progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="התקדמות">
          <span style={{ inlineSize: `${pct}%` }} />
        </div>
        <span className="stat-sub">
          {requiredDone} מתוך {required.length} אימוני חובה
        </span>
      </div>
      <div className="stat">
        <span className="stat-label">שבוע</span>
        <span className="stat-value">
          {data.currentWeek ?? "–"}
          <small> / {lastWeek}</small>
        </span>
        <span className="stat-sub">{data.currentWeek ? "השבוע הנוכחי" : "התוכנית לא פעילה כרגע"}</span>
      </div>
      <div className="stat">
        <span className="stat-label">עד המרוץ</span>
        <span className="stat-value">
          {raceIn == null ? "–" : raceIn < 0 ? "✓" : raceIn}
          {raceIn != null && raceIn >= 0 && <small> ימים</small>}
        </span>
        <span className="stat-sub">{raceIn == null ? "לא נקבע תאריך" : raceIn < 0 ? "המרוץ מאחוריך" : "תאריך המרוץ נקבע"}</span>
      </div>
      <div className="stat">
        <span className="stat-label">נרשמו</span>
        <span className="stat-value">
          {km(Math.round(totalKm * 10) / 10)}
          <small> ק״מ</small>
        </span>
        <span className="stat-sub">
          {done.length} ריצות · עקביות {pastRequired ? Math.round((requiredDone / pastRequired) * 100) : 100}%
        </span>
        {checks.length > 0 && (
          <span className="stat-sub">
            {onTarget} מתוך {checks.length} הגיעו ליעד
          </span>
        )}
      </div>
    </section>
  );
}

export function WeekRail({ workouts, currentWeek }: { workouts: ResolvedWorkout[]; currentWeek: number | null }) {
  const weeks = [...new Set(workouts.map((w) => w.week))];
  return (
    <nav className="week-rail" aria-label="מעבר לשבוע">
      {weeks.map((week) => {
        const ws = workouts.filter((w) => w.week === week);
        const done = ws.filter((w) => w.state === "done").length;
        const missed = ws.some((w) => w.state === "missed" && w.status === "planned");
        const status = done === ws.length ? "full" : done > 0 ? "part" : missed ? "missed" : "empty";
        return (
          <a
            key={week}
            href={`#week-${week}`}
            className={`rail-cell rail-${status}${week === currentWeek ? " rail-current" : ""}`}
            aria-current={week === currentWeek ? "true" : undefined}
            aria-label={`שבוע ${week}: ${done} מתוך ${ws.length} בוצעו`}
          >
            <span>{week}</span>
            <i aria-hidden="true">
              {ws.map((w) => (
                <b key={w.id} className={w.state === "done" ? "on" : ""} />
              ))}
            </i>
          </a>
        );
      })}
    </nav>
  );
}

interface WeekSectionProps {
  week: number;
  info: WeekInfo | undefined;
  workouts: ResolvedWorkout[];
  data: Dashboard;
  isCurrent: boolean;
  onLog: (id: string, patch: LogPatch) => Promise<void>;
}

export function WeekSection({ week, info, workouts, data, isCurrent, onLog }: WeekSectionProps) {
  const start = workouts[0]?.weekStart;
  const done = workouts.filter((w) => w.state === "done").length;
  return (
    <section id={`week-${week}`} className={`week${isCurrent ? " week-current" : ""}`} aria-labelledby={`week-${week}-title`}>
      <header className="week-head">
        <div>
          <h3 id={`week-${week}-title`}>
            שבוע {week}
            {isCurrent && <span className="tag tag-now">השבוע</span>}
            {info?.note && <span className="tag tag-note">{info.note}</span>}
          </h3>
          {info?.goal && <p className="week-goal">{info.goal}</p>}
        </div>
        <div className="week-meta">
          {start && <span>{weekRange(start)}</span>}
          <span>
            {done}/{workouts.length}
          </span>
        </div>
      </header>
      <div className="workout-grid">
        {workouts.map((w) => (
          <WorkoutCard
            key={w.id}
            workout={w}
            hrZone={data.plan?.hrZone ?? null}
            linkable={linkableFor(w, data)}
            onLog={(patch) => onLog(w.id, patch)}
          />
        ))}
      </div>
    </section>
  );
}

/** Runs from the same week that are not already on this workout, unmatched first. */
function linkableFor(w: ResolvedWorkout, data: Dashboard): Activity[] {
  if (!w.weekStart) return [];
  const from = w.weekStart;
  const to = new Date(Date.parse(`${from}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10);
  const inWeek = (a: Activity) => a.startLocal.slice(0, 10) >= from && a.startLocal.slice(0, 10) < to;
  const others = data.workouts
    .filter((o) => o.id !== w.id && o.activity && inWeek(o.activity))
    .map((o) => o.activity!);
  return [...data.unmatched.filter(inWeek), ...others];
}

export function UnmatchedRuns({ data, onLog }: { data: Dashboard; onLog: (id: string, patch: LogPatch) => Promise<void> }) {
  if (data.unmatched.length === 0) return null;
  return (
    <section className="panel unmatched" aria-labelledby="unmatched-title">
      <h2 id="unmatched-title">ריצות שלא שויכו לאימון</h2>
      <p className="muted">ריצות נוספות מעבר לאימוני השבוע. אפשר לשייך כל אחת לאימון, והיא תחליף את מה שהיה בו.</p>
      <ul>
        {data.unmatched.map((a) => {
          const day = a.startLocal.slice(0, 10);
          const options = data.workouts.filter((w) => w.weekStart && day >= w.weekStart && day < addWeek(w.weekStart));
          return (
            <li key={a.id}>
              <span>{activityLabel(a)}</span>
              <select
                aria-label={`שיוך ${a.name} לאימון`}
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

const addWeek = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10);

export function Tips({ data }: { data: Dashboard }) {
  const tips = data.plan?.tips ?? [];
  if (tips.length === 0) return null;
  return (
    <details className="panel tips">
      <summary>
        <h2>איך לבצע</h2>
        {data.plan?.hrZone && (
          <span className="tag tag-zone">
            Zone 2: {data.plan.hrZone.min}–{data.plan.hrZone.max}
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
