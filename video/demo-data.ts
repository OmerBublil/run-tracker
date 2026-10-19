// Builds a lived-in demo data folder for the video: the real 10K plan, five weeks of simulated runs
// that follow each workout second by second, efforts and notes, a debrief, two weeks of readiness.
// Run: npx tsx video/demo-data.ts <dataDir> [--empty]
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { plannedBlocks } from "../shared/plan-steps.ts";
import type { ReadinessEntry } from "../shared/readiness.ts";
import type { Activity, Debrief, WorkoutLog } from "../shared/types.ts";
import { addDays, localToday, startOfWeek } from "../server/dates.ts";
import { parsePlan } from "../server/plan-parser.ts";
import { plannedDay, planStart } from "../server/schedule.ts";
import { analyseStreams } from "../server/strava.ts";

const dir = process.argv[2];
if (!dir) throw new Error("usage: demo-data.ts <dataDir> [--empty]");
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });

const now = new Date().toISOString();

/** One owner account, "demo"; the recorder signs in as it with a session cookie (see record.ts). */
function writeRunner(db: object) {
  const account = { id: "demo", name: "Omer", email: "demo@example.com", passwordHash: "none", owner: true, createdAt: now };
  writeFileSync(join(dir, "global.json"), JSON.stringify({ accounts: [account], invites: [], secrets: {}, stravaSubscriptionId: null }));
  mkdirSync(join(dir, "users"), { recursive: true });
  writeFileSync(join(dir, "users", "demo.json"), JSON.stringify(db));
}
const strava = {
  tokens: { accessToken: "demo", refreshToken: "demo", expiresAt: Math.floor(Date.now() / 1000) + 86_400 },
  athleteName: "Omer",
  lastSyncAt: now,
  athleteId: 1,
};

if (process.argv.includes("--empty")) {
  writeRunner({ strava });
  process.exit(0);
}

const today = localToday();
const plan = parsePlan(readFileSync(join(import.meta.dirname, "..", "fixtures", "plan-10k.xlsx")), "תוכנית_10קמ.xlsx");
// This week is week 6 (whatever the weekday), with its runs still ahead; the race is the Friday of week 19.
const week1 = addDays(startOfWeek(today, 0), -5 * 7);
const raceDate = addDays(week1, 18 * 7 + 5);
const settings = { raceDate, weekStartsOn: 0 as const, runDays: [0, 2, 5] };
if (planStart(plan, settings) !== week1) throw new Error("plan start mismatch");

/** A small repeatable random source, so every render of the video looks the same. */
let seed = 7;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;

function simulate(description: string, week: number) {
  const time: number[] = [];
  const velocity: number[] = [];
  const distance: number[] = [];
  const heartrate: number[] = [];
  let t = 0;
  let d = 0;
  let hr = 108;
  // Fitness improves: easy running gets a little faster at a lower heart rate each week.
  const easyKmh = 7.05 + 0.12 * (week - 1);
  const easyHr = 160 - 1.8 * (week - 1);
  for (const b of plannedBlocks(description)) {
    const fast = /מהיר|מאמץ 7/.test(b.label);
    const kmh = b.kind === "walk" || b.kind === "easy" ? (/חימום|שחרור/.test(b.label) && b.kind === "easy" ? 6.3 : 5.6) : fast ? 8.7 : easyKmh;
    const target = kmh < 6 ? 118 : kmh < 7 ? 132 : fast ? 171 : easyHr;
    const step = (speed: number, goalHr: number) => {
      const v = Math.max(0.5, (speed + 0.25 * rand()) / 3.6);
      hr += (goalHr - hr) / 22 + 0.8 * rand();
      d += v;
      time.push(t++);
      velocity.push(v);
      distance.push(d);
      heartrate.push(Math.round(hr));
    };
    if (b.km != null && b.kind === "easy") {
      // "Run/walk as needed" over a distance: six minutes running, one walking, until the distance is done.
      const end = d + b.km * 1000;
      for (let i = 0; d < end; i++) i % 420 < 360 ? step(easyKmh, easyHr) : step(5.6, 118);
      continue;
    }
    const seconds = b.minutes != null ? b.minutes * 60 : ((b.km ?? 0) * 1000) / (kmh / 3.6);
    for (let i = 0; i < seconds; i++) step(kmh, target);
  }
  return { time, velocity, distance, heartrate };
}

