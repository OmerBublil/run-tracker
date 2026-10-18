import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { fitnessSummary, REF_HR, type FitnessPoint } from "../../shared/fitness.ts";
import type { ResolvedWorkout } from "../../shared/types.ts";
import { shortDate } from "../workout-view.ts";

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
const hmm = (s: number) => `${Math.floor(s / 3600)}:${String(Math.round((s % 3600) / 60)).padStart(2, "0")}`;

const HEIGHT = 150;
const TOP = 12;
const BOTTOM = 22;
const AXIS = 40;

/** Pace at heart rate 150 per run: the aerobic fitness line, faster at the top. */
export function FitnessChart({ workouts }: { workouts: ResolvedWorkout[] }) {
  const summary = useMemo(() => fitnessSummary(workouts), [workouts]);
  const { points, trendPerWeek, estimate10k } = summary;
  const latest = points.at(-1);

  return (
    <section className="card" aria-labelledby="fitness-title">
      <header className="card-head">
        <h2 id="fitness-title">הכושר האירובי</h2>
        <span className="card-meta">קצב בדופק {REF_HR}</span>
      </header>
      {!latest ? (
        <p className="card-note">
          יופיע אחרי ריצה עם נתוני דופק וקצב מסטרבה. המדד: באיזה קצב רצים בדופק {REF_HR}. כשהכושר משתפר, אותו דופק
          מביא קצב מהיר יותר.
        </p>
      ) : (
        <>
          <p className="fitness-headline">
            <span className="fitness-number">{mmss(latest.paceAtRef)}</span> לק״מ
          </p>
          <p className="card-note">
            {trendPerWeek == null
              ? `עוד ${3 - points.length} ${3 - points.length === 1 ? "ריצה" : "ריצות"} ותופיע מגמה.`
              : Math.abs(trendPerWeek) < 2
                ? "יציב בשבועות האחרונים."
                : trendPerWeek < 0
                  ? `משתפר: מהיר יותר בכ-${Math.round(-trendPerWeek)} שניות לק״מ בכל שבוע.`
                  : `איטי יותר בכ-${Math.round(trendPerWeek)} שניות לק״מ בשבוע. עייפות, חום או מחלה יכולים להסביר את זה.`}
          </p>
          {points.length >= 2 && <Line points={points} />}
          {estimate10k && (
            <p className="estimate">
              <strong>
                הערכה גסה ל-10 ק״מ: {hmm(estimate10k.low)}–{hmm(estimate10k.high)}
              </strong>
              <span>
                אם המרוץ היה היום, בדופק של כ-{estimate10k.raceHr}. ההערכה תשתנה הרבה עד המרוץ, ואין לרדוף אחריה באימונים.
              </span>
            </p>
          )}
          <details className="chart-table">
            <summary>הצגה כטבלה</summary>
            <table>
              <thead>
                <tr>
                  <th scope="col">תאריך</th>
                  <th scope="col">קצב בדופק {REF_HR}</th>
                </tr>
              </thead>
              <tbody>
                {points.map((p) => (
                  <tr key={p.workoutId}>
                    <th scope="row">{shortDate(p.date)}</th>
                    <td>{mmss(p.paceAtRef)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      )}
    </section>
  );
}

function Line({ points }: { points: FitnessPoint[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(300);
  const [hover, setHover] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(240, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const paces = points.map((p) => p.paceAtRef);
  const lo = Math.floor((Math.min(...paces) - 15) / 30) * 30;
  const hi = Math.ceil((Math.max(...paces) + 15) / 30) * 30;
  const days = points.map((p) => Date.parse(p.date));
  const first = Math.min(...days);
  const span = Math.max(Math.max(...days) - first, 86_400_000);
  const plotRight = width - AXIS;
  // Right to left like the other charts: the first run sits by the axis on the right.
  const x = (i: number) => plotRight - 12 - ((days[i] - first) / span) * (plotRight - 24);
  // Faster (smaller) pace at the top.
  const y = (pace: number) => TOP + ((pace - lo) / (hi - lo)) * (HEIGHT - TOP - BOTTOM);
  const ticks = Array.from({ length: Math.floor((hi - lo) / 30) + 1 }, (_, i) => lo + i * 30);
  const path = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.paceAtRef).toFixed(1)}`).join("");
  const active = hover != null ? points[hover] : null;

  return (
    <div className="fitness-box" ref={box} onMouseLeave={() => setHover(null)}>
      <svg width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} role="img" aria-label="קצב בדופק 150 לאורך הריצות. הנתונים בטבלה.">
        {ticks.map((t) => (
          <g key={t}>
            <line className="grid" x1={0} x2={plotRight} y1={y(t)} y2={y(t)} />
            <text className="axis" x={width - 2} y={y(t)} dy="0.32em" textAnchor="end">
              {mmss(t)}
            </text>
          </g>
        ))}
        <path className="fitness-line" d={path} />
        {points.map((p, i) => (
          <g key={p.workoutId} onMouseEnter={() => setHover(i)}>
            <circle className="hit" cx={x(i)} cy={y(p.paceAtRef)} r={14} />
            <circle className="fitness-dot" cx={x(i)} cy={y(p.paceAtRef)} r={hover === i ? 6 : 4.5} />
          </g>
        ))}
        <text className="axis" x={x(0)} y={HEIGHT - 4} textAnchor="end">
          {shortDate(points[0].date)}
        </text>
        <text className="axis" x={x(points.length - 1)} y={HEIGHT - 4} textAnchor="start">
          {shortDate(points.at(-1)!.date)}
        </text>
      </svg>
      {active && (
        <div className="chart-tip" style={{ right: `${Math.min(Math.max(width - x(hover!) - 70, 0), width - 150)}px`, top: `${Math.max(y(active.paceAtRef) - 52, 0)}px`, minInlineSize: "140px" }}>
          <strong>{shortDate(active.date)}</strong>
          <span>
            {mmss(active.paceAtRef)} לק״מ בדופק {REF_HR}
          </span>
        </div>
      )}
    </div>
  );
}
