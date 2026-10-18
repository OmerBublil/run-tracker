import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { buildReport, type IntervalReport, type RepResult } from "../../shared/interval-report.ts";
import { plannedBlocks, type PlannedBlock } from "../../shared/plan-steps.ts";
import type { Segment, Series } from "../../shared/segments.ts";
import type { Plan, ResolvedWorkout } from "../../shared/types.ts";

/** "3:05" from seconds. */
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
/** Pace "8:05" from metres and seconds. */
const pace = (m: number, s: number) => (m > 50 ? mmss(s / (m / 1000)) : "–");
const minutesText = (min: number) => (Number.isInteger(min) ? `${min}:00` : mmss(min * 60));

/** How the run went against the plan, from the run's own speed and heart-rate streams. */
export function RunAnalysis({ workout: w, hrZone }: { workout: ResolvedWorkout; hrZone: Plan["hrZone"] }) {
  const segments = w.activity?.segments;
  const series = w.activity?.series;
  const blocks = useMemo(() => plannedBlocks(w.description), [w.description]);
  const report = useMemo(() => (segments ? buildReport(blocks, segments) : null), [blocks, segments]);

  if (!w.activity) return null;
  if (segments === undefined) {
    return (
      <section className="sheet-section" aria-labelledby="analysis-title">
        <h3 id="analysis-title">ניתוח הריצה</h3>
        <p className="card-note">הנתונים המפורטים של הריצה יגיעו בסנכרון הבא.</p>
      </section>
    );
  }
  if (!segments?.length || !report) return null;

  return (
    <section className="sheet-section analysis" aria-labelledby="analysis-title">
      <h3 id="analysis-title">ניתוח הריצה</h3>
      <Summary report={report} />
      <Timeline blocks={blocks} segments={segments} series={series ?? null} report={report} hrZone={hrZone} />
      {report.mode === "intervals" && <RepTable report={report} />}
    </section>
  );
}

function Summary({ report: r }: { report: IntervalReport }) {
  const runPace = pace(r.runDistanceM, r.runS);
  if (r.mode === "continuous") {
    return (
      <p className="analysis-summary">
        <strong>{mmss(r.runS)} דק׳ ריצה</strong> בקצב {runPace}
        {r.walkBreaks > 0 ? ` · ${r.walkBreaks} הפסקות הליכה (${mmss(r.walkBreakS)} דק׳)` : " · בלי הפסקות הליכה"}
        {r.runAvgHr != null && ` · דופק בריצה ${r.runAvgHr}`}
      </p>
    );
  }
  const done = r.reps.length;
  const avg = done ? r.reps.reduce((s, x) => s + x.runS, 0) / done : 0;
  const plannedMin = r.reps.find((x) => x.plannedMin != null)?.plannedMin ?? null;
  return (
    <p className="analysis-summary">
      <strong>
        {done} מתוך {r.plannedReps} קטעי ריצה
      </strong>
      {r.extraReps.length > 0 && <> ועוד {r.extraReps.length === 1 ? "קטע אחד" : `${r.extraReps.length} קטעים`} מעבר לתוכנית</>}
      {done > 0 && (
        <>
          {" "}
          · קטע ממוצע {mmss(avg)}
          {plannedMin != null && ` (בתוכנית ${minutesText(plannedMin)})`}
        </>
      )}{" "}
      · קצב בריצה {runPace}
      {r.runAvgHr != null && ` · דופק בריצה ${r.runAvgHr}`}
    </p>
  );
}

function RepTable({ report: r }: { report: IntervalReport }) {
  const row = (x: RepResult, extra: boolean) => (
    <tr key={x.rep} className={extra ? "rep-extra" : undefined}>
      <th scope="row">{x.rep}</th>
      <td>
        {mmss(x.runS)}
        <small>{x.plannedMin != null ? ` / ${minutesText(x.plannedMin)}` : " נוסף"}</small>
      </td>
      <td>{pace(x.distanceM, x.runS)}</td>
      <td>
        {x.avgHr ?? "–"}
        {x.maxHr != null && <small> / {x.maxHr}</small>}
      </td>
      <td>
        {x.recoveryS != null ? mmss(x.recoveryS) : "–"}
        {x.plannedRecoveryMin != null && <small> / {minutesText(x.plannedRecoveryMin)}</small>}
      </td>
    </tr>
  );
  return (
    <div className="rep-table-wrap">
      <table className="rep-table">
        <caption className="visually-hidden">קטעי הריצה מול התוכנית</caption>
        <thead>
          <tr>
            <th scope="col">#</th>
            <th scope="col">ריצה / תוכנית</th>
            <th scope="col">קצב</th>
            <th scope="col">דופק ממוצע / שיא</th>
            <th scope="col">הליכה אחרי</th>
          </tr>
        </thead>
        <tbody>
          {r.reps.map((x) => row(x, false))}
          {r.extraReps.map((x) => row(x, true))}
        </tbody>
      </table>
      {(r.warmup || r.cooldown) && (
        <p className="card-note">
          {r.warmup && `חימום בהליכה ${mmss(r.warmup.actualS)} (בתוכנית ${minutesText(r.warmup.plannedMin)})`}
          {r.warmup && r.cooldown && " · "}
          {r.cooldown && `שחרור ${mmss(r.cooldown.actualS)} (בתוכנית ${minutesText(r.cooldown.plannedMin)})`}
        </p>
      )}
    </div>
  );
}

const LABEL_W = 44; // row labels on the start (right) side
const ROW_H = 14;
const HR_TOP = 62;
const HR_H = 64;
const AXIS_H = 18;

