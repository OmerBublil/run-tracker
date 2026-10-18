import { resultOf } from "../shared/format.ts";
import type { Target, TargetCheck } from "../shared/targets.ts";
import type { Activity, ResolvedState, ResolvedWorkout, Workout } from "../shared/types.ts";

export type Kind = "easy" | "quality" | "long" | "race";

export function kindOf(w: Workout): Kind {
  if (/יום המרוץ|race day/i.test(w.description)) return "race";
  if (/ארוכה|long/i.test(w.type)) return "long";
  if (/איכות|אינטרוול|interval|tempo/i.test(w.type) && w.index !== 1) return "quality";
  return "easy";
}

export const KIND_LABEL: Record<Kind, string> = {
  easy: "קלה",
  quality: "איכות",
  long: "ארוכה",
  race: "מרוץ",
};

export const STATE_LABEL: Record<ResolvedState, string> = {
  done: "בוצע",
  skipped: "דילגתי",
  missed: "הוחמץ",
  current: "השבוע",
  upcoming: "בהמשך",
  unscheduled: "לא מתוזמן",
};

/** "5 דק׳ הליכה → 5 פעמים … → 5 דק׳ הליכה" as separate steps. */
export const stepsOf = (description: string) =>
  description.split("→").map((s) => s.trim()).filter(Boolean);

const dayFmt = new Intl.DateTimeFormat("he-IL", { day: "numeric", month: "numeric", timeZone: "UTC" });
const weekdayFmt = new Intl.DateTimeFormat("he-IL", { weekday: "short", day: "numeric", month: "numeric", timeZone: "UTC" });

const utc = (day: string) => new Date(`${day.slice(0, 10)}T00:00:00Z`);

export const shortDate = (day: string) => dayFmt.format(utc(day));
export const weekdayDate = (day: string) => weekdayFmt.format(utc(day));

export function weekRange(start: string): string {
  const end = new Date(utc(start).getTime() + 6 * 86_400_000);
  return `${shortDate(start)} – ${dayFmt.format(end)}`;
}

export function duration(minutes: number | null): string {
  if (minutes == null) return "–";
  const total = Math.round(minutes * 60);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = h ? String(m).padStart(2, "0") : String(m);
  return `${h ? `${h}:` : ""}${mm}:${String(s).padStart(2, "0")}`;
}

export const km = (n: number | null) => (n == null ? "–" : n.toLocaleString("he-IL", { maximumFractionDigits: 2 }));

export function activityLabel(a: Activity): string {
  return `${weekdayDate(a.startLocal)} · ${km(a.distanceM / 1000)} ק״מ · ${a.name}`;
}

export function daysUntil(day: string, today: Date = new Date()): number {
  const local = new Date(today.getTime() - today.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
  return Math.round((utc(day).getTime() - utc(local).getTime()) / 86_400_000);
}

export function targetText(t: Target): string {
  return t.km != null ? `${km(t.km)} ק״מ` : `כ-${Math.round(t.minutes)} דק׳`;
}

export const VERDICT: Record<TargetCheck["verdict"], { text: string; tone: "good" | "warn" | "calm" }> = {
  hit: { text: "עמד ביעד", tone: "good" },
  short: { text: "קצר מהיעד", tone: "warn" },
  over: { text: "מעבר ליעד", tone: "calm" },
};

/** "3.5 ק״מ" (or minutes when there is no distance) for a run that is done; the rest is in the sheet. */
export function resultLine(w: ResolvedWorkout): string | null {
  const r = resultOf(w);
  if (!r) return null;
  if (r.distanceKm != null) return `${km(r.distanceKm)} ק״מ`;
  return r.minutes != null ? `${Math.round(r.minutes)} דק׳` : "בוצע";
}
