import { useEffect, useRef, useState } from "react";
import { resultOf } from "../../shared/format.ts";
import { zoneSplit, type ZoneSplit } from "../../shared/heart-rate.ts";
import { checkTarget, type TargetCheck } from "../../shared/targets.ts";
import { EARLY_START_DAYS, type Activity, type Dashboard, type Plan, type ResolvedWorkout } from "../../shared/types.ts";
import type { LogPatch } from "../api.ts";
import {
  activityLabel,
  duration,
  KIND_LABEL,
  kindOf,
  km,
  STATE_LABEL,
  stepsOf,
  targetText,
  VERDICT,
  weekdayDate,
  weekRange,
} from "../workout-view.ts";
import { DebriefNote } from "./debrief-card.tsx";
import { ManualLogForm } from "./manual-log-form.tsx";
import { RunAnalysis } from "./run-analysis.tsx";

interface Props {
  workout: ResolvedWorkout | null;
  data: Dashboard;
  onLog: (id: string, patch: LogPatch) => Promise<void>;
  /** Undo an approved coach change to this workout. */
  onRevert: (id: string) => Promise<void>;
  /** Replace the workout's text by hand. */
  onEdit: (id: string, description: string) => Promise<void>;
  onClose: () => void;
}

/** A workout's details, results and logging, sliding up from the bottom on a phone. */
export function WorkoutSheet({ workout, data, onLog, onRevert, onEdit, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (workout && !d.open) d.showModal();
    if (!workout && d.open) d.close();
  }, [workout]);

  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-labelledby="sheet-title"
      onClose={onClose}
      onClick={(e) => {
        // A tap on the backdrop (outside the sheet's box) closes it.
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {workout && (
        <SheetBody
          key={workout.id}
          w={workout}
          data={data}
          hrZone={data.plan?.hrZone ?? null}
          linkable={linkableFor(workout, data)}
          onLog={(patch) => onLog(workout.id, patch)}
          onRevert={() => onRevert(workout.id)}
          onEdit={(text) => onEdit(workout.id, text)}
          onClose={onClose}
        />
      )}
    </dialog>
  );
}

const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const addWeek = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10);

/** Runs from the same week that are not already on this workout, unmatched first. */
function linkableFor(w: ResolvedWorkout, data: Dashboard): Activity[] {
  if (!w.weekStart) return [];
  const to = addWeek(w.weekStart);
  const from = w.week === 1 ? addDays(w.weekStart, -EARLY_START_DAYS) : w.weekStart;
  const inWeek = (a: Activity) => a.startLocal.slice(0, 10) >= from && a.startLocal.slice(0, 10) < to;
  const others = data.workouts.filter((o) => o.id !== w.id && o.activity && inWeek(o.activity)).map((o) => o.activity!);
  return [...data.unmatched.filter(inWeek), ...others];
}

interface BodyProps {
  w: ResolvedWorkout;
  data: Dashboard;
  hrZone: Plan["hrZone"];
  linkable: Activity[];
  onLog: (patch: LogPatch) => Promise<void>;
  onRevert: () => Promise<void>;
  onEdit: (description: string) => Promise<void>;
  onClose: () => void;
}

