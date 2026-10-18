import { resultOf } from "../shared/format.ts";
import { checkTarget } from "../shared/targets.ts";
import type { Dashboard, ResolvedWorkout } from "../shared/types.ts";
import { addDays } from "./dates.ts";

/**
 * The plan as an iCalendar feed (RFC 5545): one all-day event per workout on its planned day, or
 * on the day it was run. UIDs are stable, so a calendar that refreshes updates events in place.
 */

const KIND: [RegExp, string][] = [
  [/יום המרוץ/, "מרוץ"],
  [/ארוכה/, "ארוכה"],
  [/איכות|אינטרוול/, "איכות"],
];

function title(w: ResolvedWorkout): string {
  const kind = KIND.find(([re]) => re.test(w.description) || re.test(w.type))?.[1] ?? "קלה";
  const target = w.target ? (w.target.km != null ? `${w.target.km} ק״מ` : `כ-${Math.round(w.target.minutes)} דק׳`) : "";
  const mark = w.state === "done" ? "✓ " : w.state === "skipped" ? "– " : "";
  return `${mark}ריצה ${w.index} · ${kind}${target ? ` · ${target}` : ""}`;
}

function details(w: ResolvedWorkout, appUrl: string): string {
  const lines = [`שבוע ${w.week} · ${w.type}`, "", ...w.description.split("→").map((s) => `• ${s.trim()}`)];
  if (w.intensity) lines.push("", `עצימות: ${w.intensity}`);
  const r = resultOf(w);
  if (r) {
    const check = checkTarget(w.target, r);
    lines.push(
      "",
      `בוצע: ${r.distanceKm ?? "–"} ק״מ · ${r.minutes != null ? Math.round(r.minutes) : "–"} דק׳ · קצב ${r.pace || "–"} · דופק ${r.avgHr ?? "–"}`,
    );
    if (check) lines.push(check.verdict === "hit" ? "עמד ביעד" : check.verdict === "short" ? "קצר מהיעד" : "מעבר ליעד");
  }
  lines.push("", appUrl);
  return lines.join("\n");
}

/** Escapes TEXT values: backslash, semicolon, comma, newline. */
const escape = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

/** Folds a content line to at most 75 octets, never splitting a UTF-8 character. */
export function fold(line: string): string {
  const out: string[] = [];
  let current = "";
  let bytes = 0;
  for (const ch of line) {
    const size = Buffer.byteLength(ch);
    const limit = out.length === 0 ? 75 : 74; // continuation lines start with a space
    if (bytes + size > limit) {
      out.push(current);
      current = "";
      bytes = 0;
    }
    current += ch;
    bytes += size;
  }
  out.push(current);
  return out.join("\r\n ");
}

const compact = (day: string) => day.replaceAll("-", "");

export function buildCalendar(d: Dashboard, appUrl: string, now = new Date()): string {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//run-tracker//HE",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escape(d.plan?.name ?? "תוכנית ריצה")}`,
    "X-PUBLISHED-TTL:PT1H",
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
  ];
  for (const w of d.workouts) {
    const day = resultOf(w)?.date ?? w.plannedDate;
    if (!day) continue;
    lines.push(
      "BEGIN:VEVENT",
      `UID:${w.id}@run-tracker`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${compact(day)}`,
      `DTEND;VALUE=DATE:${compact(addDays(day, 1))}`,
      `SUMMARY:${escape(title(w))}`,
      `DESCRIPTION:${escape(details(w, appUrl))}`,
      "TRANSP:TRANSPARENT",
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}
