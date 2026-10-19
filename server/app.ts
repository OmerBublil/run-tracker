import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import express, { type NextFunction, type Request, type Response } from "express";
import { assessReadiness, looseNumber, sleepHours } from "../shared/readiness.ts";
import type { Dashboard, Plan, PlanEdit, Settings, WorkoutLog } from "../shared/types.ts";
import {
  createInvite,
  deleteInvite,
  isOwner,
  listInvites,
  login,
  logout,
  publicUser,
  register,
  requireOwner,
  sameToken,
  session,
  setup,
  withRunner,
} from "./auth.ts";
import { coachConfigured, coachTurn, coachView, decideProposal, resetCoach, type CoachEvent } from "./coach.ts";
import { addDays, localToday } from "./dates.ts";
import { exportWorkbook } from "./export.ts";
import { parsePlan } from "./plan-parser.ts";
import { planStart, resolveSchedule } from "./schedule.ts";
import { buildCalendar } from "./calendar.ts";
import { onDebrief, writeDebriefs } from "./debrief.ts";
import * as push from "./push.ts";
import * as webhook from "./webhook.ts";
import { currentUserId, flushStore, load, loadGlobal, peekUser, runAs, save, secret, userIds } from "./store.ts";
import * as strava from "./strava.ts";

/** Questions a day for invited runners (the owner is not capped). */
const COACH_DAILY_LIMIT = Number(process.env.COACH_DAILY_LIMIT ?? 30);

/** The runner whose token (calendar feed or Shortcut) this is. */
function runnerByToken(name: string, token: string): string | null {
  return userIds().find((id) => {
    const stored = peekUser(id)?.secrets[name];
    return stored != null && sameToken(token, stored);
  }) ?? null;
}

/** The plan with approved coach changes in place; each changed workout keeps its original text. */
export function withEdits(plan: Plan, edits: Record<string, PlanEdit>): Plan {
  return {
    ...plan,
    workouts: plan.workouts.map((w) =>
      edits[w.id]
        ? { ...w, description: edits[w.id].description, originalDescription: w.description, editReason: edits[w.id].reason }
        : w,
    ),
  };
}

