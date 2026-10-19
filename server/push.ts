import webpush from "web-push";
import { load, loadGlobal, save, saveGlobal } from "./store.ts";

/**
 * Web Push: a notification on the phone when a run's summary is ready. On an iPhone this needs the
 * app added to the home screen (iOS 16.4+). Keys are made once and kept with the data.
 */

export interface StoredSubscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  createdAt: string;
}

/** Push services want a contact; a project address rather than a personal one. */
const SUBJECT = process.env.VAPID_SUBJECT ?? "https://github.com/omerbublil3107/run-tracker";

function vapid() {
  // One key pair for the whole server; subscriptions are per runner.
  let publicKey = loadGlobal().secrets.vapidPublic;
  let privateKey = loadGlobal().secrets.vapidPrivate;
  if (!publicKey || !privateKey) {
    ({ publicKey, privateKey } = webpush.generateVAPIDKeys());
    saveGlobal((g) => {
      g.secrets.vapidPublic = publicKey;
      g.secrets.vapidPrivate = privateKey;
    });
  }
  return { subject: SUBJECT, publicKey, privateKey };
}

export const publicKey = () => vapid().publicKey;

export function subscribe(sub: unknown): boolean {
  const s = sub as Partial<StoredSubscription>;
  if (typeof s?.endpoint !== "string" || !/^https:\/\//.test(s.endpoint) || typeof s.keys?.p256dh !== "string" || typeof s.keys?.auth !== "string") {
    return false;
  }
  save((db) => {
    const others = db.pushSubscriptions.filter((x) => x.endpoint !== s.endpoint);
    db.pushSubscriptions = [...others, { endpoint: s.endpoint!, keys: { p256dh: s.keys!.p256dh, auth: s.keys!.auth }, createdAt: new Date().toISOString() }];
  });
  return true;
}

export function unsubscribe(endpoint: string) {
  save((db) => {
    db.pushSubscriptions = db.pushSubscriptions.filter((x) => x.endpoint !== endpoint);
  });
}

export interface PushMessage {
  title: string;
  body: string;
  url: string;
  tag?: string;
}

/** Sends to every subscribed device; drops subscriptions the push service says are gone. */
export async function notifyAll(message: PushMessage): Promise<{ sent: number; removed: number }> {
  const subs = load().pushSubscriptions;
  const gone: string[] = [];
  let sent = 0;
  const payload = JSON.stringify(message);
  for (const sub of subs) {
    try {
      await webpush.sendNotification(sub, payload, { vapidDetails: vapid(), TTL: 24 * 3600, urgency: "normal" });
      sent++;
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) gone.push(sub.endpoint);
      else console.error("push failed:", status, (e as Error).message);
    }
  }
  if (gone.length) {
    save((db) => {
      db.pushSubscriptions = db.pushSubscriptions.filter((x) => !gone.includes(x.endpoint));
    });
  }
  return { sent, removed: gone.length };
}
