import { resultOf } from "../../shared/format.ts";
import { checkTarget } from "../../shared/targets.ts";
import type { ResolvedWorkout } from "../../shared/types.ts";
import { KIND_LABEL, kindOf, resultLine, STATE_LABEL, targetText, VERDICT, weekdayDate } from "../workout-view.ts";

/** One workout as a tappable row; the details open in a sheet. */
export function WorkoutRow({ workout: w, onOpen }: { workout: ResolvedWorkout; onOpen: () => void }) {
  const kind = kindOf(w);
  const result = resultOf(w);
  const check = checkTarget(w.target, result);
  const line = resultLine(w);

  return (
    <button type="button" className={`row kind-${kind} state-${w.state}`} onClick={onOpen}>
      <span className="row-status" aria-hidden="true">
        {w.state === "done" ? "✓" : w.state === "skipped" ? "–" : w.index}
      </span>
      <span className="row-main">
        <span className="row-title">
          ריצה {w.index} · {KIND_LABEL[kind]}
          {w.status === "optional" && <span className="row-optional"> (אופציונלי)</span>}
          {w.originalDescription != null && <span className="row-optional"> · שונה</span>}
        </span>
        <span className="row-sub">
          {line ?? (w.target ? `יעד ${targetText(w.target)}` : w.type)}
          {check && <span className={`row-verdict tone-${VERDICT[check.verdict].tone}`}> · {VERDICT[check.verdict].text}</span>}
        </span>
      </span>
      <span className={`row-chip chip-${w.state}`}>
        {w.state === "done" && result
          ? weekdayDate(result.date)
          : (w.state === "current" || w.state === "upcoming") && w.plannedDate
            ? weekdayDate(w.plannedDate)
            : STATE_LABEL[w.state]}
      </span>
      <span className="row-chevron" aria-hidden="true">
        ‹
      </span>
    </button>
  );
}