export function dashboard(): Dashboard {
  const db = load();
  const plan = db.plan ? withEdits(db.plan, db.planEdits) : null;
  const base = {
    plan,
    settings: db.settings,
    user: (() => {
      const a = loadGlobal().accounts.find((x) => x.id === currentUserId());
      return a ? publicUser(a) : null;
    })(),
    readiness: assessReadiness(Object.values(db.readiness), localToday()),
    debriefs: db.debriefs,
    strava: {
      configured: strava.isConfigured(),
      connected: Boolean(db.strava.tokens),
      athleteName: db.strava.athleteName,
      lastSyncAt: db.strava.lastSyncAt,
    },
  };
  if (!plan) return { ...base, workouts: [], unmatched: [], currentWeek: null };
  const schedule = resolveSchedule({
    plan,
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

function coachErrorMessage(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError) return "מפתח ה-API של Anthropic לא תקין.";
  if (err instanceof Anthropic.RateLimitError) return "יותר מדי בקשות כרגע. נסו שוב בעוד דקה.";
  if (err instanceof Anthropic.APIConnectionError) return "אין חיבור לשירות של Claude. נסו שוב.";
  if (err instanceof Anthropic.APIError) return `שגיאה מהשירות של Claude (${err.status ?? "?"}).`;
  return (err as Error).message || "משהו השתבש.";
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

/** A finished summary goes to every phone that asked for notifications. */
onDebrief(async (debrief, w) => {
  await push.notifyAll({
    title: `ריצה ${w.index} של שבוע ${w.week} נקלטה ✓`,
    body: debrief.text.length > 220 ? `${debrief.text.slice(0, 217)}…` : debrief.text,
    url: "/#today",
    tag: `debrief-${w.id}`,
  });
  await flushStore();
});

export function createApp() {
  const app = express();
  // Behind a host's HTTPS proxy (Render sets RENDER): trust it for the client IP and https detection.
  if (process.env.RENDER || process.env.TRUST_PROXY) app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.use(express.json());

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });
  app.get("/api/session", session);
  app.post("/api/auth/setup", setup);
  app.post("/api/auth/register", register);
  app.post("/api/login", login);
  app.post("/api/logout", logout);

  // Calendar apps cannot log in, so the feed is guarded by a secret token in its address instead,
  // and that token also says whose plan it is.
  app.get("/api/calendar/:token.ics", (req, res) => {
    const runner = runnerByToken("feedToken", req.params.token);
    if (!runner) {
      res.status(404).send("Not found");
      return;
    }
    runAs(runner, () => {
      res.setHeader("Content-Type", "text/calendar; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache");
      res.send(buildCalendar(dashboard(), `${req.protocol}://${req.get("host")}/`));
    });
  });
  // The iPhone Shortcut posts this morning's Apple Health numbers here; it cannot log in either.
  app.post(
    "/api/readiness/:token",
    wrap(async (req, res) => {
      const runner = runnerByToken("ingestToken", req.params.token);
      if (!runner) {
        res.status(404).json({ error: "Not found" });
        return;
      }
      await runAs(runner, () => saveReadiness(req, res));
    }),
  );
  async function saveReadiness(req: Request, res: Response) {
    {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const date = typeof body.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : localToday();
      const entry = {
        date,
        hrv: looseNumber(body.hrv),
        restingHr: looseNumber(body.restingHr ?? body.resting_hr ?? body.rhr),
        sleepHours: sleepHours(body.sleep ?? body.sleepHours ?? body.sleepMinutes ?? body.sleepSeconds),
      };
      if (entry.hrv == null && entry.restingHr == null && entry.sleepHours == null) {
        res.status(400).json({ error: "No numbers found. Send hrv, restingHr and sleep." });
        return;
      }
      save((db) => {
        db.readiness[date] = entry;
        // Keep about four months; the baseline uses two weeks.
        for (const d of Object.keys(db.readiness).sort().slice(0, -120)) delete db.readiness[d];
      });
      await flushStore();
      res.json({ ok: true, saved: entry });
    }
  }
  // Strava's webhook calls arrive without a session (see webhook.ts for what is checked instead).
  app.get("/api/strava/webhook", webhook.verify);
  app.post("/api/strava/webhook", webhook.receive);
  webhook.onWebhookSync(async () => {
    const { refined } = writeDebriefs(dashboard(), localToday());
    await flushStore();
    await refined;
    await flushStore();
  });
  app.use("/api", withRunner);

  // --- Invites (owner only) ----------------------------------------------------------------

  app.get("/api/invites", requireOwner, listInvites);
  app.post("/api/invites", requireOwner, wrap(async (req, res) => {
    createInvite(req, res);
    await flushStore();
  }));
  app.delete("/api/invites/:code", requireOwner, wrap(async (req, res) => {
    deleteInvite(req, res);
    await flushStore();
  }));

  app.get("/api/dashboard", (_req, res) => {
    res.json(dashboard());
  });

  /** Addresses that carry a token, for the settings screen (signed-in users only). */
  app.get("/api/links", (req, res) => {
    const base = `${req.protocol}://${req.get("host")}`;
    res.json({
      calendar: `${base}/api/calendar/${secret("feedToken")}.ics`,
      readiness: `${base}/api/readiness/${secret("ingestToken")}`,
    });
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
        if (Array.isArray(body.runDays)) {
          const days = [...new Set(body.runDays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))];
          if (days.length) db.settings.runDays = days;
        }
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

  // Edit a workout's text by hand; the uploaded plan keeps the original (see withEdits).
  app.put(
    "/api/plan/edits/:id",
    wrap(async (req, res) => {
      const { description, reason } = (req.body ?? {}) as { description?: unknown; reason?: unknown };
      const text = typeof description === "string" ? description.trim() : "";
      if (!text || text.length > 600) {
        res.status(400).json({ error: "הטקסט של האימון ריק או ארוך מדי." });
        return;
      }
      if (!load().plan?.workouts.some((w) => w.id === req.params.id)) {
        res.status(404).json({ error: "אין אימון כזה בתוכנית." });
        return;
      }
      save((db) => {
        db.planEdits[req.params.id] = {
          description: text,
          reason: typeof reason === "string" && reason.trim() ? reason.trim() : "נערך ידנית",
          at: new Date().toISOString(),
        };
      });
      await saved(res);
    }),
  );

  app.delete(
    "/api/plan/edits/:id",
    wrap(async (req, res) => {
      save((db) => {
        delete db.planEdits[req.params.id];
      });
      await saved(res);
    }),
  );

  // --- Coach (Claude) ----------------------------------------------------------------------

  app.get("/api/coach", (_req, res) => {
    res.json(coachView());
  });

  const coachBusy = new Set<string>();
  app.post("/api/coach/messages", async (req, res) => {
    const text = String((req.body as { text?: unknown })?.text ?? "").trim();
    if (!coachConfigured()) {
      res.status(503).json({ error: "המאמן לא מוגדר: חסר ANTHROPIC_API_KEY בשרת." });
      return;
    }
    if (!text || text.length > 4000) {
      res.status(400).json({ error: "ההודעה ריקה או ארוכה מדי." });
      return;
    }
    const runner = currentUserId()!;
    if (coachBusy.has(runner)) {
      res.status(409).json({ error: "המאמן עוד עונה על ההודעה הקודמת." });
      return;
    }
    // Invited runners share the owner's API key, so their questions are capped per day.
    const usage = load().coachUsage;
    const used = usage?.date === localToday() ? usage.count : 0;
    if (!isOwner() && used >= COACH_DAILY_LIMIT) {
      res.status(429).json({ error: `הגעת למכסה של ${COACH_DAILY_LIMIT} שאלות למאמן היום. אפשר להמשיך מחר.` });
      return;
    }
    save((db) => {
      db.coachUsage = { date: localToday(), count: used + 1 };
    });
    coachBusy.add(runner);
    // Server-sent events: the answer arrives as it is written.
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();
    const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    try {
      await coachTurn(text, dashboard(), localToday(), (e: CoachEvent) => send(e.type, e));
      await flushStore();
      send("done", coachView());
    } catch (err) {
      console.error("coach:", err);
      send("error", { message: coachErrorMessage(err) });
    } finally {
      coachBusy.delete(runner);
      res.end();
    }
  });

  app.post(
    "/api/coach/reset",
    wrap(async (_req, res) => {
      resetCoach();
      await flushStore();
      res.json(coachView());
    }),
  );

  app.post(
    "/api/coach/proposals/:id/:decision",
    wrap(async (req, res) => {
      const apply = req.params.decision === "apply";
      if (!apply && req.params.decision !== "dismiss") {
        res.status(404).json({ error: "Not found" });
        return;
      }
      if (!decideProposal(req.params.id, apply)) {
        res.status(409).json({ error: "ההצעה כבר טופלה או לא קיימת." });
        return;
      }
      await flushStore();
      res.json({ coach: coachView(), dashboard: dashboard() });
    }),
  );

  // --- Strava -------------------------------------------------------------------------------

  /** OAuth state -> the runner who started connecting, so a callback cannot land on someone else. */
  const pendingStates = new Map<string, string>();

  app.get("/api/strava/connect", (req, res) => {
    if (!strava.isConfigured()) {
      res.status(400).send("Set STRAVA_CLIENT_ID and STRAVA_CLIENT_SECRET first.");
      return;
    }
    const state = randomBytes(16).toString("hex");
    pendingStates.set(state, currentUserId()!);
    res.redirect(strava.authorizeUrl(state, `${req.protocol}://${req.get("host")}`));
  });

  app.get(
    "/api/strava/callback",
    wrap(async (req, res) => {
      const { code, state, error, scope } = req.query as Record<string, string | undefined>;
      const startedBy = state ? pendingStates.get(state) : undefined;
      if (state) pendingStates.delete(state);
      if (error || !code || !state || startedBy !== currentUserId()) {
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
      // Template summaries are saved now and come back with this response; Claude's follow later.
      const { refined } = writeDebriefs(dashboard(), localToday());
      refined.catch((e) => console.error("debriefs:", e));
      await flushStore();
      res.json({ ...dashboard(), synced: count });
    }),
  );

  // --- Notifications -------------------------------------------------------------------------

  app.get("/api/push/key", (_req, res) => {
    res.json({ publicKey: push.publicKey() });
  });
  app.post(
    "/api/push/subscribe",
    wrap(async (req, res) => {
      if (!push.subscribe((req.body as { subscription?: unknown })?.subscription)) {
        res.status(400).json({ error: "Invalid subscription" });
        return;
      }
      await flushStore();
      res.json({ ok: true });
    }),
  );
  app.post(
    "/api/push/unsubscribe",
    wrap(async (req, res) => {
      push.unsubscribe(String((req.body as { endpoint?: unknown })?.endpoint ?? ""));
      await flushStore();
      res.json({ ok: true });
    }),
  );
  app.post(
    "/api/push/test",
    wrap(async (_req, res) => {
      const result = await push.notifyAll({ title: "בדיקה ✓", body: "ההתראות עובדות. אחרי כל ריצה יגיע לכאן סיכום.", url: "/#today", tag: "test" });
      await flushStore();
      res.json(result);
    }),
  );

  app.get(
    "/api/strava/webhook/status",
    wrap(async (req, res) => {
      res.json(await webhook.status(req));
    }),
  );
  app.post(
    "/api/strava/webhook/:action",
    requireOwner,
    wrap(async (req, res) => {
      const action = req.params.action;
      if (action !== "enable" && action !== "disable") {
        res.status(404).json({ error: "Not found" });
        return;
      }
      const result = action === "enable" ? await webhook.enable(req) : await webhook.disable(req);
      await flushStore();
      res.json(result);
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
