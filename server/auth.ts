import { createHash, createHmac, randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import {
  createUserDoc,
  currentUserId,
  globalSecret,
  loadGlobal,
  runAs,
  saveGlobal,
  takeLegacy,
  type Account,
} from "./store.ts";

/**
 * Accounts. The first account is the owner: it is created on the setup screen (guarded by SETUP_CODE
 * when that is set, which it must be on a public server) and adopts any data from the single-user
 * version. Everyone else signs up through an invite link the owner makes. A sign-in sets a signed,
 * HttpOnly cookie for 180 days, so the iPhone home-screen app asks once.
 */

const COOKIE = "rt_session";
const MAX_AGE_S = 180 * 24 * 3600;
const MAX_FAILURES = 10;
const FAILURE_WINDOW_MS = 15 * 60_000;

// ---------- passwords ----------

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 32);
  return `scrypt$${salt.toString("base64url")}$${hash.toString("base64url")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, salt, hash] = stored.split("$");
  if (scheme !== "scrypt" || !salt || !hash) return false;
  const expected = Buffer.from(hash, "base64url");
  const given = scryptSync(password, Buffer.from(salt, "base64url"), expected.length);
  return timingSafeEqual(given, expected);
}

/** Constant-time comparison for tokens carried in addresses. */
export function sameToken(given: unknown, expected: string): boolean {
  if (typeof given !== "string") return false;
  const digest = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(digest(given), digest(expected));
}

// ---------- sessions ----------

const signingKey = () => process.env.SESSION_SECRET ?? globalSecret("sessionKey");
const sign = (payload: string) => createHmac("sha256", signingKey()).update(payload).digest("base64url");

export function createSession(userId: string, now = Date.now()): string {
  const expires = Math.floor(now / 1000) + MAX_AGE_S;
  return `v2.${userId}.${expires}.${sign(`v2.${userId}.${expires}`)}`;
}

/** The account a session token belongs to, or null when it is missing, forged, expired or deleted. */
export function sessionUser(token: string | undefined, now = Date.now()): Account | null {
  const [version, userId, expiresText, mac] = token?.split(".") ?? [];
  const expires = Number(expiresText);
  if (version !== "v2" || !userId || !mac || !Number.isFinite(expires) || expires * 1000 < now) return null;
  const expected = Buffer.from(sign(`v2.${userId}.${expires}`));
  const given = Buffer.from(mac);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  return loadGlobal().accounts.find((a) => a.id === userId) ?? null;
}

function readCookie(req: Request, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return undefined;
}

export const requestUser = (req: Request) => sessionUser(readCookie(req, COOKIE));

function setCookie(req: Request, res: Response, value: string, maxAge: number) {
  const parts = [`${COOKIE}=${value}`, "Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${maxAge}`];
  if (req.secure) parts.push("Secure");
  res.setHeader("Set-Cookie", parts.join("; "));
}

// ---------- rate limiting ----------

const failures = new Map<string, number[]>();

function rateLimited(req: Request, res: Response): boolean {
  const ip = req.ip ?? "unknown";
  const recent = (failures.get(ip) ?? []).filter((t) => Date.now() - t < FAILURE_WINDOW_MS);
  failures.set(ip, recent);
  if (recent.length < MAX_FAILURES) return false;
  res.status(429).json({ error: "יותר מדי ניסיונות. נסו שוב בעוד רבע שעה." });
  return true;
}
const fail = (req: Request) => failures.set(req.ip ?? "unknown", [...(failures.get(req.ip ?? "unknown") ?? []), Date.now()]);

/** Tests only. */
export function resetLoginFailures() {
  failures.clear();
}

// ---------- accounts ----------

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  owner: boolean;
}
export const publicUser = (a: Account): PublicUser => ({ id: a.id, name: a.name, email: a.email, owner: a.owner });

const normalEmail = (e: unknown) => (typeof e === "string" ? e.trim().toLowerCase() : "");

function validate(body: Record<string, unknown>): { name: string; email: string; password: string } | string {
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = normalEmail(body.email);
  const password = typeof body.password === "string" ? body.password : "";
  if (!name || name.length > 60) return "צריך שם (עד 60 תווים).";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return "כתובת המייל לא תקינה.";
  if (password.length < 8) return "הסיסמה צריכה להיות באורך 8 תווים לפחות.";
  if (loadGlobal().accounts.some((a) => a.email === email)) return "כבר יש חשבון עם המייל הזה.";
  return { name, email, password };
}

function signIn(req: Request, res: Response, account: Account) {
  setCookie(req, res, createSession(account.id), MAX_AGE_S);
  res.json({ ok: true, user: publicUser(account) });
}

export const setupNeeded = () => loadGlobal().accounts.length === 0;

