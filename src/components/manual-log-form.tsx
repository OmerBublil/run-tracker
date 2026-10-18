import { useState, type FormEvent } from "react";
import type { ManualResult } from "../../shared/types.ts";

interface Props {
  initial: ManualResult | null;
  defaultDate: string | null;
  onSave: (manual: ManualResult) => Promise<void>;
  onCancel: () => void;
}

const num = (v: string) => (v.trim() === "" ? null : Number(v));

/** For a run that never reached Strava, e.g. a treadmill session without the watch. */
export function ManualLogForm({ initial, defaultDate, onSave, onCancel }: Props) {
  const [date, setDate] = useState(initial?.date ?? defaultDate ?? new Date().toISOString().slice(0, 10));
  const [distance, setDistance] = useState(initial?.distanceKm?.toString() ?? "");
  const [minutes, setMinutes] = useState(initial?.minutes?.toString() ?? "");
  const [avgHr, setAvgHr] = useState(initial?.avgHr?.toString() ?? "");
  const [maxHr, setMaxHr] = useState(initial?.maxHr?.toString() ?? "");

  async function submit(e: FormEvent) {
    e.preventDefault();
    await onSave({ date, distanceKm: num(distance), minutes: num(minutes), avgHr: num(avgHr), maxHr: num(maxHr) });
  }

  return (
    <form className="manual-form" onSubmit={submit}>
      <label className="field">
        <span>תאריך</span>
        <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      <label className="field">
        <span>מרחק (ק״מ)</span>
        <input type="number" inputMode="decimal" step="0.01" min="0" value={distance} onChange={(e) => setDistance(e.target.value)} />
      </label>
      <label className="field">
        <span>זמן (דקות)</span>
        <input type="number" inputMode="decimal" step="0.1" min="0" value={minutes} onChange={(e) => setMinutes(e.target.value)} />
      </label>
      <label className="field">
        <span>דופק ממוצע</span>
        <input type="number" inputMode="numeric" min="40" max="230" value={avgHr} onChange={(e) => setAvgHr(e.target.value)} />
      </label>
      <label className="field">
        <span>דופק מרבי</span>
        <input type="number" inputMode="numeric" min="40" max="240" value={maxHr} onChange={(e) => setMaxHr(e.target.value)} />
      </label>
      <div className="actions">
        <button type="submit" className="btn primary">
          שמירה
        </button>
        <button type="button" className="btn ghost" onClick={onCancel}>
          ביטול
        </button>
      </div>
    </form>
  );
}
