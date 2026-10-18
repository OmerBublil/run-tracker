import { mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "run-tracker-auth-"));
process.env.APP_PASSWORD = "correct horse";
process.env.SESSION_SECRET = "test-secret";

const { createApp } = await import("../app.ts");
const { createSession, resetLoginFailures, verifySession } = await import("../auth.ts");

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

const post = (path: string, body: unknown, cookie = "") =>
  fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", cookie }, body: JSON.stringify(body) });

describe("password login", () => {
  it("keeps the API closed without a session but leaves health and session open", async () => {
    expect((await fetch(`${base}/api/dashboard`)).status).toBe(401);
    expect((await fetch(`${base}/api/health`)).status).toBe(200);
    expect(await (await fetch(`${base}/api/session`)).json()).toEqual({ required: true, authenticated: false });
  });

  it("rejects a wrong password and accepts the right one with an HttpOnly cookie", async () => {
    expect((await post("/api/login", { password: "nope" })).status).toBe(401);
    const ok = await post("/api/login", { password: "correct horse" });
    expect(ok.status).toBe(200);
    const setCookie = ok.headers.get("set-cookie") ?? "";
    expect(setCookie).toMatch(/^rt_session=v1\./);
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");

    const cookie = setCookie.split(";")[0];
    const dash = await fetch(`${base}/api/dashboard`, { headers: { cookie } });
    expect(dash.status).toBe(200);
    expect((await dash.json()).authRequired).toBe(true);
  });

  it("locks out an address after 10 wrong passwords", async () => {
    for (let i = 0; i < 10; i++) await post("/api/login", { password: `guess ${i}` });
    expect((await post("/api/login", { password: "correct horse" })).status).toBe(429);
  });
});

describe("session tokens", () => {
  it("expire, and break when tampered with or when the password changes", () => {
    const now = Date.parse("2026-10-18T10:00:00Z");
    const token = createSession(now);
    expect(verifySession(token, now)).toBe(true);
    expect(verifySession(token, now + 181 * 86_400_000)).toBe(false);
    expect(verifySession(token.replace(/.$/, (c) => (c === "A" ? "B" : "A")), now)).toBe(false);
    process.env.APP_PASSWORD = "new password";
    expect(verifySession(token, now)).toBe(false);
    process.env.APP_PASSWORD = "correct horse";
  });
});
