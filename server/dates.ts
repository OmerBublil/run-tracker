/** Date helpers on plain "YYYY-MM-DD" strings, done in UTC so the local timezone never shifts a day. */

export function parseDay(day: string): Date {
  return new Date(`${day.slice(0, 10)}T00:00:00Z`);
}

export function formatDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function addDays(day: string, days: number): string {
  const d = parseDay(day);
  d.setUTCDate(d.getUTCDate() + days);
  return formatDay(d);
}

export function startOfWeek(day: string, weekStartsOn: 0 | 1): string {
  const dow = parseDay(day).getUTCDay();
  return addDays(day, -((dow - weekStartsOn + 7) % 7));
}

export function localToday(now = new Date()): string {
  const d = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return formatDay(d);
}
