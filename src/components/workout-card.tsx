import { useState } from "react";
import { resultOf } from "../../shared/format.ts";
import { zoneSplit, type ZoneSplit } from "../../shared/heart-rate.ts";
import { checkTarget, type Target, type TargetCheck } from "../../shared/targets.ts";
import type { Activity, Plan, ResolvedWorkout } from "../../shared/types.ts";
import type { LogPatch } from "../api.ts";
import {
  activityLabel,
  duration,
  KIND_LABEL,
  kindOf,
  km,
  STATE_LABEL,
  stepsOf,
  weekdayDate,
} from "../workout-view.ts";
import { ManualLogForm } from "./manual-log-form.tsx";

interface Props {
  workout: ResolvedWorkout;
  hrZone: Plan["hrZone"];
  linkable: Activity[];
  onLog: (patch: LogPatch) => Promise<void>;
}

export function WorkoutCard({ workout: w, hrZone, linkable, onLog }: Props) {
  const [open, setOpen] = useState(false);
  const [editingManual, setEditingManual] = useState(false);
  const kind = kindOf(w);
  const result = resultOf(w);
  const optional = w.status === "optional";

  return (
    <article className={`workout kind-${kind} state-${w.state}`} aria-labelledby={`${w.id}-title`}>
      <header className="workout-head">
        <span className="kind-dot" aria-hidden="true" />
        <div className="workout-title">
          <h4 id={`${w.id}-title`}>
            ריצה {w.index} · {KIND_LABEL[kind]}
            {optional && <span className="tag tag-optional">אופציונלי</span>}
          </h4>
          <p className="workout-type">
            {w.type}
            {w.target && <span className="target-chip">יעד {targetText(w.target)}</span>}
          </p>
        </div>
        <span className={`state-chip chip-${w.state}`}>
          {w.state === "done" && result ? weekdayDate(result.date) : STATE_LABEL[w.state]}
        </span>
      </header>

      <ol className="steps">
        {stepsOf(w.description).map((step, i) => (
          <li key={i}>{step}</li>
        ))}
      </ol>

      {result && (
        <ResultStats
          result={result}
          check={checkTarget(w.target, result)}
          hrZone={kind === "quality" ? null : hrZone}
          source={w.matchedBy}
          activity={w.activity}
        />
      )}

      {w.log.effort != null || w.log.notes ? (
        <p className="log-line">
          {w.log.effort != null && <span className="effort-pill">מאמץ {w.log.effort}/10</span>}
          {w.log.notes && <span className="note-text">{w.log.notes}</span>}
        </p>
      ) : null}

      <button
        type="button"
        className="link-button"
        aria-expanded={open}
        aria-controls={`${w.id}-panel`}
        onClick={() => setOpen(!open)}
      >
        {open ? "סגירה" : "עצימות, תיעוד ועריכה"}
      </button>

      {open && (
        <div className="workout-panel" id={`${w.id}-panel`}>
          {(w.intensity || w.rule) && (
            <dl className="guidance">
              {w.intensity && (
                <>
                  <dt>עצימות</dt>
                  <dd>{w.intensity}</dd>
                </>
              )}
              {w.rule && (
                <>
                  <dt>כלל חשוב</dt>
                  <dd>{w.rule}</dd>
                </>
              )}
            </dl>
          )}

          <EffortPicker value={w.log.effort ?? null} onChange={(effort) => onLog({ effort })} />

          <label className="field">
            <span>הערות (האם יכולת לדבר? איך הרגשת?)</span>
            <textarea
              defaultValue={w.log.notes ?? ""}
              rows={2}
              onBlur={(e) => {
                if (e.target.value !== (w.log.notes ?? "")) void onLog({ notes: e.target.value });
              }}
            />
          </label>

          {editingManual ? (
            <ManualLogForm
              initial={w.log.manual ?? null}
              defaultDate={w.weekStart}
              onCancel={() => setEditingManual(false)}
              onSave={async (manual) => {
                await onLog({ manual });
                setEditingManual(false);
              }}
            />
          ) : (
            <div className="actions">
              {linkable.length > 0 && (
                <label className="field inline">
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
                <button type="button" className="btn ghost" onClick={() => setEditingManual(true)}>
                  {w.log.manual ? "עריכת רישום ידני" : "רישום ידני"}
                </button>
              )}
              {w.log.manual && (
                <button type="button" className="btn ghost" onClick={() => void onLog({ manual: null })}>
                  מחיקת רישום ידני
                </button>
              )}
              {w.activity && (
                <button type="button" className="btn ghost" onClick={() => void onLog({ activityId: null })}>
                  ניתוק הריצה
                </button>
              )}
              {w.log.activityId !== undefined && (
                <button type="button" className="btn ghost" onClick={() => void onLog({ unpin: true })}>
                  חזרה להתאמה אוטומטית
                </button>
              )}
              {w.state !== "done" && (
                <button type="button" className="btn ghost" onClick={() => void onLog({ skipped: !w.log.skipped })}>
                  {w.log.skipped ? "ביטול דילוג" : "סימון כדילוג"}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </article>
  );
}

function targetText(t: Target): string {
  return t.km != null ? `${km(t.km)} ק״מ` : `כ-${Math.round(t.minutes)} דק׳`;
}

const VERDICT: Record<TargetCheck["verdict"], { text: string; tone: string }> = {
  hit: { text: "עמד ביעד", tone: "good" },
  short: { text: "קצר מהיעד", tone: "warn" },
  over: { text: "מעבר ליעד", tone: "calm" },
};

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
    if (result.avgHr > hrZone.max) zone = { text: "מעל Zone 2", tone: "warn" };
    else if (result.avgHr < hrZone.min) zone = { text: "מתחת ל-Zone 2", tone: "calm" };
    else zone = { text: "בתוך Zone 2", tone: "good" };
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
            {activity.name} בסטרבה{source === "manual" ? " (שויך ידנית)" : ""}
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
      <legend>תחושת מאמץ 1–10</legend>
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
