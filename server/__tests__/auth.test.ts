import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "run-tracker-auth-"));
process.env.DATA_DIR = dir;
process.env.SETUP_CODE = "let-me-in";
process.env.SESSION_SECRET = "test-secret";
// Data from the single-user version, waiting to be adopted by the first account.
writeFileSync(join(dir, "db.json"), JSON.stringify({ settings: { raceDate: "2027-02-26", weekStartsOn: 0 }, strava: { tokens: null, athleteName: null, lastSyncAt: null, subscriptionId: 77 } }));

const { useDefaultUser, loadGlobal } = await import("../store.ts");
useDefaultUser(null);
const { createApp } = await import("../app.ts");
const { createSession, resetLoginFailures, sessionUser, hashPassword, verifyPassword } = await import("../auth.ts");

let base = "";
let close = () => {};
beforeAll(async () => {
  const server = createApp().listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => server.close();
});
afterAll(() => close());
beforeEach(() => resetLoginFailures());

const call = async (method: string, path: string, body?: unknown, cookie = "") => {
  const res = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const setCookie = res.headers.get("set-cookie") ?? "";
  return { status: res.status, body: await res.json().catch(() => null), cookie: setCookie.split(";")[0] };
};

let owner = "";
let friend = "";

describe("accounts", () => {
  it("starts with setup, guarded by the setup code", async () => {
    expect((await call("GET", "/api/session")).body).toMatchObject({ user: null, setupNeeded: true, setupCodeRequired: true });
    expect((await call("GET", "/api/dashboard")).status).toBe(401);
    expect((await call("POST", "/api/auth/setup", { name: "Omer", email: "o@x.com", password: "longenough", code: "wrong" })).status).toBe(403);
    const ok = await call("POST", "/api/auth/setup", { name: "Omer", email: "O@X.com", password: "longenough", code: "let-me-in" });
    expect(ok.status).toBe(200);
    expect(ok.body.user).toMatchObject({ name: "Omer", email: "o@x.com", owner: true });
    expect(ok.cookie).toMatch(/^rt_session=v2\./);
    owner = ok.cookie;
    expect((await call("POST", "/api/auth/setup", { name: "B", email: "b@x.com", password: "longenough", code: "let-me-in" })).status).toBe(409);
  });

  it("gives the owner the single-user data and moves the webhook subscription to the server", async () => {
    const d = await call("GET", "/api/dashboard", undefined, owner);
    expect(d.body.settings.raceDate).toBe("2027-02-26");
    expect(d.body.user).toMatchObject({ owner: true });
    expect(loadGlobal().stravaSubscriptionId).toBe(77);
    expect(readFileSync(join(dir, "db.adopted.json"), "utf8")).toContain("2027-02-26");
  });

  it("lets others in only with an invite from the owner", async () => {
    expect((await call("POST", "/api/auth/register", { name: "Dan", email: "d@x.com", password: "longenough", invite: "nope" })).status).toBe(403);
    const list = await call("POST", "/api/invites", {}, owner);
    const code: string = list.body.invites[0].code;
    expect(list.body.invites[0].url).toContain(`/?invite=${code}`);
    expect((await call("GET", `/api/session?invite=${code}`)).body.inviteValid).toBe(true);
    const ok = await call("POST", "/api/auth/register", { name: "Dan", email: "d@x.com", password: "longenough", invite: code });
    expect(ok.status).toBe(200);
    expect(ok.body.user.owner).toBe(false);
    friend = ok.cookie;
    // One use per invite.
    expect((await call("POST", "/api/auth/register", { name: "Eve", email: "e@x.com", password: "longenough", invite: code })).status).toBe(403);
    // Invites are the owner's to make.
    expect((await call("POST", "/api/invites", {}, friend)).status).toBe(403);
  });

  it("keeps each runner's data apart", async () => {
    await call("PUT", "/api/settings", { raceDate: "2027-03-12" }, friend);
    expect((await call("GET", "/api/dashboard", undefined, friend)).body.settings.raceDate).toBe("2027-03-12");
    expect((await call("GET", "/api/dashboard", undefined, owner)).body.settings.raceDate).toBe("2027-02-26");
    // Each runner has their own calendar address, and it shows their own plan.
    const ownerLinks = (await call("GET", "/api/links", undefined, owner)).body;
    const friendLinks = (await call("GET", "/api/links", undefined, friend)).body;
    expect(ownerLinks.calendar).not.toBe(friendLinks.calendar);
    const ics = await fetch(friendLinks.calendar.replace(/^https?:\/\/[^/]+/, base));
    expect(ics.status).toBe(200);
  });

  it("signs in with email and password, and rejects wrong ones", async () => {
    expect((await call("POST", "/api/login", { email: "d@x.com", password: "wrong-password" })).status).toBe(401);
    expect((await call("POST", "/api/login", { email: "nobody@x.com", password: "whatever1" })).status).toBe(401);
    const ok = await call("POST", "/api/login", { email: "D@x.com ", password: "longenough" });
    expect(ok.status).toBe(200);
    expect((await call("GET", "/api/dashboard", undefined, ok.cookie)).body.settings.raceDate).toBe("2027-03-12");
  });

  it("locks out an address after 10 wrong passwords", async () => {
    for (let i = 0; i < 10; i++) await call("POST", "/api/login", { email: "d@x.com", password: `guess-${i}` });
    expect((await call("POST", "/api/login", { email: "d@x.com", password: "longenough" })).status).toBe(429);
  });
});

describe("sessions and passwords", () => {
  it("expire, break when tampered with, and end when the account is gone", () => {
    const id = loadGlobal().accounts[0].id;
    const now = Date.parse("2026-10-19T10:00:00Z");
    const token = createSession(id, now);
    expect(sessionUser(token, now)?.id).toBe(id);
    expect(sessionUser(token, now + 181 * 86_400_000)).toBeNull();
    expect(sessionUser(token.replace(/.$/, (c) => (c === "A" ? "B" : "A")), now)).toBeNull();
    expect(sessionUser(createSession("no-such-account", now), now)).toBeNull();
  });

  it("stores passwords as salted scrypt hashes", () => {
    const h = hashPassword("correct horse");
    expect(h).toMatch(/^scrypt\$/);
    expect(h).not.toContain("correct");
    expect(hashPassword("correct horse")).not.toBe(h);
    expect(verifyPassword("correct horse", h)).toBe(true);
    expect(verifyPassword("wrong", h)).toBe(false);
  });
});