const activities: Record<string, Activity> = {};
const logs: Record<string, WorkoutLog> = {};
let id = 16_000_000_000;
const notes: Record<string, [number, string]> = {
  "w1-1": [4, "הרגיש טוב, יכולתי לדבר כל הזמן"],
  "w1-3": [5, "ההליכות עזרו מאוד"],
  "w2-3": [6, "חם היה, הדופק עלה מהר"],
  "w3-3": [6, "רגליים כבדות בקילומטר האחרון"],
  "w4-1": [3, "שבוע הקלה, ממש נעים"],
  "w5-2": [7, "האינטרוולים המהירים היו קשים אבל כיף"],
  "w5-3": [5, "הריצה הכי טובה עד עכשיו!"],
};

for (const w of plan.workouts.filter((x) => x.week <= 5)) {
  if (w.id === "w2-2") {
    logs[w.id] = { skipped: true };
    continue;
  }
  const day = plannedDay(addDays(week1, (w.week - 1) * 7), w.index, settings);
  const s = simulate(w.description, w.week);
  const a: Activity = {
    id: ++id,
    name: w.index === 3 ? "Long Run" : w.index === 2 ? "Evening Run" : "Morning Run",
    sportType: "Run",
    startLocal: `${day}T${w.index === 2 ? "18:30" : "06:40"}:00`,
    distanceM: Math.round(s.distance.at(-1)!),
    movingS: s.time.length,
    elapsedS: s.time.length + 25,
    avgHr: Math.round(s.heartrate.reduce((x, y) => x + y, 0) / s.heartrate.length),
    maxHr: Math.max(...s.heartrate),
    hasHr: true,
    ...analyseStreams({
      time: { data: s.time },
      velocity_smooth: { data: s.velocity },
      distance: { data: s.distance },
      heartrate: { data: s.heartrate },
    }),
  };
  activities[String(a.id)] = a;
  if (notes[w.id]) logs[w.id] = { effort: notes[w.id][0], notes: notes[w.id][1] };
}

const last = Object.values(activities).at(-1)!;
const debriefs: Record<string, Debrief> = {
  "w5-3": {
    workoutId: "w5-3",
    activityId: last.id,
    source: "claude",
    at: now,
    text: "ריצה מצוינת לסיום השבוע: 5.5 ק״מ ברציפות, בפעם הראשונה בלי הפסקות הליכה. קצב 7:58 בדופק 152, לעומת 8:31 בדופק 155 בשבוע הראשון: הבסיס האירובי מתחזק. הבא: יום ראשון, 25 דקות קלות. שמרו על קצב שמאפשר לדבר במשפטים מלאים.",
  },
};

const readiness: Record<string, ReadinessEntry> = {};
for (let i = 14; i >= 0; i--) {
  const date = addDays(today, -i);
  readiness[date] =
    i === 0
      ? { date, hrv: 61, restingHr: 53, sleepHours: 7.8 }
      : { date, hrv: Math.round(55 + 4 * rand()), restingHr: Math.round(55 + rand()), sleepHours: Math.round((7.2 + 0.6 * rand()) * 10) / 10 };
}

writeRunner({ plan, settings, logs, activities, strava, planEdits: {}, coach: null, secrets: {}, readiness, debriefs, pushSubscriptions: [] });
console.log(`demo data: week 1 ${week1}, race ${raceDate}, ${Object.keys(activities).length} runs`);