function SheetBody({ w, data, hrZone, linkable, onLog, onRevert, onEdit, onClose }: BodyProps) {
  const [editingManual, setEditingManual] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const kind = kindOf(w);
  const result = resultOf(w);

  return (
    <div className={`sheet-body kind-${kind}`}>
      <span className="sheet-grip" aria-hidden="true" />
      <header className="sheet-head">
        <div>
          <p className="sheet-eyebrow">
            שבוע {w.week}
            {w.weekStart && ` · ${weekRange(w.weekStart)}`}
          </p>
          <h2 id="sheet-title">
            ריצה {w.index} · {KIND_LABEL[kind]}
            {w.status === "optional" && <span className="tag tag-optional">אופציונלי</span>}
          </h2>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="סגירה">
          ✕
        </button>
      </header>

      <div className="sheet-chips">
        <span className={`row-chip chip-${w.state}`}>
          {w.state === "done" && result ? `בוצע ${weekdayDate(result.date)}` : STATE_LABEL[w.state]}
        </span>
        {w.target && <span className="target-chip">יעד {targetText(w.target)}</span>}
      </div>

      <DebriefNote data={data} workout={w} />

      {result && (
        <ResultStats
          result={result}
          check={checkTarget(w.target, result)}
          hrZone={kind === "quality" ? null : hrZone}
          source={w.matchedBy}
          activity={w.activity}
        />
      )}

      <RunAnalysis workout={w} hrZone={hrZone} />

      <section className="sheet-section" aria-labelledby="sheet-steps">
        <div className="steps-head">
          <h3 id="sheet-steps">מה עושים</h3>
          {draft == null && (
            <button type="button" className="btn ghost small" onClick={() => setDraft(w.description)}>
              עריכת האימון
            </button>
          )}
        </div>
        {draft != null && (
          <form
            className="edit-workout"
            onSubmit={(e) => {
              e.preventDefault();
              if (draft.trim() && draft.trim() !== w.description) void onEdit(draft.trim()).then(() => setDraft(null));
              else setDraft(null);
            }}
          >
            <label className="field">
              <span>השלבים מופרדים בחץ →, למשל: 5 דק׳ הליכה → 6 פעמים: 3 דק׳ ריצה קלה + 2 דק׳ הליכה → 5 דק׳ הליכה</span>
              <textarea rows={3} value={draft} onChange={(e) => setDraft(e.target.value)} />
            </label>
            <div className="manual-actions">
              <button type="submit" className="btn primary">
                שמירה
              </button>
              <button type="button" className="btn ghost" onClick={() => setDraft(null)}>
                ביטול
              </button>
            </div>
          </form>
        )}
        {w.originalDescription != null && (
          <div className="edited-note">
            <p>
              <strong>{w.editReason && w.editReason !== "נערך ידנית" ? `שונה לפי הצעת המאמן (${w.editReason}).` : "נערך ידנית."}</strong>{" "}
              בתוכנית המקורית: {w.originalDescription}
            </p>
            <button type="button" className="btn ghost small" onClick={() => void onRevert()}>
              חזרה לתוכנית המקורית
            </button>
          </div>
        )}
        <ol className="steps">
          {stepsOf(w.description).map((step, i) => (
            <li key={i}>{step}</li>
          ))}
        </ol>
        {(w.intensity || w.rule) && (
          <dl className="guidance">
            {w.intensity && (
              <div>
                <dt>עצימות</dt>
                <dd>{w.intensity}</dd>
              </div>
            )}
            {w.rule && (
              <div>
                <dt>כלל חשוב</dt>
                <dd>{w.rule}</dd>
              </div>
            )}
          </dl>
        )}
      </section>

      <section className="sheet-section" aria-labelledby="sheet-log">
        <h3 id="sheet-log">תיעוד</h3>
        <EffortPicker value={w.log.effort ?? null} onChange={(effort) => onLog({ effort })} />
        <label className="field">
          <span>הערות: האם יכולת לדבר? איך הרגשת?</span>
          <textarea
            defaultValue={w.log.notes ?? ""}
            rows={2}
            onBlur={(e) => {
              if (e.target.value !== (w.log.notes ?? "")) void onLog({ notes: e.target.value });
            }}
          />
        </label>
      </section>

      <section className="sheet-section" aria-labelledby="sheet-actions">
        <h3 id="sheet-actions">{w.activity || w.log.manual ? "הריצה" : "לא נרשמה ריצה"}</h3>
        {editingManual ? (
          <ManualLogForm
            initial={w.log.manual ?? null}
            defaultDate={w.weekStart}
            onCancel={() => setEditingManual(false)}
            onSave={async (manual) => {
              await onLog({ manual, skipped: false });
              setEditingManual(false);
            }}
          />
        ) : (
          <div className="sheet-actions">
            {linkable.length > 0 && (
              <label className="field">
                <span>שיוך ריצה מסטרבה</span>
                <select
                  value=""
                  onChange={(e) => e.target.value && void onLog({ activityId: Number(e.target.value), skipped: false })}
                >
                  <option value="">בחירה…</option>
                  {linkable.map((a) => (
                    <option key={a.id} value={a.id}>
                      {activityLabel(a)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {!w.activity && (
              <button type="button" className="btn ghost block" onClick={() => setEditingManual(true)}>
                {w.log.manual ? "עריכת הרישום הידני" : "רישום ריצה ידני"}
              </button>
            )}
            {w.log.manual && (
              <button type="button" className="btn ghost block" onClick={() => void onLog({ manual: null })}>
                מחיקת הרישום הידני
              </button>
            )}
            {w.activity && (
              <button type="button" className="btn ghost block" onClick={() => void onLog({ activityId: null })}>
                ניתוק הריצה מהאימון
              </button>
            )}
            {w.log.activityId !== undefined && (
              <button type="button" className="btn ghost block" onClick={() => void onLog({ unpin: true })}>
                חזרה להתאמה אוטומטית
              </button>
            )}
            {w.state !== "done" && (
              <button type="button" className="btn ghost block" onClick={() => void onLog({ skipped: !w.log.skipped })}>
                {w.log.skipped ? "ביטול הדילוג" : "דילגתי על האימון הזה"}
              </button>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

function TargetLine({ check }: { check: TargetCheck }) {
  const v = VERDICT[check.verdict];
  const fmt = (n: number) => (check.unit === "km" ? `${km(n)} ק״מ` : `${Math.round(n)} דק׳`);
  return (
    <p className={`target-line tone-${v.tone}`}>
      <strong>{v.text}</strong> · {fmt(check.actual)} מתוך {fmt(check.goal)}
    </p>
  );
}

interface ResultStatsProps {
  result: NonNullable<ReturnType<typeof resultOf>>;
  check: TargetCheck | null;
  hrZone: Plan["hrZone"];
  source: ResolvedWorkout["matchedBy"];
  activity: Activity | null;
}

function ResultStats({ result, check, hrZone, source, activity }: ResultStatsProps) {
  const split = hrZone && activity?.hrHistogram ? zoneSplit(activity.hrHistogram, hrZone) : null;
  let zone: { text: string; tone: string } | null = null;
  if (!split && hrZone && result.avgHr != null) {
    if (result.avgHr > hrZone.max) zone = { text: "דופק ממוצע מעל Zone 2", tone: "warn" };
    else if (result.avgHr < hrZone.min) zone = { text: "דופק ממוצע מתחת ל-Zone 2", tone: "calm" };
    else zone = { text: "דופק ממוצע בתוך Zone 2", tone: "good" };
  }
  return (
    <div className="result">
      {check && <TargetLine check={check} />}
      <dl className="stats">
        <div>
          <dt>מרחק</dt>
          <dd>
            {km(result.distanceKm)} <small>ק״מ</small>
          </dd>
        </div>
        <div>
          <dt>זמן</dt>
          <dd>{duration(result.minutes)}</dd>
        </div>
        <div>
          <dt>קצב</dt>
          <dd>
            {result.pace || "–"} <small>לק״מ</small>
          </dd>
        </div>
        <div>
          <dt>דופק</dt>
          <dd>
            {result.avgHr ?? "–"}
            {result.maxHr != null && <small> / {result.maxHr}</small>}
          </dd>
        </div>
      </dl>
      {split && <ZoneBar split={split} />}
      <p className="result-meta">
        {zone && <span className={`zone zone-${zone.tone}`}>{zone.text}</span>}
        {activity ? (
          <a href={`https://www.strava.com/activities/${activity.id}`} target="_blank" rel="noreferrer">
            פתיחה בסטרבה{source === "manual" ? " (שויך ידנית)" : ""}
          </a>
        ) : (
          <span>רישום ידני</span>
        )}
      </p>
    </div>
  );
}

function ZoneBar({ split }: { split: ZoneSplit }) {
  const pct = (s: number) => Math.round((s / split.total) * 100);
  const parts = [
    { key: "below", seconds: split.below, label: "מתחת" },
    { key: "in", seconds: split.inZone, label: "בתוך Zone 2" },
    { key: "above", seconds: split.above, label: "מעל" },
  ].filter((p) => p.seconds > 0);
  return (
    <div className="zone-split">
      <div className="zone-bar" aria-hidden="true">
        {parts.map((p) => (
          <span key={p.key} className={`zone-seg seg-${p.key}`} style={{ flexGrow: p.seconds }} />
        ))}
      </div>
      <p className="zone-legend">
        {parts.map((p) => (
          <span key={p.key}>
            <i className={`zone-key seg-${p.key}`} aria-hidden="true" />
            {p.label} {pct(p.seconds)}%
          </span>
        ))}
      </p>
    </div>
  );
}

function EffortPicker({ value, onChange }: { value: number | null; onChange: (v: number | null) => void }) {
  return (
    <fieldset className="effort">
      <legend>תחושת מאמץ (1 קל מאוד, 10 מקסימום)</legend>
      <div className="effort-row">
        {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
          <button
            key={n}
            type="button"
            className={`effort-btn${value === n ? " selected" : ""}`}
            aria-pressed={value === n}
            onClick={() => onChange(value === n ? null : n)}
          >
            {n}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
