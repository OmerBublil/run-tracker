import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import express, { type NextFunction, type Request, type Response } from "express";
import type { Dashboard, Settings, WorkoutLog } from "../shared/types.ts";
import { authRequired, isAuthenticated, login, logout, requireSession } from "./auth.ts";
import { addDays, localToday } from "./dates.ts";
import { exportWorkbook } from "./export.ts";
import { parsePlan } from "./plan-parser.ts";
import { planStart, resolveSchedule } from "./schedule.ts";
import { flushStore, load, save } from "./store.ts";
import * as strava from "./strava.ts";

function dashboard(): Dashboard {
  const db = load();
  const base = {
    plan: db.plan,
    settings: db.settings,
    authRequired: authRequired(),
    strava: {
      configured: strava.isConfigured(),
      connected: Boolean(db.strava.tokens),
      athleteName: db.strava.athleteName,
      lastSyncAt: db.strava.lastSyncAt,
    },
  };
  if (!db.plan) return { ...base, workouts: [], unmatched: [], currentWeek: null };
  const schedule = resolveSchedule({
    plan: db.plan,
    settings: db.settings,
    activities: Object.values(db.activities),
    logs: db.logs,
    today: localToday(),
  });
  return { ...base, ...schedule };
}

/**
 * A plausible race date, or null. Browsers report a date field's value while the year is still being
 * typed ("0002-02-23"), so anything outside a few years around today is treated as not set.
 */
export function validRaceDate(value: unknown, today = localToday()): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const year = Number(value.slice(0, 4));
  const thisYear = Number(today.slice(0, 4));
  if (year < thisYear - 1 || year > thisYear + 3) return null;
  // Round-trip so a day that does not exist (31 February) is rejected rather than rolled over.
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : null;
}

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown> | unknown) =>
  (req: Request, res: Response, next: NextFunction) =>
    Promise.resolve(fn(req, res)).catch(next);

/** Replies only once the change is stored, so a "saved" screen never hides a failed write. */
const saved = async (res: Response) => {
  await flushStore();
  res.json(dashboard());
};

export function createApp() {
  const app = express();
  // Behind a host's HTTPS proxy (Render sets RENDER): trust it for the client IP and https detection.
  if (process.env.RENDER || process.env.TRUST_PROXY) app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.use(express.json());

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });
  app.get("/api/session", (req, res) => {
    res.json({ required: authRequired(), authenticated: isAuthenticated(req) });
  });
  app.post("/api/login", login);
  app.post("/api/logout", logout);
  app.use("/api", requireSession);

  app.get("/api/dashboard", (_req, res) => {
    res.json(dashboard());
  });

  app.post(
    "/api/plan",
    express.raw({ type: "*/*", limit: "10mb" }),
    wrap(async (req, res) => {
      const fileName = decodeURIComponent(String(req.header("x-file-name") ?? "plan.xlsx"));
      let plan;
      try {
        plan = parsePlan(req.body as Buffer, fileName);
      } catch (e) {
        res.status(400).json({ error: (e as Error).message });
        return;
      }
      save((db) => {
        db.plan = plan;
        // Logs are keyed by week/workout, so they carry over when an edited version of the plan is re-uploaded.
      });
      await saved(res);
    }),
  );

  app.delete(
    "/api/plan",
    wrap(async (_req, res) => {
      save((db) => {
        db.plan = null;
        db.logs = {};
      });
      await saved(res);
    }),
  );

  app.put(
    "/api/settings",
    wrap(async (req, res) => {
      const body = req.body as Partial<Settings>;
      save((db) => {
        if (body.raceDate !== undefined) db.settings.raceDate = validRaceDate(body.raceDate);
        if (body.weekStartsOn === 0 || body.weekStartsOn === 1) db.settings.weekStartsOn = body.weekStartsOn;
      });
      await saved(res);
    }),
  );

  app.put(
    "/api/workouts/:id/log",
    wrap(async (req, res) => {
      // `unpin` hands the workout back to automatic matching; activityId: null keeps it empty.
      const { unpin, ...patch } = req.body as Partial<WorkoutLog> & { unpin?: boolean };
      save((db) => {
        const next: WorkoutLog = { ...db.logs[req.params.id], ...patch };
        if (unpin) delete next.activityId;
        db.logs[req.params.id] = next;
      });
      await saved(res);
    }),
  );

  // --- Strava -------------------------------------------------------------------------------

  const pendingStates = new Set<string>();

  app.get("/api/strava/connect", (req, res) => {
    if (!strava.isConfigured()) {
      res.status(400).send("Set STRAVA_CLIENT_ID and STRAVA_CLIENT_SECRET first.");
      return;
    }
    const state = randomBytes(16).toString("hex");
    pendingStates.add(state);
    res.redirect(strava.authorizeUrl(state, `${req.protocol}://${req.get("host")}`));
  });

  app.get(
    "/api/strava/callback",
    wrap(async (req, res) => {
      const { code, state, error, scope } = req.query as Record<string, string | undefined>;
      if (error || !code || !state || !pendingStates.delete(state)) {
        res.redirect("/?strava=denied");
        return;
      }
      if (!scope?.includes("activity:read")) {
        res.redirect("/?strava=scope");
        return;
      }
      await strava.exchangeCode(code);
      await flushStore();
      res.redirect("/?strava=connected");
    }),
  );

  app.post(
    "/api/strava/sync",
    wrap(async (_req, res) => {
      const db = load();
      const start = db.plan ? planStart(db.plan, db.settings) : null;
      const count = await strava.syncActivities(start ?? addDays(localToday(), -180));
      await flushStore();
      res.json({ ...dashboard(), synced: count });
    }),
  );

  app.post(
    "/api/strava/disconnect",
    wrap(async (_req, res) => {
      strava.disconnect();
      await saved(res);
    }),
  );

  app.get(
    "/api/export.xlsx",
    wrap(async (_req, res) => {
      const buffer = await exportWorkbook(dashboard().workouts);
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent("מעקב_ריצה.xlsx")}`);
      res.send(buffer);
    }),
  );

  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Not found" });
  });

  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error(err);
    res.status(500).json({ error: err.message });
  });

  // In production the API also serves the built client.
  const dist = join(import.meta.dirname, "..", "dist");
  if (process.env.NODE_ENV === "production" && existsSync(dist)) {
    app.use(express.static(dist));
    app.get("*", (_req, res) => res.sendFile(join(dist, "index.html")));
  }

  return app;
}
