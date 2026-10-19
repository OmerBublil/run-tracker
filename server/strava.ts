import { buildHistogram } from "../shared/heart-rate.ts";
import { ANALYSIS_VERSION, detectSegments, toSeries } from "../shared/segments.ts";
import type { Activity } from "../shared/types.ts";
import { load, save, type StravaTokens } from "./store.ts";

const AUTH_URL = "https://www.strava.com/oauth/authorize";
const TOKEN_URL = "https://www.strava.com/oauth/token";
export const API = "https://www.strava.com/api/v3";

/** Strava sport types that count as a run. Walks are left out on purpose. */
const RUN_TYPES = new Set(["Run", "TrailRun", "VirtualRun"]);

// Trimmed: a space pasted along with a key makes Strava reject it with no useful message.
export const env = () => ({
  clientId: (process.env.STRAVA_CLIENT_ID ?? "").trim(),
  clientSecret: (process.env.STRAVA_CLIENT_SECRET ?? "").trim(),
  redirectUri: process.env.STRAVA_REDIRECT_URI?.trim() || null,
});

export const isConfigured = () => Boolean(env().clientId && env().clientSecret);

/** `origin` is where the app was opened, used unless STRAVA_REDIRECT_URI pins the callback. */
export function authorizeUrl(state: string, origin: string): string {
  const { clientId, redirectUri } = env();
  const q = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri ?? `${origin}/api/strava/callback`,
    response_type: "code",
    approval_prompt: "auto",
    scope: "read,activity:read_all",
    state,
  });
  return `${AUTH_URL}?${q}`;
}

interface TokenResponse {
  access_token: string;
  refresh_token: string;
  expires_at: number;
  athlete?: { id?: number; firstname?: string; lastname?: string };
}

async function tokenRequest(body: Record<string, string>): Promise<TokenResponse> {
  const { clientId, clientSecret } = env();
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, ...body }),
  });
  if (body.grant_type === "refresh_token" && (res.status === 400 || res.status === 401)) {
    disconnect();
    throw new Error(REVOKED_MESSAGE);
  }
  if (!res.ok) throw new Error(`Strava token request failed (${res.status}): ${await res.text()}`);
  return (await res.json()) as TokenResponse;
}

/** Strava refused the token (access revoked in Strava's settings): forget it so the app asks to reconnect. */
function revoked(res: Response): boolean {
  if (res.status !== 401) return false;
  disconnect();
  return true;
}

const REVOKED_MESSAGE = "סטרבה ביטלה את הגישה. צריך להתחבר מחדש מההגדרות.";

const toTokens = (t: TokenResponse): StravaTokens => ({
  accessToken: t.access_token,
  refreshToken: t.refresh_token,
  expiresAt: t.expires_at,
});

export async function exchangeCode(code: string) {
  const t = await tokenRequest({ code, grant_type: "authorization_code" });
  const name = [t.athlete?.firstname, t.athlete?.lastname].filter(Boolean).join(" ") || null;
  save((db) => {
    db.strava.tokens = toTokens(t);
    db.strava.athleteName = name;
    db.strava.athleteId = t.athlete?.id ?? null;
  });
}

export async function accessToken(): Promise<string> {
  const tokens = load().strava.tokens;
  if (!tokens) throw new Error("Strava is not connected");
  if (tokens.expiresAt - 120 > Date.now() / 1000) return tokens.accessToken;
  const t = await tokenRequest({ refresh_token: tokens.refreshToken, grant_type: "refresh_token" });
  save((db) => {
    db.strava.tokens = toTokens(t);
  });
  return t.access_token;
}

interface StravaActivity {
  id: number;
  name: string;
  sport_type?: string;
  type: string;
  start_date_local: string;
  distance: number;
  moving_time: number;
  elapsed_time: number;
  average_heartrate?: number;
  max_heartrate?: number;
  has_heartrate?: boolean;
}

export function toActivity(a: StravaActivity): Activity {
  return {
    id: a.id,
    name: a.name,
    sportType: a.sport_type ?? a.type,
    // Strava suffixes the local time with "Z" although it is not UTC; keep the wall-clock part.
    startLocal: a.start_date_local.slice(0, 19),
    distanceM: a.distance,
    movingS: a.moving_time,
    elapsedS: a.elapsed_time,
    avgHr: a.average_heartrate != null ? Math.round(a.average_heartrate) : null,
    maxHr: a.max_heartrate != null ? Math.round(a.max_heartrate) : null,
    hasHr: Boolean(a.has_heartrate),
  };
}

