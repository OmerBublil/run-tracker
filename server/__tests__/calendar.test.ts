import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildCalendar, fold } from "../calendar.ts";
import { parsePlan } from "../plan-parser.ts";
import { plannedDay, resolveSchedule } from "../schedule.ts";

const plan = parsePlan(readFileSync(join(import.meta.dirname, "../../fixtures/plan-10k.xlsx")), "plan.xlsx");
const settings = { raceDate: "2027-02-26", weekStartsOn: 0 as const };

describe("plannedDay", () => {
  it("puts runs on the run days, counted from the week start", () => {
    // Week of Sunday 2026-10-18, default days Sunday/Tuesday/Friday.
    expect([1, 2, 3].map((i) => plannedDay("2026-10-18", i, settings))).toEqual(["2026-10-18", "2026-10-20", "2026-10-23"]);
    // Monday weeks with Monday/Wednesday/Saturday.
    const monday = { ...settings, weekStartsOn: 1 as const, runDays: [6, 1, 3] };
    expect([1, 2, 3].map((i) => plannedDay("2026-10-19", i, monday))).toEqual(["2026-10-19", "2026-10-21", "2026-10-24"]);
  });
});

describe("buildCalendar", () => {
  const d = {
    plan,
    settings,
    authRequired: false,
    readiness: null,
    debriefs: {},
    strava: { configured: false, connected: false, athleteName: null, lastSyncAt: null },
    ...resolveSchedule({ plan, settings, activities: [], logs: {}, today: "2026-10-18" }),
  };
  const ics = buildCalendar(d, "https://runs.example.com/", new Date("2026-10-18T08:00:00Z"));

  it("has one all-day event per workout with a stable id", () => {
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(57);
    expect(ics).toContain("UID:w1-1@run-tracker\r\nDTSTAMP:20261018T080000Z\r\nDTSTART;VALUE=DATE:20261018\r\nDTEND;VALUE=DATE:20261019");
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
  });

  it("keeps every physical line within 75 bytes and unfolds back to the original text", () => {
    for (const line of ics.split("\r\n")) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
    const unfolded = ics.replace(/\r\n /g, "");
    expect(unfolded).toContain("SUMMARY:ריצה 3 · ארוכה · 4 ק״מ");
    expect(unfolded).toMatch(/DESCRIPTION:שבוע 1 · .*\\n\\n• 5 דק׳ הליכה לחימום/);
  });

  it("escapes commas and semicolons in text", () => {
    expect(ics.replace(/\r\n /g, "")).toContain("5.5 ק״מ במאמץ קל\\, אפשר");
  });
});

describe("fold", () => {
  it("never splits a multi-byte character", () => {
    const folded = fold(`SUMMARY:${"ש".repeat(100)}`);
    for (const line of folded.split("\r\n")) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
    expect(folded.replace(/\r\n /g, "")).toBe(`SUMMARY:${"ש".repeat(100)}`);
  });
});
