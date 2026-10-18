/**
 * The workout text as a sequence of planned blocks, e.g. "5 דק׳ הליכה → 5 פעמים: 3 דק׳ ריצה קלה +
 * 2 דק׳ הליכה → 5 דק׳ הליכה" becomes walk 5, then run 3 / walk 2 five times, then walk 5.
 */

/** "easy" is a block that may be either (a gentle warm-up jog, "הליכה/ריצה קלה" recovery, run-walk as needed). */
export type BlockKind = "run" | "walk" | "easy";

export interface PlannedBlock {
  kind: BlockKind;
  minutes: number | null;
  km: number | null;
  /** 1-based repetition number when the block is part of "N×(…)". */
  rep: number | null;
  label: string;
}

const NUM = String.raw`(\d+(?:\.\d+)?)(?:\s*[–-]\s*(\d+(?:\.\d+)?))?`;
const MINUTES = new RegExp(`${NUM}\\s*דק`);
const KM = new RegExp(`${NUM}\\s*(?:ק[״"']?מ|km)`, "i");
const REPEAT = /(\d+)\s*(?:×|x|פעמים)\s*:?\s*\(?/i;

const value = (from: string, to: string | undefined) => (to ? (Number(from) + Number(to)) / 2 : Number(from));

/** Drops alternatives ("… או 5 דק׳ ריצה/1 דק׳ הליכה") and side notes after "," or ";". */
const mainPart = (step: string) => step.split(/\sאו\s|[,;]/)[0];

export function kindOf(text: string): BlockKind {
  const walk = /הליכה/.test(text);
  const run = /ריצה|רץ|קלות|מהיר|מאמץ|מרוץ|קצב/.test(text);
  if (walk && run) return "easy";
  if (walk) return "walk";
  // "חימום קל", "שחרור", or a bare "3 דק׳ קל" recovery after a fast block.
  if (/חימום|שחרור|(^|\s)קל(\s|$)/.test(text) && !run) return "easy";
  return "run";
}

function block(text: string, rep: number | null): PlannedBlock | null {
  const km = text.match(KM);
  const min = text.match(MINUTES);
  if (!km && !min) return null;
  return {
    kind: kindOf(text),
    minutes: km ? null : value(min![1], min![2]),
    km: km ? value(km[1], km[2]) : null,
    rep,
    label: text.trim().replace(/\)$/, ""),
  };
}

export function plannedBlocks(description: string): PlannedBlock[] {
  const blocks: PlannedBlock[] = [];
  for (const raw of description.split("→")) {
    const step = mainPart(raw.replace(/^[^:]*יום המרוץ:/, ""));
    const repeat = step.match(REPEAT);
    if (repeat && !KM.test(step)) {
      const inner = step.slice(repeat.index! + repeat[0].length).replace(/\)\s*$/, "");
      const parts = inner.split("+").map((p) => p.trim());
      for (let rep = 1; rep <= Number(repeat[1]); rep++) {
        for (const part of parts) {
          const b = block(part, rep);
          if (b) blocks.push(b);
        }
      }
      continue;
    }
    const b = block(step, null);
    if (b) blocks.push(b);
  }
  return blocks;
}
