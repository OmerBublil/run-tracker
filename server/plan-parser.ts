import type { Plan, Tip, WeekInfo, Workout } from "../shared/types.ts";
import { readWorkbook } from "./xlsx-reader.ts";

type Row = string[];

/** Index of the first header containing any of the keywords, or -1. */
function col(header: Row, ...keywords: string[]): number {
  return header.findIndex((h) => keywords.some((k) => h.includes(k)));
}

function findSheet(sheets: Row[][], required: string[]): Row[] | null {
  return sheets.find((rows) => rows[0] && required.every((k) => col(rows[0], k) >= 0)) ?? null;
}

function toInt(value: string | undefined): number | null {
  const n = Number.parseInt((value ?? "").replace(/[^\d]/g, ""), 10);
  return Number.isFinite(n) ? n : null;
}

function parseWorkouts(rows: Row[]): Workout[] {
  const [h, ...body] = rows;
  const c = {
    week: col(h, "שבוע", "week"),
    index: col(h, "אימון", "workout"),
    type: col(h, "סוג", "type"),
    description: col(h, "מה עושים", "תיאור", "description"),
    intensity: col(h, "עצימות", "intensity"),
    rule: col(h, "כלל", "rule"),
    status: col(h, "מעמד", "status"),
  };
  const out: Workout[] = [];
  for (const r of body) {
    const week = toInt(r[c.week]);
    const index = toInt(r[c.index]);
    if (week == null || index == null) continue;
    out.push({
      id: `w${week}-${index}`,
      week,
      index,
      type: r[c.type] ?? "",
      description: r[c.description] ?? "",
      intensity: c.intensity >= 0 ? (r[c.intensity] ?? "") : "",
      rule: c.rule >= 0 ? (r[c.rule] ?? "") : "",
      status: c.status >= 0 && /אופציונ|optional/i.test(r[c.status] ?? "") ? "optional" : "planned",
    });
  }
  return out;
}

/** Fallback when the file only has the weekly grid: one column per run. */
function workoutsFromWeekly(rows: Row[]): Workout[] {
  const [h, ...body] = rows;
  const weekCol = col(h, "שבוע", "week");
  const runCols = h
    .map((title, i) => ({ title, i }))
    .filter(({ title }) => /ריצה\s*\d|run\s*\d/i.test(title));
  const out: Workout[] = [];
  for (const r of body) {
    const week = toInt(r[weekCol]);
    if (week == null) continue;
    runCols.forEach(({ title, i }, n) => {
      if (!r[i]) return;
      out.push({
        id: `w${week}-${n + 1}`,
        week,
        index: n + 1,
        type: title.split(/[—-]/).slice(1).join("—").trim() || title,
        description: r[i],
        intensity: "",
        rule: "",
        status: "planned",
      });
    });
  }
  return out;
}

function parseWeeks(rows: Row[]): WeekInfo[] {
  const [h, ...body] = rows;
  const c = { week: col(h, "שבוע", "week"), goal: col(h, "מטרה", "goal"), note: col(h, "הערה", "note") };
  return body
    .map((r) => ({ week: toInt(r[c.week]), goal: r[c.goal] ?? "", note: c.note >= 0 ? (r[c.note] ?? "") : "" }))
    .filter((w): w is WeekInfo => w.week != null);
}

function parseTips(rows: Row[]): Tip[] {
  const [h, ...body] = rows;
  const topic = col(h, "נושא", "topic");
  const text = col(h, "הוראה", "text");
  return body.filter((r) => r[topic] && r[text]).map((r) => ({ topic: r[topic], text: r[text] }));
}

function findHrZone(tips: Tip[]): Plan["hrZone"] {
  for (const tip of tips) {
    if (!/zone|דופק|פעימות/i.test(tip.topic + tip.text)) continue;
    const m = tip.text.match(/(\d{2,3})\s*[–\-]\s*(\d{2,3})/);
    if (m) return { min: Number(m[1]), max: Number(m[2]) };
  }
  return null;
}

const NOISE_WORDS = new Set(["rtl", "טבלאות", "תקינות", "final", "סופי"]);

export function planNameFromFile(fileName: string): string {
  const words = fileName
    .replace(/\.xlsx?$/i, "")
    .split(/[\s_]+/)
    .filter((w) => w && !NOISE_WORDS.has(w.toLowerCase()) && !/^\(\d+\)$/.test(w));
  return words.join(" ") || "תוכנית ריצה";
}

export function parsePlan(buffer: Uint8Array, fileName: string): Plan {
  const sheets = readWorkbook(buffer)
    .map((s) => s.rows)
    .filter((rows) => rows.length > 0);

  const workoutSheet = findSheet(sheets, ["שבוע", "אימון", "סוג"]);
  const weeklySheet = findSheet(sheets, ["שבוע", "מטרה"]);
  const tipsSheet = findSheet(sheets, ["נושא", "הוראה"]);

  let workouts = workoutSheet ? parseWorkouts(workoutSheet) : [];
  if (workouts.length === 0 && weeklySheet) workouts = workoutsFromWeekly(weeklySheet);
  if (workouts.length === 0) {
    throw new Error("לא נמצאו אימונים בקובץ. צריך גיליון עם העמודות: שבוע, אימון, סוג, תיאור.");
  }
  workouts.sort((a, b) => a.week - b.week || a.index - b.index);

  const tips = tipsSheet ? parseTips(tipsSheet) : [];
  return {
    name: planNameFromFile(fileName),
    uploadedAt: new Date().toISOString(),
    weeks: weeklySheet ? parseWeeks(weeklySheet) : [],
    workouts,
    tips,
    hrZone: findHrZone(tips),
  };
}
