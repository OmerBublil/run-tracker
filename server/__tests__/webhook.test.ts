import { mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "run-tracker-webhook-"));
process.env.STRAVA_CLIENT_ID = "1";
process.env.STRAVA_CLIENT_SECRET = "s";
process.env.WEBHOOK_DEBOUNCE_MS = "20";
delete process.env.APP_PASSWORD;

const { createApp } = await import("../app.ts");
const { load, save, secret } = await import("../store.ts");

let base = "";
let close = () => {};
const realFetch = globalThis.fetch;
let stravaListCalls = 0;

beforeAll(async () => {
  const server = createApp().listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => server.close();
  // Calls to our own server go through; calls to Strava are answered here.
  vi.stubGlobal("fetch", async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    if (!u.includes("strava.com")) return realFetch(url, init);
    if (u.includes("/athlete/activities")) {
      stravaListCalls++;
      return new Response("[]", { status: 200 });
    }
    return new Response("{}", { status: 404 });
  });
});
afterAll(() => {
  close();
  vi.unstubAllGlobals();
});
beforeEach(() => {
  stravaListCalls = 0;
  save((db) => {
    db.strava = { tokens: { accessToken: "t", refreshToken: "r", expiresAt: Date.now() / 1000 + 3600 }, athleteName: "x", lastSyncAt: null, athleteId: 42, subscriptionId: 7 };
    db.activities = { "900": { id: 900, name: "a", sportType: "Run", startLocal: "2026-10-20T07:00:00", distanceM: 4000, movingS: 1800, elapsedS: 1800, avgHr: null, maxHr: null } };
  });
});

const post = (body: unknown) =>
  realFetch(`${base}/api/strava/webhook`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const settle = () => new Promise((r) => setTimeout(r, 150));

describe("webhook verification", () => {
  it("echoes the challenge only with the right token", async () => {
    const good = await realFetch(`${base}/api/strava/webhook?hub.mode=subscribe&hub.challenge=abc&hub.verify_token=${secret("webhookVerifyToken")}`);
    expect(await good.json()).toEqual({ "hub.challenge": "abc" });
    const bad = await realFetch(`${base}/api/strava/webhook?hub.mode=subscribe&hub.challenge=abc&hub.verify_token=nope`);
    expect(bad.status).toBe(403);
  });
});

describe("webhook events", () => {
  it("ignores events for another subscription or another athlete", async () => {
    expect((await post({ object_type: "activity", aspect_type: "delete", object_id: 900, owner_id: 42, subscription_id: 99 })).status).toBe(200);
    await post({ object_type: "activity", aspect_type: "delete", object_id: 900, owner_id: 1, subscription_id: 7 });
    await settle();
    expect(load().activities["900"]).toBeDefined();
  });

  it("removes a deleted activity", async () => {
    await post({ object_type: "activity", aspect_type: "delete", object_id: 900, owner_id: 42, subscription_id: 7 });
    await settle();
    expect(load().activities["900"]).toBeUndefined();
  });

  it("turns a burst of create/update events into one sync from the API", async () => {
    await post({ object_type: "activity", aspect_type: "create", object_id: 901, owner_id: 42, subscription_id: 7 });
    await post({ object_type: "activity", aspect_type: "update", object_id: 901, owner_id: 42, subscription_id: 7 });
    await settle();
    expect(stravaListCalls).toBe(1);
  });

  it("disconnects when the athlete revokes access", async () => {
    await post({ object_type: "athlete", aspect_type: "update", object_id: 42, owner_id: 42, subscription_id: 7, updates: { authorized: "false" } });
    await settle();
    expect(load().strava.tokens).toBeNull();
  });
});

describe("webhook settings", () => {
  it("is not available on a local address", async () => {
    const s = await (await realFetch(`${base}/api/strava/webhook/status`)).json();
    expect(s).toMatchObject({ available: false, enabled: false });
  });
});
