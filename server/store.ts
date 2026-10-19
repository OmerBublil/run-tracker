import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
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

/** One runner's data. Every request works on the signed-in runner's document (see runAs). */
export interface Db {
  plan: Plan | null;
  settings: Settings;
  logs: Record<string, WorkoutLog>;
  activities: Record<string, Activity>;
  strava: {
    tokens: StravaTokens | null;
    athleteName: string | null;
    lastSyncAt: string | null;
    /** Strava's id for the connected athlete; webhook events are routed to the runner by it. */
    athleteId?: number | null;
    /** Legacy (single-user) home of the webhook subscription id; now in Global. */
    subscriptionId?: number | null;
  };
  /** Approved changes to workouts, by workout id; the uploaded plan itself is never rewritten. */
  planEdits: Record<string, PlanEdit>;
  coach: CoachState | null;
  /** Coach questions asked today, for the daily limit of invited runners. */
  coachUsage?: { date: string; count: number };
  /** This runner's tokens (calendar feed, Shortcut), made on first use (see secret()). */
  secrets: Record<string, string>;
  /** Morning Apple Health numbers by date, sent by the iPhone Shortcut. */
  readiness: Record<string, ReadinessEntry>;
  debriefs: Record<string, Debrief>;
  /** Devices that asked for notifications. */
  pushSubscriptions: { endpoint: string; keys: { p256dh: string; auth: string }; createdAt: string }[];
}

export interface Account {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  /** The person who set the app up: invites others, manages the Strava webhook. */
  owner: boolean;
  createdAt: string;
}

export interface Invite {
  code: string;
  createdAt: string;
  usedBy: string | null;
}

/** What the whole server shares. */
export interface Global {
  accounts: Account[];
  invites: Invite[];
  /** Server-wide keys and tokens (push keys, webhook verify token, session key). */
  secrets: Record<string, string>;
  /** Strava allows one webhook subscription per API app; events carry the athlete to route by. */
  stravaSubscriptionId: number | null;
}

/**
 * Storage: a "global" document plus one document per runner, kept in memory and written through on
 * every change, as files under data/ (global.json, users/<id>.json) or as rows of one Postgres table
 * when DATABASE_URL is set. The single-user layout of earlier versions (db.json, or the "state" row)
 * is kept aside as "legacy" until the first account adopts it.
 */
export const dataDir = () => process.env.DATA_DIR ?? join(dirname(fileURLToPath(import.meta.url)), "..", "data");
const globalFile = () => join(dataDir(), "global.json");
const userFile = (id: string) => join(dataDir(), "users", `${id}.json`);
const legacyFile = () => join(dataDir(), "db.json");

const emptyDb = (): Db => ({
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
const emptyGlobal = (): Global => ({ accounts: [], invites: [], secrets: {}, stravaSubscriptionId: null });

const withDefaults = (stored: Partial<Db> | null): Db => ({ ...emptyDb(), ...stored });

let loaded = false;
let global: Global = emptyGlobal();
const users = new Map<string, Db>();
let legacy: Partial<Db> | null = null;
let pool: Pool | null = null;
/** Postgres writes run one after another, so the last change always lands last. */
let writes: Promise<void> = Promise.resolve();
let writeError: Error | null = null;

// ---------- which runner a piece of code works for ----------

const context = new AsyncLocalStorage<string>();
let defaultUser: string | null = null;

/** Runs `fn` (and everything it awaits) as the runner `userId`. */
export function runAs<T>(userId: string, fn: () => T): T {
  return context.run(userId, fn);
}

export const currentUserId = (): string | null => context.getStore() ?? defaultUser;

/** Tests only: code outside a request works on this runner instead of failing. */
export function useDefaultUser(id: string | null) {
  defaultUser = id;
}

function requireUser(): string {
  const id = currentUserId();
  if (!id) throw new Error("No runner in context (missing runAs)");
  return id;
}

// ---------- loading ----------

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch {
    return null;
  }
}

function loadFiles() {
  global = { ...emptyGlobal(), ...readJson<Global>(globalFile()) };
  users.clear();
  const dir = join(dataDir(), "users");
  if (existsSync(dir)) {
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".json"))) {
      users.set(f.slice(0, -5), withDefaults(readJson<Partial<Db>>(join(dir, f))));
    }
  }
  legacy = readJson<Partial<Db>>(legacyFile());
}

