import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { paceText } from "../../shared/format.ts";
import type { ResolvedWorkout } from "../../shared/types.ts";
import { weeklyVolume } from "../../shared/volume.ts";
import { km } from "../workout-view.ts";

const HEIGHT = 190;
const TOP = 14;
const BOTTOM = 26;
const AXIS = 34; // room for the y labels on the start (right) side
const END_PAD = 6;
const MAX_COL = 24;

function niceStep(max: number): number {
  for (const step of [15, 30, 60, 90, 120]) if (max / step <= 5) return step;
  return 180;
}

/** Column path with a 4px rounded top and a square base. */
function column(x: number, y: number, w: number, h: number): string {
  const r = Math.min(4, h, w / 2);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

export function VolumeChart({ workouts, currentWeek }: { workouts: ResolvedWorkout[]; currentWeek: number | null }) {
  const { weeks, pace } = useMemo(() => weeklyVolume(workouts), [workouts]);
  const box = useRef<HTMLDivElement>(null);
  // Starts narrow so the first render never pushes the layout wider than a phone; the observer sets the real width.
  const [width, setWidth] = useState(300);
  const [hover, setHover] = useState<number | null>(null);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.max(260, Math.round(entry.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  if (weeks.length === 0) return null;

  const max = Math.max(1, ...weeks.map((w) => Math.max(w.plannedMin, w.doneMin)));
  const step = niceStep(max);
  const yMax = Math.ceil(max / step) * step;
  const plotH = HEIGHT - TOP - BOTTOM;
  const y = (v: number) => TOP + plotH - (v / yMax) * plotH;
  const ticks = Array.from({ length: yMax / step + 1 }, (_, i) => i * step);

  // Right-to-left: week 1 sits next to the axis on the right, like the week rail above.
  const plotStart = width - AXIS;
  const band = (plotStart - END_PAD) / weeks.length;
  const colW = Math.min(MAX_COL, Math.max(4, band * 0.58));
  const center = (i: number) => plotStart - band * (i + 0.5);
  const labelEvery = band >= 20 ? 1 : 2;

  const active = hover != null ? weeks[hover] : null;
  const totalDone = weeks.reduce((s, w) => s + w.doneMin, 0);

  return (
    <section className="panel chart-panel" aria-labelledby="volume-title">
      <header className="chart-head">
        <div>
          <h2 id="volume-title">נפח שבועי</h2>
          <p className="muted">דקות ריצה בכל שבוע מול מה שהתוכנית מבקשת</p>
        </div>
        <ul className="legend">
          <li>
            <span className="swatch swatch-done" aria-hidden="true" />
            בוצע
          </li>
          <li>
            <span className="swatch swatch-target" aria-hidden="true" />
            מתוכנן
          </li>
        </ul>
      </header>

      <div className="chart-box" ref={box} onMouseLeave={() => setHover(null)}>
        <svg
          width={width}
          height={HEIGHT}
          viewBox={`0 0 ${width} ${HEIGHT}`}
          role="img"
          aria-label={`נפח שבועי: ${Math.round(totalDone)} דקות ריצה עד כה. הנתונים המלאים בטבלה שמתחת.`}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line className="grid" x1={END_PAD} x2={plotStart} y1={y(t)} y2={y(t)} />
              <text className="axis" x={width - 2} y={y(t)} dy="0.32em" textAnchor="end">
                {t}
              </text>
            </g>
          ))}

          {weeks.map((w, i) => {
            const cx = center(i);
            const h = y(0) - y(w.doneMin);
            const isCurrent = w.week === currentWeek;
            const showLabel = isCurrent || i % labelEvery === 0;
            return (
              <g key={w.week} className={hover === i ? "is-hover" : undefined}>
                {w.doneMin > 0 && <path className="bar-done" d={column(cx - colW / 2, y(w.doneMin), colW, h)} />}
                {w.plannedMin > 0 && (
                  <line
                    className="target-tick"
                    x1={cx - colW / 2 - 3}
                    x2={cx + colW / 2 + 3}
                    y1={y(w.plannedMin)}
                    y2={y(w.plannedMin)}
                  />
                )}
                {showLabel && (
                  <text className={`axis${isCurrent ? " axis-current" : ""}`} x={cx} y={HEIGHT - 8} textAnchor="middle">
                    {w.week}
                  </text>
                )}
                <rect
                  className="hit"
                  x={cx - band / 2}
                  y={TOP}
                  width={band}
                  height={plotH + 6}
                  onMouseEnter={() => setHover(i)}
                />
              </g>
            );
          })}
        </svg>

        {active && (
          <div
            className="chart-tip"
            style={{
              right: `${Math.min(Math.max(width - center(hover!) - 90, 0), width - 180)}px`,
              insetBlockStart: `${Math.max(y(Math.max(active.doneMin, active.plannedMin)) - 64, 0)}px`,
            }}
          >
            <strong>שבוע {active.week}</strong>
            <span>
              בוצע: {active.doneMin} דק׳ · {km(active.doneKm)} ק״מ
            </span>
            <span>מתוכנן: כ-{active.plannedMin} דק׳</span>
          </div>
        )}
      </div>

      <p className="chart-note">
        קטעי מרחק בתוכנית מומרים לדקות לפי הקצב שלך ({paceText(pace, 1)} לק״מ).
      </p>

      <details className="chart-table">
        <summary>הצגה כטבלה</summary>
        <table>
          <thead>
            <tr>
              <th scope="col">שבוע</th>
              <th scope="col">מתוכנן (דק׳)</th>
              <th scope="col">בוצע (דק׳)</th>
              <th scope="col">ק״מ</th>
              <th scope="col">ריצות</th>
            </tr>
          </thead>
          <tbody>
            {weeks.map((w) => (
              <tr key={w.week}>
                <th scope="row">{w.week}</th>
                <td>{w.plannedMin}</td>
                <td>{w.doneMin}</td>
                <td>{km(w.doneKm)}</td>
                <td>{w.runs}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}
