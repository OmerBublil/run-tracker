import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Activity, Debrief } from "../../shared/types.ts";

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "run-tracker-debrief-"));

const { dashboard } = await import("../app.ts");
const { setCoachClient } = await import("../coach.ts");
const { autoDebrief, onDebrief, writeDebriefs } = await import("../debrief.ts");
const { parsePlan } = await import("../plan-parser.ts");
const { load, save } = await import("../store.ts");

// 17.10, the Saturday before week 1: the real first run, 6 running stretches where 5 were planned.
const run: Activity = {
  id: 501,
  name: "Morning Run",
  sportType: "Run",
  startLocal: "2026-10-17T19:03:00",
  distanceM: 4220,
  movingS: 2346,
  elapsedS: 2409,
  avgHr: 150,
  maxHr: 174,
  hrHistogram: { "135": 1000, "148": 500, "165": 909 },
  segments: [
    [0, 142, "walk"], [142, 326, "run"], [326, 427, "walk"], [427, 625, "run"], [625, 740, "walk"], [740, 940, "run"],
    [940, 1056, "walk"], [1056, 1226, "run"], [1226, 1345, "walk"], [1345, 1521, "run"], [1521, 1810, "walk"],
    [1810, 1980, "run"], [1980, 2409, "walk"],
  ].map(([start, end, kind]) => ({ kind: kind as "run" | "walk", start: start as number, end: end as number, distanceM: 400, avgHr: 159, maxHr: 170 })),
  series: null,
};

const announced: Debrief[] = [];
onDebrief((d) => {
  announced.push(d);
});

beforeAll(() => {
  const plan = parsePlan(readFileSync(join(import.meta.dirname, "../../fixtures/plan-10k.xlsx")), "plan.xlsx");
  save((db) => {
    db.plan = plan;
    db.settings = { raceDate: "2027-02-26", weekStartsOn: 0 };
    db.activities = { "501": run };
  });
});
beforeEach(() => {
  announced.length = 0;
  save((db) => {
    db.debriefs = {};
  });
});

describe("autoDebrief", () => {
  it("summarises target, intervals, zone time and what comes next", () => {
    const d = dashboard();
    const text = autoDebrief(d.workouts.find((w) => w.id === "w1-1")!, d);
    expect(text).toContain("עמדת ביעד: 4.22 ק״מ ב-39:06, קצב 9:16.");
    expect(text).toContain("5 מתוך 5 קטעי ריצה, ועוד 1 מעבר לתוכנית");
    expect(text).toContain("21% מהזמן ב-Zone 2."); // 500 of 2409 s
    expect(text).toContain("הבא: שבוע 1, ריצה 2 ביום שלישי, כ-35 דק׳.");
  });
});

describe("writeDebriefs", () => {
  it("writes the template now, announces it, and does not repeat for the same activity", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const first = writeDebriefs(dashboard(), "2026-10-18");
    expect(first.written.map((d) => d.workoutId)).toEqual(["w1-1"]);
    await first.refined;
    expect(announced.map((d) => d.source)).toEqual(["auto"]);
    expect(load().debriefs["w1-1"]).toMatchObject({ activityId: 501, source: "auto" });
    expect(writeDebriefs(dashboard(), "2026-10-18").written).toEqual([]);
  });

  it("moves a summary when its run is matched to another workout", () => {
    delete process.env.ANTHROPIC_API_KEY;
    save((db) => {
      db.debriefs = { "w1-3": { workoutId: "w1-3", activityId: 501, text: "old", source: "auto", at: new Date().toISOString() } };
    });
    const { written } = writeDebriefs(dashboard(), "2026-10-18");
    expect(Object.keys(load().debriefs)).toEqual(["w1-1"]);
    expect(written.map((d) => d.workoutId)).toEqual(["w1-1"]);
  });

  it("skips runs that are old by the time they first sync", () => {
    expect(writeDebriefs(dashboard(), "2026-11-30").written).toEqual([]);
  });

  it("replaces the template with Claude's text when the coach is configured", async () => {
    process.env.ANTHROPIC_API_KEY = "test-key";
    let request: Anthropic.Beta.Messages.MessageCreateParamsNonStreaming | null = null;
    setCoachClient({
      beta: {
        messages: {
          stream: (() => {
            throw new Error("not used");
          }) as never,
          create: (async (params: Anthropic.Beta.Messages.MessageCreateParamsNonStreaming) => {
            request = params;
            return { content: [{ type: "text", text: "ריצה מצוינת לפתיחה." }], stop_reason: "end_turn" };
          }) as never,
        },
      },
    });
    const { refined } = writeDebriefs(dashboard(), "2026-10-18");
    await refined;
    expect(load().debriefs["w1-1"]).toMatchObject({ source: "claude", text: "ריצה מצוינת לפתיחה." });
    expect(announced.map((d) => d.source)).toEqual(["claude"]);
    expect(request!.output_config?.effort).toBe("low");
    expect(String(request!.messages[0].content)).toContain("w1-1");
  });

  it("keeps the template when Claude fails", async () => {
    process.env.ANTHROPIC_API_KEY = "test-key";
    setCoachClient({
      beta: {
        messages: {
          stream: (() => {
            throw new Error("not used");
          }) as never,
          create: (async () => {
            throw new Error("overloaded");
          }) as never,
        },
      },
    });
    const { refined } = writeDebriefs(dashboard(), "2026-10-18");
    await refined;
    expect(load().debriefs["w1-1"].source).toBe("auto");
    expect(announced.map((d) => d.source)).toEqual(["auto"]);
  });
});
