import { randomBytes } from "node:crypto";
import { networkInterfaces } from "node:os";
import { existsSync } from "node:fs";
import { join } from "node:path";
import express, { type NextFunction, type Request, type Response } from "express";
import type { Dashboard, Settings, WorkoutLog } from "../shared/types.ts";
import { addDays, localToday } from "./dates.ts";
import { exportWorkbook } from "./export.ts";
import { parsePlan } from "./plan-parser.ts";
import { planStart, resolveSchedule } from "./schedule.ts";
import { DATA_DIR, load, save, savePlanFile } from "./store.ts";
import * as strava from "./strava.ts";

try {
  process.loadEnvFile();
} catch {
  // no .env; Strava stays unconfigured until one exists
}

const app = express();
app.use(express.json());

function dashboard(): Dashboard {
  const db = load();
  const base = {
    plan: db.plan,
    settings: db.settings,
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

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown> | unknown) =>
  (req: Request, res: Response, next: NextFunction) =>
    Promise.resolve(fn(req, res)).catch(next);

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
    savePlanFile(req.body as Buffer);
    save((db) => {
      db.plan = plan;
      // Logs are keyed by week/workout, so they carry over when an edited version of the plan is re-uploaded.
    });
    res.json(dashboard());
  }),
);

app.delete("/api/plan", (_req, res) => {
  save((db) => {
    db.plan = null;
    db.logs = {};
  });
  res.json(dashboard());
});

app.put("/api/settings", (req, res) => {
  const body = req.body as Partial<Settings>;
  save((db) => {
    if (body.raceDate !== undefined) {
      db.settings.raceDate = body.raceDate && /^\d{4}-\d{2}-\d{2}$/.test(body.raceDate) ? body.raceDate : null;
    }
    if (body.weekStartsOn === 0 || body.weekStartsOn === 1) db.settings.weekStartsOn = body.weekStartsOn;
  });
  res.json(dashboard());
});

app.put("/api/workouts/:id/log", (req, res) => {
  // `unpin` hands the workout back to automatic matching; activityId: null keeps it empty.
  const { unpin, ...patch } = req.body as Partial<WorkoutLog> & { unpin?: boolean };
  save((db) => {
    const next: WorkoutLog = { ...db.logs[req.params.id], ...patch };
    if (unpin) delete next.activityId;
    db.logs[req.params.id] = next;
  });
  res.json(dashboard());
});

// --- Strava -------------------------------------------------------------------------------

const pendingStates = new Set<string>();

app.get("/api/strava/connect", (req, res) => {
  if (!strava.isConfigured()) {
    res.status(400).send("Set STRAVA_CLIENT_ID and STRAVA_CLIENT_SECRET in .env first.");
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
    res.redirect("/?strava=connected");
  }),
);

app.post(
  "/api/strava/sync",
  wrap(async (_req, res) => {
    const db = load();
    const start = db.plan ? planStart(db.plan, db.settings) : null;
    const count = await strava.syncActivities(start ?? addDays(localToday(), -180));
    res.json({ ...dashboard(), synced: count });
  }),
);

app.post("/api/strava/disconnect", (_req, res) => {
  strava.disconnect();
  res.json(dashboard());
});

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

const port = Number(process.env.API_PORT ?? 4100);
/** Addresses a phone on the same Wi-Fi can use. */
function lanAddresses(): string[] {
  return Object.values(networkInterfaces())
    .flat()
    .filter((n) => n && n.family === "IPv4" && !n.internal)
    .map((n) => n!.address);
}

const server = app.listen(port, () => {
  console.log(`API on http://localhost:${port} (data in ${DATA_DIR})`);
  if (process.env.NODE_ENV === "production") {
    for (const ip of lanAddresses()) console.log(`From your phone on the same Wi-Fi: http://${ip}:${port}`);
  }
  if (!strava.isConfigured()) console.log("Strava not configured: copy .env.example to .env and fill it in.");
});

server.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code !== "EADDRINUSE") throw err;
  console.error(`Port ${port} is already in use, probably by another copy of this app (npm run dev or npm run serve).`);
  console.error(`Stop it first, or pick another port: API_PORT=4200 npm start`);
  process.exit(1);
});
