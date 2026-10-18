import type { ReadinessLevel } from "../../shared/readiness.ts";
import type { Dashboard } from "../../shared/types.ts";

const LEVEL: Record<ReadinessLevel, { label: string; advice: string; tone: string }> = {
  good: { label: "מוכנות טובה", advice: "אפשר לבצע את האימון כמתוכנן.", tone: "good" },
  watch: { label: "שימו לב", advice: "אפשר להתאמן, בקצב קל ובהקשבה לגוף.", tone: "warn" },
  easy: { label: "כדאי להקל היום", advice: "עדיף להפוך את האימון לריצה קלה וקצרה, או לדחות אותו ביום.", tone: "bad" },
};

/** This morning's Apple Health numbers against the runner's own baseline. */
export function ReadinessCard({ data }: { data: Dashboard }) {
  const r = data.readiness;
  if (!r) return null;
  const level = LEVEL[r.level];
  const cmp = (value: number | null, base: number | null, unit: string) =>
    value == null ? "–" : `${Math.round(value)}${unit}${base != null ? ` (רגיל ${Math.round(base)})` : ""}`;
  return (
    <section className="card readiness" aria-labelledby="readiness-title">
      <header className="card-head">
        <h2 id="readiness-title">מוכנות הבוקר</h2>
        <span className={`readiness-badge badge-${level.tone}`}>{level.label}</span>
      </header>
      <dl className="tiles readiness-tiles">
        <div>
          <dt>HRV</dt>
          <dd>{cmp(r.today.hrv, r.baseline.hrv, "")}</dd>
        </div>
        <div>
          <dt>דופק במנוחה</dt>
          <dd>{cmp(r.today.restingHr, r.baseline.restingHr, "")}</dd>
        </div>
        <div>
          <dt>שינה</dt>
          <dd>{r.today.sleepHours != null ? `${r.today.sleepHours.toFixed(1)} ש׳` : "–"}</dd>
        </div>
      </dl>
      <p className="card-note">
        {r.reasons.length ? `${r.reasons.join(" · ")}. ` : ""}
        {level.advice}
        {r.baseline.days < 3 && " ההשוואה ל\"רגיל\" תתחיל אחרי 3 בקרים."}
      </p>
    </section>
  );
}