function ensureLoaded() {
  if (loaded) return;
  if (!pool) loadFiles();
  loaded = true;
}

/** Call once at startup. Without DATABASE_URL the files are read on first use. */
export async function initStore(): Promise<string> {
  const url = process.env.DATABASE_URL;
  if (!url) {
    ensureLoaded();
    return `files in ${dataDir()}`;
  }
  const { default: pg } = await import("pg");
  pool = new pg.Pool({ connectionString: url, max: 2 });
  await pool.query("CREATE TABLE IF NOT EXISTS run_tracker (key text PRIMARY KEY, value jsonb NOT NULL)");
  const { rows } = await pool.query<{ key: string; value: unknown }>("SELECT key, value FROM run_tracker");
  global = emptyGlobal();
  users.clear();
  legacy = null;
  for (const r of rows) {
    if (r.key === "global") global = { ...emptyGlobal(), ...(r.value as Global) };
    else if (r.key.startsWith("user:")) users.set(r.key.slice(5), withDefaults(r.value as Partial<Db>));
    else if (r.key === "state") legacy = r.value as Partial<Db>;
  }
  loaded = true;
  return `postgres ${new URL(url).host}`;
}

// ---------- writing ----------

function persist(key: string, value: unknown) {
  if (pool) {
    const p = pool;
    const json = value === null ? null : JSON.stringify(value);
    writes = writes
      .then(() =>
        json === null
          ? p.query("DELETE FROM run_tracker WHERE key = $1", [key])
          : p.query("INSERT INTO run_tracker (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [key, json]),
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
    return;
  }
  if (key === "state") {
    // The legacy file is renamed, not deleted, once adopted.
    if (value === null && existsSync(legacyFile())) renameSync(legacyFile(), join(dataDir(), "db.adopted.json"));
    return;
  }
  const file = key === "global" ? globalFile() : userFile(key.slice(5));
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2));
  renameSync(tmp, file);
}

// ---------- the current runner's data ----------

export function load(): Db {
  ensureLoaded();
  const id = requireUser();
  let db = users.get(id);
  if (!db) {
    db = emptyDb();
    users.set(id, db);
  }
  return db;
}

export function save(mutate: (db: Db) => void): Db {
  const db = load();
  mutate(db);
  persist(`user:${requireUser()}`, db);
  return db;
}

/** A runner's data without switching to them (lookups by token). */
export function peekUser(id: string): Db | null {
  ensureLoaded();
  return users.get(id) ?? null;
}

export function userIds(): string[] {
  ensureLoaded();
  return [...users.keys()];
}

/** Creates a runner's document, from the single-user data of earlier versions when given. */
export function createUserDoc(id: string, from: Partial<Db> | null = null) {
  ensureLoaded();
  const db = withDefaults(from);
  users.set(id, db);
  persist(`user:${id}`, db);
}

/** The single-user data of earlier versions, removed from storage as it is handed over. */
export function takeLegacy(): Partial<Db> | null {
  ensureLoaded();
  const data = legacy;
  if (data) {
    legacy = null;
    persist("state", null);
  }
  return data;
}

export function hasLegacy(): boolean {
  ensureLoaded();
  return legacy != null;
}

// ---------- shared data ----------

export function loadGlobal(): Global {
  ensureLoaded();
  return global;
}

export function saveGlobal(mutate: (g: Global) => void): Global {
  ensureLoaded();
  mutate(global);
  persist("global", global);
  return global;
}

/**
 * A long random token for the current runner, made the first time it is asked for. Used where a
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

/** The same, shared by the whole server. */
export function globalSecret(name: string): string {
  const existing = loadGlobal().secrets[name];
  if (existing) return existing;
  const value = randomBytes(24).toString("base64url");
  saveGlobal((g) => {
    g.secrets[name] = value;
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

/** Tests only: forget everything in memory. */
export function resetStoreForTests() {
  loaded = false;
  global = emptyGlobal();
  users.clear();
  legacy = null;
}
