import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type Anthropic from "@anthropic-ai/sdk";
import type { Pool } from "pg";
import type { ReadinessEntry } from "../shared/readiness.ts";
import type { Activity, CoachProposal, Debrief, Plan, PlanEdit, Settings, WorkoutLog } from "../shared/types.ts";

export interface StravaTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number; // epoch seconds
}

/**
 * One coach conversation, kept append-only: thinking blocks in earlier assistant turns stay valid
 * only while the history before them is unchanged.
 */
export interface CoachState {
  startedAt: string;
  /** Instructions and the plan as it was when the conversation began; never edited afterwards. */
  system: string;
  /** The status text last sent, so it is sent again only when something changed. */
  lastStatus: string;
  messages: Anthropic.Beta.BetaMessageParam[];
  proposals: CoachProposal[];
}

export interface Db {
  plan: Plan | null;
  settings: Settings;
  logs: Record<string, WorkoutLog>;
  activities: Record<string, Activity>;
  strava: {
    tokens: StravaTokens | null;
    athleteName: string | null;
    lastSyncAt: string | null;
    /** Strava's id for the connected athlete; webhook events for anyone else are ignored. */
    athleteId?: number | null;
    /** The webhook subscription this server created, if any. */
    subscriptionId?: number | null;
  };
  /** Approved changes to workouts, by workout id; the uploaded plan itself is never rewritten. */
  planEdits: Record<string, PlanEdit>;
  coach: CoachState | null;
  /** Random tokens and keys made on first use (see secret()). */
  secrets: Record<string, string>;
  /** Morning Apple Health numbers by date, sent by the iPhone Shortcut. */
  readiness: Record<string, ReadinessEntry>;
  debriefs: Record<string, Debrief>;
  /** Devices that asked for notifications. */
  pushSubscriptions: { endpoint: string; keys: { p256dh: string; auth: string }; createdAt: string }[];
}

/**
 * The whole app state is one small JSON document, kept in memory and written through on every change:
 * to data/db.json locally, or to a single Postgres row when DATABASE_URL is set (hosts without a disk).
 */
export const dataDir = () => process.env.DATA_DIR ?? join(dirname(fileURLToPath(import.meta.url)), "..", "data");
const dbFile = () => join(dataDir(), "db.json");

const empty = (): Db => ({
  plan: null,
  settings: { raceDate: null, weekStartsOn: 0 },
  logs: {},
  activities: {},
  strava: { tokens: null, athleteName: null, lastSyncAt: null },
  planEdits: {},
  coach: null,
  secrets: {},
  readiness: {},
  debriefs: {},
  pushSubscriptions: [],
});

const withDefaults = (stored: Partial<Db> | null): Db => ({ ...empty(), ...stored });

let cache: Db | null = null;
let pool: Pool | null = null;
/** Postgres writes run one after another, so the last change always lands last. */
let writes: Promise<void> = Promise.resolve();
let writeError: Error | null = null;

const DOC_KEY = "state";

/** Call once at startup. Without DATABASE_URL the file is read lazily on first use. */
export async function initStore(): Promise<string> {
  const url = process.env.DATABASE_URL;
  if (!url) {
    load();
    return `file ${dbFile()}`;
  }
  const { default: pg } = await import("pg");
  pool = new pg.Pool({ connectionString: url, max: 2 });
  await pool.query("CREATE TABLE IF NOT EXISTS run_tracker (key text PRIMARY KEY, value jsonb NOT NULL)");
  const { rows } = await pool.query<{ value: Partial<Db> }>("SELECT value FROM run_tracker WHERE key = $1", [DOC_KEY]);
  cache = withDefaults(rows[0]?.value ?? null);
  return `postgres ${new URL(url).host}`;
}

export function load(): Db {
  if (cache) return cache;
  try {
    cache = withDefaults(JSON.parse(readFileSync(dbFile(), "utf8")) as Partial<Db>);
  } catch {
    cache = empty();
  }
  return cache;
}

export function save(mutate: (db: Db) => void): Db {
  const db = load();
  mutate(db);
  if (pool) {
    const json = JSON.stringify(db);
    const p = pool;
    writes = writes
      .then(() =>
        p.query(
          "INSERT INTO run_tracker (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
          [DOC_KEY, json],
        ),
      )
      .then(
        () => {
          writeError = null;
        },
        (e: Error) => {
          writeError = e;
          console.error("Saving to Postgres failed:", e.message);
        },
      );
  } else {
    mkdirSync(dataDir(), { recursive: true });
    const tmp = `${dbFile()}.tmp`;
    writeFileSync(tmp, JSON.stringify(db, null, 2));
    renameSync(tmp, dbFile());
  }
  return db;
}

/**
 * A long random token kept with the data, made the first time it is asked for. Used where a
 * password cannot be: calendar feeds and the iPhone Shortcut carry it in the address.
 */
export function secret(name: string): string {
  const existing = load().secrets[name];
  if (existing) return existing;
  const value = randomBytes(24).toString("base64url");
  save((db) => {
    db.secrets[name] = value;
  });
  return value;
}

/** Resolves once every change so far is stored; throws if the last write failed. */
export async function flushStore(): Promise<void> {
  await writes;
  if (writeError) throw new Error(`השמירה נכשלה: ${writeError.message}`);
}

export async function closeStore(): Promise<void> {
  await writes;
  await pool?.end();
  pool = null;
}

/** Tests only: forget the in-memory copy. */
export function resetStoreForTests() {
  cache = null;
}
