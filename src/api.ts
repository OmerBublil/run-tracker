import type { Dashboard, Settings, WorkoutLog } from "../shared/types.ts";

/** The server wants the password (APP_PASSWORD is set and there is no valid session). */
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

export type LogPatch = Partial<WorkoutLog> & { unpin?: boolean };

export const api = {
  dashboard: () => call<Dashboard>("/dashboard"),
  login: (password: string) => call<{ ok: true }>("/login", json("POST", { password })),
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
};

export const STRAVA_CONNECT_URL = "/api/strava/connect";
export const EXPORT_URL = "/api/export.xlsx";