interface TimelineProps {
  blocks: PlannedBlock[];
  segments: Segment[];
  series: Series | null;
  report: IntervalReport;
  hrZone: Plan["hrZone"];
}

/** Plan above, what happened below, heart rate under both, all on one time axis running right to left. */
function Timeline({ blocks, segments, series, report, hrZone }: TimelineProps) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(300);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(240, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Distance blocks take as long as your running pace in this run says they would.
  const mPerS = report.runS ? report.runDistanceM / report.runS : 1000 / (8.5 * 60);
  const planned = blocks.reduce<{ block: PlannedBlock; start: number; end: number }[]>((acc, block) => {
    const start = acc.at(-1)?.end ?? 0;
    const seconds = block.minutes != null ? block.minutes * 60 : ((block.km ?? 0) * 1000) / mPerS;
    acc.push({ block, start, end: start + seconds });
    return acc;
  }, []);
  const total = Math.max(segments.at(-1)?.end ?? 0, planned.at(-1)?.end ?? 0, 60);

  const plotRight = width - LABEL_W;
  const x = (t: number) => plotRight - (t / total) * plotRight;
  const hasHr = Boolean(series?.hr.some((h) => h != null));
  const height = (hasHr ? HR_TOP + HR_H : 38) + AXIS_H;

  const rates = hasHr ? series!.hr.filter((h): h is number => h != null) : [];
  const lo = Math.min(...rates, hrZone?.min ?? Infinity) - 5;
  const hi = Math.max(...rates, hrZone?.max ?? -Infinity) + 5;
  const y = (h: number) => HR_TOP + HR_H - ((h - lo) / (hi - lo)) * HR_H;
  const hrPath = hasHr
    ? series!.t
        .map((t, i) => (series!.hr[i] == null ? null : `${x(t).toFixed(1)},${y(series!.hr[i]!).toFixed(1)}`))
        .filter(Boolean)
        .map((p, i) => `${i ? "L" : "M"}${p}`)
        .join("")
    : "";
  const ticks = Array.from({ length: Math.floor(total / 300) + 1 }, (_, i) => i * 300);

  return (
    <div className="timeline">
      <ul className="legend">
        <li>
          <span className="swatch swatch-run" aria-hidden="true" />
          ריצה
        </li>
        <li>
          <span className="swatch swatch-walk" aria-hidden="true" />
          הליכה
        </li>
        <li>
          <span className="swatch swatch-easy" aria-hidden="true" />
          לפי הצורך
        </li>
        {hasHr && (
          <li>
            <span className="swatch swatch-hr" aria-hidden="true" />
            דופק
          </li>
        )}
      </ul>
      <div className="timeline-box" ref={box}>
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label="ציר זמן של הריצה מול התוכנית. הפירוט בטבלה.">
          <defs>
            <pattern id="easy-stripes" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="6" height="6" className="fill-walk" />
              <rect width="3" height="6" className="fill-run" />
            </pattern>
          </defs>
          <text className="row-label" x={width - 2} y={4 + ROW_H / 2} dy="0.35em" textAnchor="end">
            תוכנית
          </text>
          <text className="row-label" x={width - 2} y={24 + ROW_H / 2} dy="0.35em" textAnchor="end">
            בפועל
          </text>
          {planned.map(({ block, start, end }, i) => (
            <rect
              key={`p${i}`}
              className={block.kind === "easy" ? "seg-easy" : `fill-${block.kind}`}
              x={x(end) + 1}
              y={4}
              width={Math.max(1, x(start) - x(end) - 2)}
              height={ROW_H}
              rx={3}
            >
              <title>{`${block.label} (${block.minutes != null ? `${block.minutes} דק׳` : `${block.km} ק״מ`})`}</title>
            </rect>
          ))}
          {segments.map((s, i) => (
            <rect
              key={`a${i}`}
              className={`fill-${s.kind}`}
              x={x(s.end) + 1}
              y={24}
              width={Math.max(1, x(s.start) - x(s.end) - 2)}
              height={ROW_H}
              rx={3}
            >
              <title>{`${s.kind === "run" ? "ריצה" : "הליכה"} ${mmss(s.end - s.start)}, קצב ${pace(s.distanceM, s.end - s.start)}${s.avgHr ? `, דופק ${s.avgHr}` : ""}`}</title>
            </rect>
          ))}
          {hasHr && (
            <>
              {hrZone && (
                <>
                  <rect className="zone-band" x={0} y={y(hrZone.max)} width={plotRight} height={y(hrZone.min) - y(hrZone.max)} />
                  <text className="row-label" x={width - 2} y={(y(hrZone.max) + y(hrZone.min)) / 2} dy="0.35em" textAnchor="end">
                    Zone 2
                  </text>
                </>
              )}
              <path className="hr-line" d={hrPath} />
              <text className="axis" x={width - 2} y={HR_TOP + 6} textAnchor="end">
                {Math.round(hi - 5)}
              </text>
              <text className="axis" x={width - 2} y={HR_TOP + HR_H} textAnchor="end">
                {Math.round(lo + 5)}
              </text>
            </>
          )}
          {ticks.map((t) => {
            // Labels near either edge are anchored inward so they are not cut off.
            const at = x(t);
            const anchor = at < 10 ? "start" : at > plotRight - 10 ? "end" : "middle";
            return (
              <text key={t} className="axis" x={Math.max(0, at)} y={height - 4} textAnchor={anchor}>
                {t / 60}
              </text>
            );
          })}
        </svg>
      </div>
      <p className="chart-note">דקות מתחילת הריצה. מעבר עם העכבר (או לחיצה ארוכה) על קטע מראה את הנתונים שלו.</p>
    </div>
  );
}