/** The first account: the owner. Adopts the single-user data of earlier versions. */
export function setup(req: Request, res: Response) {
  if (rateLimited(req, res)) return;
  if (!setupNeeded()) {
    res.status(409).json({ error: "החשבון הראשי כבר נוצר. נכנסים עם מייל וסיסמה." });
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const code = process.env.SETUP_CODE?.trim();
  if (code && !sameToken(body.code, code)) {
    fail(req);
    res.status(403).json({ error: "קוד ההתקנה שגוי." });
    return;
  }
  const v = validate(body);
  if (typeof v === "string") {
    res.status(400).json({ error: v });
    return;
  }
  const account: Account = { id: randomUUID(), name: v.name, email: v.email, passwordHash: hashPassword(v.password), owner: true, createdAt: new Date().toISOString() };
  const legacy = takeLegacy();
  // The webhook subscription id lived with the single runner; it belongs to the server now.
  const subscriptionId = legacy?.strava?.subscriptionId ?? null;
  createUserDoc(account.id, legacy);
  saveGlobal((g) => {
    g.accounts.push(account);
    if (subscriptionId) g.stravaSubscriptionId = subscriptionId;
  });
  signIn(req, res, account);
}

/** Everyone after the owner, with an unused invite code. */
export function register(req: Request, res: Response) {
  if (rateLimited(req, res)) return;
  const body = (req.body ?? {}) as Record<string, unknown>;
  const invite = loadGlobal().invites.find((i) => i.usedBy == null && sameToken(body.invite, i.code));
  if (!invite) {
    fail(req);
    res.status(403).json({ error: "קישור ההזמנה לא תקף או שכבר השתמשו בו." });
    return;
  }
  const v = validate(body);
  if (typeof v === "string") {
    res.status(400).json({ error: v });
    return;
  }
  const account: Account = { id: randomUUID(), name: v.name, email: v.email, passwordHash: hashPassword(v.password), owner: false, createdAt: new Date().toISOString() };
  createUserDoc(account.id);
  saveGlobal((g) => {
    g.accounts.push(account);
    g.invites.find((i) => i.code === invite.code)!.usedBy = account.id;
  });
  signIn(req, res, account);
}

/** A hash that never matches, checked when the email is unknown so timing does not reveal accounts. */
const DUMMY_HASH = hashPassword(randomBytes(16).toString("hex"));

export function login(req: Request, res: Response) {
  if (rateLimited(req, res)) return;
  const body = (req.body ?? {}) as Record<string, unknown>;
  const account = loadGlobal().accounts.find((a) => a.email === normalEmail(body.email));
  const ok = verifyPassword(typeof body.password === "string" ? body.password : "", account?.passwordHash ?? DUMMY_HASH);
  if (!account || !ok) {
    fail(req);
    res.status(401).json({ error: "המייל או הסיסמה שגויים." });
    return;
  }
  failures.delete(req.ip ?? "unknown");
  signIn(req, res, account);
}

export function logout(req: Request, res: Response) {
  setCookie(req, res, "", 0);
  res.json({ ok: true });
}

export function session(req: Request, res: Response) {
  const user = requestUser(req);
  const invite = typeof req.query.invite === "string" ? req.query.invite : null;
  res.json({
    user: user ? publicUser(user) : null,
    setupNeeded: setupNeeded(),
    setupCodeRequired: Boolean(process.env.SETUP_CODE?.trim()),
    inviteValid: invite ? loadGlobal().invites.some((i) => i.usedBy == null && sameToken(invite, i.code)) : null,
  });
}

// ---------- owner: invites and runners ----------

export const isOwner = () => loadGlobal().accounts.find((a) => a.id === currentUserId())?.owner === true;

export function requireOwner(_req: Request, res: Response, next: NextFunction) {
  if (isOwner()) next();
  else res.status(403).json({ error: "רק בעל החשבון הראשי יכול לעשות את זה." });
}

export function listInvites(req: Request, res: Response) {
  const base = `${req.protocol}://${req.get("host")}`;
  const g = loadGlobal();
  res.json({
    invites: g.invites.map((i) => ({
      code: i.code,
      url: `${base}/?invite=${i.code}`,
      createdAt: i.createdAt,
      usedBy: i.usedBy ? (g.accounts.find((a) => a.id === i.usedBy)?.name ?? "—") : null,
    })),
    runners: g.accounts.map((a) => ({ name: a.name, email: a.email, owner: a.owner, createdAt: a.createdAt })),
  });
}

export function createInvite(req: Request, res: Response) {
  const code = randomBytes(12).toString("base64url");
  saveGlobal((g) => {
    g.invites.push({ code, createdAt: new Date().toISOString(), usedBy: null });
  });
  listInvites(req, res);
}

export function deleteInvite(req: Request, res: Response) {
  saveGlobal((g) => {
    g.invites = g.invites.filter((i) => i.code !== req.params.code || i.usedBy != null);
  });
  listInvites(req, res);
}

// ---------- the gate ----------

/** Paths under /api that work without a session. */
const PUBLIC = new Set(["/health", "/session", "/login", "/logout", "/auth/setup", "/auth/register", "/strava/webhook"]);
/** Paths that find their runner by a token in the address instead (see app.ts). */
const TOKEN_GUARDED = /^\/(calendar|readiness)\//;

/**
 * Every other /api request runs as the signed-in runner: load() and save() everywhere below work on
 * their document only. (Tests without accounts set a default runner instead; see useDefaultUser.)
 */
export function withRunner(req: Request, res: Response, next: NextFunction) {
  const user = requestUser(req);
  if (user) {
    runAs(user.id, next);
    return;
  }
  if (PUBLIC.has(req.path) || TOKEN_GUARDED.test(req.path) || currentUserId()) {
    next();
    return;
  }
  res.status(401).json({ error: "צריך להתחבר.", auth: true });
}
