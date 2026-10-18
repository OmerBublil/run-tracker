import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Activity, Plan, Settings, WorkoutLog } from "../shared/types.ts";

export interface StravaTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number; // epoch seconds
}

export interface Db {
  plan: Plan | null;
  settings: Settings;
  logs: Record<string, WorkoutLog>;
  activities: Record<string, Activity>;
  strava: { tokens: StravaTokens | null; athleteName: string | null; lastSyncAt: string | null };
}

export const DATA_DIR = process.env.DATA_DIR ?? join(dirname(fileURLToPath(import.meta.url)), "..", "data");
const DB_FILE = join(DATA_DIR, "db.json");
export const PLAN_FILE = join(DATA_DIR, "plan.xlsx");

const empty = (): Db => ({
  plan: null,
  settings: { raceDate: null, weekStartsOn: 0 },
  logs: {},
  activities: {},
  strava: { tokens: null, athleteName: null, lastSyncAt: null },
});

let cache: Db | null = null;

export function load(): Db {
  if (cache) return cache;
  try {
    cache = { ...empty(), ...(JSON.parse(readFileSync(DB_FILE, "utf8")) as Partial<Db>) };
  } catch {
    cache = empty();
  }
  return cache;
}

export function save(mutate: (db: Db) => void): Db {
  const db = load();
  mutate(db);
  mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${DB_FILE}.tmp`;
  writeFileSync(tmp, JSON.stringify(db, null, 2));
  renameSync(tmp, DB_FILE);
  return db;
}

export function savePlanFile(buffer: Buffer) {
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(PLAN_FILE, buffer);
}
