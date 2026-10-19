import type { Request, Response } from "express";
import { addDays, localToday } from "./dates.ts";
import { globalSecret, load, loadGlobal, peekUser, runAs, save, saveGlobal, userIds } from "./store.ts";
import * as strava from "./strava.ts";

/**
 * Strava's webhook: Strava calls us when an activity is created, changed or deleted, so a new run
 * arrives within a minute instead of the next time the app is opened. Events are not signed, so
 * their content is never trusted: a matching event only triggers a normal sync from the API.
 * Needs a public https address (the hosted app); localhost cannot receive them.
 */

interface StravaEvent {
  object_type?: string;
  object_id?: number;
  aspect_type?: string;
  owner_id?: number;
  subscription_id?: number;
  updates?: Record<string, string>;
}

const DEBOUNCE_MS = Number(process.env.WEBHOOK_DEBOUNCE_MS ?? 15_000);
const timers = new Map<string, ReturnType<typeof setTimeout>>();
let afterSync: (() => Promise<void>) | null = null;

/** What to run after a webhook-triggered sync (summaries, notifications); set by the app. */
export function onWebhookSync(fn: () => Promise<void>) {
  afterSync = fn;
}

/** Several events in a row (a run uploaded, then renamed) become one sync, per runner. */
function scheduleSync(runner: string) {
  clearTimeout(timers.get(runner));
  timers.set(runner, setTimeout(() => {
    timers.delete(runner);
    void runAs(runner, async () => {
      try {
        const db = load();
        const { planStart } = await import("./schedule.ts");
        const start = db.plan ? planStart(db.plan, db.settings) : null;
        await strava.syncActivities(start ?? addDays(localToday(), -180));
        await afterSync?.();
      } catch (e) {
        console.error("webhook sync:", (e as Error).message);
      }
    });
  }, DEBOUNCE_MS));
}

/** GET: Strava checks the address when the subscription is created. */
export function verify(req: Request, res: Response) {
  const q = req.query as Record<string, string | undefined>;
  if (q["hub.mode"] === "subscribe" && q["hub.verify_token"] === globalSecret("webhookVerifyToken") && q["hub.challenge"]) {
    res.json({ "hub.challenge": q["hub.challenge"] });
    return;
  }
  res.status(403).json({ error: "Verification failed" });
}

/** POST: an event. Answered at once (Strava wants a reply within 2 seconds), handled after. */
export function receive(req: Request, res: Response) {
  res.status(200).json({ ok: true });
  const e = (req.body ?? {}) as StravaEvent;
  const subscription = loadGlobal().stravaSubscriptionId;
  if (!subscription || e.subscription_id !== subscription || typeof e.owner_id !== "number") return;
  // The athlete id says whose run this is.
  const runner = userIds().find((id) => {
    const s = peekUser(id)?.strava;
    return s?.tokens && s.athleteId === e.owner_id;
  });
  if (!runner) return;

  runAs(runner, () => {
    if (e.object_type === "athlete" && e.updates?.authorized === "false") {
      strava.disconnect();
      return;
    }
    if (e.object_type !== "activity" || typeof e.object_id !== "number") return;
    if (e.aspect_type === "delete") {
      save((db) => {
        delete db.activities[String(e.object_id)];
      });
      return;
    }
    scheduleSync(runner);
  });
}

async function stravaForm(method: string, path: string, body?: Record<string, string>): Promise<unknown> {
  const { clientId, clientSecret } = strava.env();
  const params = new URLSearchParams({ client_id: clientId, client_secret: clientSecret, ...body });
  const url = method === "POST" ? `${strava.API}${path}` : `${strava.API}${path}?${params}`;
  const res = await fetch(url, {
    method,
    headers: method === "POST" ? { "Content-Type": "application/x-www-form-urlencoded" } : undefined,
    body: method === "POST" ? params : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Strava ${method} ${path} failed (${res.status}): ${text}`);
  return text ? JSON.parse(text) : null;
}

export interface WebhookStatus {
  available: boolean;
  enabled: boolean;
  callbackUrl: string;
  reason: string | null;
}

const isLocal = (host: string) => /^(localhost|127\.|\[::1\]|0\.0\.0\.0)/.test(host) || /^\d+\.\d+\.\d+\.\d+(:\d+)?$/.test(host);

export function callbackUrl(req: Request): string {
  return `${req.protocol}://${req.get("host")}/api/strava/webhook`;
}

export async function status(req: Request): Promise<WebhookStatus> {
  const host = req.get("host") ?? "";
  const base = { callbackUrl: callbackUrl(req) };
  if (!strava.isConfigured()) return { ...base, available: false, enabled: false, reason: "סטרבה לא מוגדרת." };
  if (isLocal(host) || req.protocol !== "https") {
    return { ...base, available: false, enabled: false, reason: "צריך כתובת ציבורית ב-https; זמין אחרי העלאת האתר לאינטרנט." };
  }
  const subs = (await stravaForm("GET", "/push_subscriptions")) as { id: number; callback_url: string }[];
  const mine = subs.find((s) => s.callback_url === base.callbackUrl);
  saveGlobal((g) => {
    g.stravaSubscriptionId = mine?.id ?? null;
  });
  return { ...base, available: true, enabled: Boolean(mine), reason: subs.length && !mine ? "לאפליקציית ה-API יש כבר מנוי לכתובת אחרת." : null };
}

export async function enable(req: Request): Promise<WebhookStatus> {
  const current = await status(req);
  if (!current.available || current.enabled) return current;
  // Learn the athlete id for connections made before it was stored.
  if (load().strava.athleteId == null && load().strava.tokens) {
    const token = await strava.accessToken();
    const me = (await (await fetch(`${strava.API}/athlete`, { headers: { Authorization: `Bearer ${token}` } })).json()) as { id?: number };
    save((db) => {
      db.strava.athleteId = me.id ?? null;
    });
  }
  // Strava calls verify() before this returns, with the token we pass here.
  const created = (await stravaForm("POST", "/push_subscriptions", {
    callback_url: current.callbackUrl,
    verify_token: globalSecret("webhookVerifyToken"),
  })) as { id: number };
  saveGlobal((g) => {
    g.stravaSubscriptionId = created.id;
  });
  return { ...current, enabled: true, reason: null };
}

export async function disable(req: Request): Promise<WebhookStatus> {
  const id = loadGlobal().stravaSubscriptionId;
  if (id) await stravaForm("DELETE", `/push_subscriptions/${id}`);
  saveGlobal((g) => {
    g.stravaSubscriptionId = null;
  });
  return status(req);
}