/** Pulls every run since `afterDay` and upserts it. Returns how many runs were seen. */
export async function syncActivities(afterDay: string): Promise<number> {
  const token = await accessToken();
  // Webhook events are routed by athlete id; connections made before it was kept learn it here.
  if (load().strava.athleteId == null) {
    const res = await fetch(`${API}/athlete`, { headers: { Authorization: `Bearer ${token}` } });
    if (res.ok) {
      const me = (await res.json()) as { id?: number };
      save((db) => {
        db.strava.athleteId = me.id ?? null;
      });
    }
  }
  const after = Math.floor(Date.parse(`${afterDay}T00:00:00Z`) / 1000) - 86_400;
  const runs: Activity[] = [];
  for (let page = 1; page < 20; page++) {
    const q = new URLSearchParams({ after: String(after), per_page: "200", page: String(page) });
    const res = await fetch(`${API}/athlete/activities?${q}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (revoked(res)) throw new Error(REVOKED_MESSAGE);
    if (!res.ok) throw new Error(`Strava activities request failed (${res.status}): ${await res.text()}`);
    const batch = (await res.json()) as StravaActivity[];
    runs.push(...batch.filter((a) => RUN_TYPES.has(a.sport_type ?? a.type)).map(toActivity));
    if (batch.length < 200) break;
  }
  save((db) => {
    // Merge so a heart-rate histogram fetched on an earlier sync is kept.
    for (const run of runs) db.activities[String(run.id)] = { ...db.activities[String(run.id)], ...run };
    db.strava.lastSyncAt = new Date().toISOString();
  });
  await fetchStreams(token);
  return runs.length;
}

/** Stream requests per sync, well inside Strava's 100 requests per 15 minutes. */
const STREAMS_PER_SYNC = 40;

interface StreamSet {
  time?: { data: number[] };
  heartrate?: { data: number[] };
  velocity_smooth?: { data: number[] };
  distance?: { data: number[] };
}

/** What the streams of one activity are boiled down to; null fields mean "fetched, not available". */
export function analyseStreams(streams: StreamSet): Pick<Activity, "hrHistogram" | "segments" | "series" | "analysisVersion"> {
  const time = streams.time?.data;
  const hr = streams.heartrate?.data ?? null;
  const velocity = streams.velocity_smooth?.data;
  const distance = streams.distance?.data;
  const histogram = time && hr ? buildHistogram(time, hr) : null;
  if (!time || !velocity || !distance) return { hrHistogram: histogram, segments: null, series: null, analysisVersion: ANALYSIS_VERSION };
  const s = { time, velocity, distance, heartrate: hr };
  return { hrHistogram: histogram, segments: detectSegments(s), series: toSeries(s), analysisVersion: ANALYSIS_VERSION };
}

/**
 * Fetches speed and heart-rate streams of runs not analysed yet, newest first, and keeps the
 * heart-rate histogram, the running/walking segments and a thinned series for drawing.
 */
async function fetchStreams(token: string) {
  const pending = Object.values(load().activities)
    // New runs, and runs analysed by an older version of the detection.
    .filter((a) => a.segments === undefined || (a.segments !== null && (a.analysisVersion ?? 1) < ANALYSIS_VERSION))
    .sort((a, b) => b.startLocal.localeCompare(a.startLocal))
    .slice(0, STREAMS_PER_SYNC);
  for (const a of pending) {
    const keys = "time,distance,heartrate,velocity_smooth";
    const res = await fetch(`${API}/activities/${a.id}/streams?keys=${keys}&key_by_type=true`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 429 || revoked(res)) break; // rate limited or revoked: stop here
    let result: ReturnType<typeof analyseStreams> = { hrHistogram: null, segments: null, series: null, analysisVersion: ANALYSIS_VERSION };
    if (res.ok) result = analyseStreams((await res.json()) as StreamSet);
    else if (res.status !== 404) continue; // transient error: try again next sync
    save((db) => {
      const stored = db.activities[String(a.id)];
      if (stored) Object.assign(stored, result);
    });
  }
}

export function disconnect() {
  save((db) => {
    db.strava = { tokens: null, athleteName: null, lastSyncAt: null, athleteId: null };
  });
}
