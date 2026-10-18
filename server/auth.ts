import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";

/**
 * One shared password (APP_PASSWORD) guards the whole API. Without it the app is open, which is
 * fine on your own computer. A login sets a signed, HttpOnly cookie that lasts 180 days, so the
 * iPhone home-screen app asks for the password once.
 */

const COOKIE = "rt_session";
const MAX_AGE_S = 180 * 24 * 3600;
const MAX_FAILURES = 10;
const FAILURE_WINDOW_MS = 15 * 60_000;

export const authRequired = () => Boolean(process.env.APP_PASSWORD);

/** Changing APP_PASSWORD (or SESSION_SECRET) signs everyone out. */
function signingKey(): Buffer {
  return createHmac("sha256", process.env.SESSION_SECRET ?? "run-tracker").update(process.env.APP_PASSWORD ?? "").digest();
}

const sign = (expires: number) => createHmac("sha256", signingKey()).update(`v1.${expires}`).digest("base64url");

export function createSession(now = Date.now()): string {
  const expires = Math.floor(now / 1000) + MAX_AGE_S;
  return `v1.${expires}.${sign(expires)}`;
}

export function verifySession(token: string | undefined, now = Date.now()): boolean {
  const [version, expiresText, mac] = token?.split(".") ?? [];
  const expires = Number(expiresText);
  if (version !== "v1" || !mac || !Number.isFinite(expires) || expires * 1000 < now) return false;
  const expected = Buffer.from(sign(expires));
  const given = Buffer.from(mac);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Constant-time comparison for tokens carried in addresses. */
export function sameToken(given: unknown, expected: string): boolean {
  if (typeof given !== "string") return false;
  const digest = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(digest(given), digest(expected));
}

export function passwordMatches(given: unknown): boolean {
  if (typeof given !== "string") return false;
  const digest = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(digest(given), digest(process.env.APP_PASSWORD ?? ""));
}

function readCookie(req: Request, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return undefined;
}

export const isAuthenticated = (req: Request) => !authRequired() || verifySession(readCookie(req, COOKIE));

function setCookie(req: Request, res: Response, value: string, maxAge: number) {
  const parts = [`${COOKIE}=${value}`, "Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${maxAge}`];
  if (req.secure) parts.push("Secure");
  res.setHeader("Set-Cookie", parts.join("; "));
}

const failures = new Map<string, number[]>();

/** Too many wrong passwords from one address in 15 minutes. */
function rateLimited(ip: string, now = Date.now()): boolean {
  const recent = (failures.get(ip) ?? []).filter((t) => now - t < FAILURE_WINDOW_MS);
  failures.set(ip, recent);
  return recent.length >= MAX_FAILURES;
}

export function login(req: Request, res: Response) {
  const ip = req.ip ?? "unknown";
  if (rateLimited(ip)) {
    res.status(429).json({ error: "יותר מדי ניסיונות. נסו שוב בעוד רבע שעה." });
    return;
  }
  if (!authRequired() || passwordMatches((req.body as { password?: unknown })?.password)) {
    failures.delete(ip);
    setCookie(req, res, createSession(), MAX_AGE_S);
    res.json({ ok: true });
    return;
  }
  failures.set(ip, [...(failures.get(ip) ?? []), Date.now()]);
  res.status(401).json({ error: "הסיסמה שגויה." });
}

export function logout(req: Request, res: Response) {
  setCookie(req, res, "", 0);
  res.json({ ok: true });
}

/** Paths under /api that work without a session. */
const PUBLIC = new Set(["/health", "/session", "/login", "/strava/webhook"]);
/** Paths that check their own token instead of a session. */
const TOKEN_GUARDED = /^\/(calendar|readiness)\//;

export function requireSession(req: Request, res: Response, next: NextFunction) {
  if (PUBLIC.has(req.path) || TOKEN_GUARDED.test(req.path) || isAuthenticated(req)) {
    next();
    return;
  }
  res.status(401).json({ error: "צריך להתחבר.", auth: true });
}

/** Tests only. */
export function resetLoginFailures() {
  failures.clear();
}
