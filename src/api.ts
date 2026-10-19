import type { CoachProposal, CoachView, Dashboard, Settings, WorkoutLog } from "../shared/types.ts";

/** The server wants a sign-in (no valid session cookie). */
export class AuthError extends Error {}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, init);
  const body = (await res.json().catch(() => null)) as (T & { error?: string; auth?: boolean }) | null;
  if (res.status === 401 && body?.auth) throw new AuthError(body.error ?? "צריך להתחבר.");
  if (!res.ok) throw new Error(body?.error ?? `השרת החזיר שגיאה ${res.status}`);
  return body as T;
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export interface WebhookStatus {
  available: boolean;
  enabled: boolean;
  callbackUrl: string;
  reason: string | null;
}

export interface SessionInfo {
  user: { id: string; name: string; email: string; owner: boolean } | null;
  setupNeeded: boolean;
  setupCodeRequired: boolean;
  inviteValid: boolean | null;
}

export interface InviteList {
  invites: { code: string; url: string; createdAt: string; usedBy: string | null }[];
  runners: { name: string; email: string; owner: boolean; createdAt: string }[];
}

export type LogPatch = Partial<WorkoutLog> & { unpin?: boolean };

export const api = {
  dashboard: () => call<Dashboard>("/dashboard"),
  session: (invite: string | null) => call<SessionInfo>(`/session${invite ? `?invite=${encodeURIComponent(invite)}` : ""}`),
  login: (email: string, password: string) => call<{ ok: true }>("/login", json("POST", { email, password })),
  setup: (body: { name: string; email: string; password: string; code: string }) => call<{ ok: true }>("/auth/setup", json("POST", body)),
  register: (body: { name: string; email: string; password: string; invite: string }) => call<{ ok: true }>("/auth/register", json("POST", body)),
  invites: () => call<InviteList>("/invites"),
  createInvite: () => call<InviteList>("/invites", { method: "POST" }),
  deleteInvite: (code: string) => call<InviteList>(`/invites/${code}`, { method: "DELETE" }),
  logout: () => call<{ ok: true }>("/logout", { method: "POST" }),
  uploadPlan: (file: File) =>
    call<Dashboard>("/plan", {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(file.name) },
      body: file,
    }),
  removePlan: () => call<Dashboard>("/plan", { method: "DELETE" }),
  settings: (patch: Partial<Settings>) => call<Dashboard>("/settings", json("PUT", patch)),
  log: (id: string, patch: LogPatch) => call<Dashboard>(`/workouts/${id}/log`, json("PUT", patch)),
  sync: () => call<Dashboard & { synced: number }>("/strava/sync", { method: "POST" }),
  disconnect: () => call<Dashboard>("/strava/disconnect", { method: "POST" }),
  webhook: () => call<WebhookStatus>("/strava/webhook/status"),
  setWebhook: (on: boolean) => call<WebhookStatus>(`/strava/webhook/${on ? "enable" : "disable"}`, { method: "POST" }),
  pushKey: () => call<{ publicKey: string }>("/push/key"),
  pushSubscribe: (subscription: PushSubscriptionJSON) => call<{ ok: true }>("/push/subscribe", json("POST", { subscription })),
  pushUnsubscribe: (endpoint: string) => call<{ ok: true }>("/push/unsubscribe", json("POST", { endpoint })),
  pushTest: () => call<{ sent: number; removed: number }>("/push/test", { method: "POST" }),
  links: () => call<{ calendar: string; readiness: string }>("/links"),
};

export type CoachStreamEvent =
  | { type: "text"; delta: string }
  | { type: "proposal"; proposal: CoachProposal }
  | { type: "notice"; text: string };

/** Sends a message to the coach and reads the server-sent events of the answer as they arrive. */
async function coachSend(text: string, onEvent: (e: CoachStreamEvent) => void): Promise<CoachView> {
  const res = await fetch("/api/coach/messages", json("POST", { text }));
  if (!res.ok || !res.body) {
    const body = (await res.json().catch(() => null)) as { error?: string; auth?: boolean } | null;
    if (res.status === 401 && body?.auth) throw new AuthError(body.error ?? "צריך להתחבר.");
    throw new Error(body?.error ?? `השרת החזיר שגיאה ${res.status}`);
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    let end: number;
    while ((end = buffer.indexOf("\n\n")) >= 0) {
      const chunk = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      const event = /^event: (.*)$/m.exec(chunk)?.[1];
      const data = JSON.parse(/^data: (.*)$/m.exec(chunk)?.[1] ?? "null");
      if (event === "done") return data as CoachView;
      if (event === "error") throw new Error((data as { message: string }).message);
      if (event === "text" || event === "proposal" || event === "notice") onEvent(data as CoachStreamEvent);
    }
  }
  throw new Error("החיבור נקטע לפני שהתשובה הסתיימה.");
}

export const coachApi = {
  get: () => call<CoachView>("/coach"),
  send: coachSend,
  reset: () => call<CoachView>("/coach/reset", { method: "POST" }),
  decide: (id: string, apply: boolean) =>
    call<{ coach: CoachView; dashboard: Dashboard }>(`/coach/proposals/${id}/${apply ? "apply" : "dismiss"}`, {
      method: "POST",
    }),
  revertEdit: (workoutId: string) => call<Dashboard>(`/plan/edits/${workoutId}`, { method: "DELETE" }),
  editWorkout: (workoutId: string, description: string) =>
    call<Dashboard>(`/plan/edits/${workoutId}`, json("PUT", { description, reason: "נערך ידנית" })),
};

export const STRAVA_CONNECT_URL = "/api/strava/connect";
export const EXPORT_URL = "/api/export.xlsx";
