import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "run-tracker-push-"));

const sent: { endpoint: string; payload: string }[] = [];
const failures = new Map<string, number>();
vi.mock("web-push", async (importOriginal) => {
  const real = (await importOriginal()) as { default: typeof import("web-push") };
  return {
    default: {
      generateVAPIDKeys: real.default.generateVAPIDKeys,
      sendNotification: async (sub: { endpoint: string }, payload: string) => {
        const status = failures.get(sub.endpoint);
        if (status) throw Object.assign(new Error("push service said no"), { statusCode: status });
        sent.push({ endpoint: sub.endpoint, payload });
        return { statusCode: 201, body: "", headers: {} };
      },
    },
  };
});

const push = await import("../push.ts");
const { load, save } = await import("../store.ts");

const sub = (n: number) => ({ endpoint: `https://push.example.com/${n}`, keys: { p256dh: "p", auth: "a" } });

beforeEach(() => {
  sent.length = 0;
  failures.clear();
  save((db) => {
    db.pushSubscriptions = [];
  });
});

describe("push", () => {
  it("makes VAPID keys once and keeps them", () => {
    const key = push.publicKey();
    expect(key).toMatch(/^[A-Za-z0-9_-]{80,}$/);
    expect(push.publicKey()).toBe(key);
  });

  it("stores valid subscriptions once per endpoint and rejects others", () => {
    expect(push.subscribe(sub(1))).toBe(true);
    expect(push.subscribe(sub(1))).toBe(true);
    expect(push.subscribe({ endpoint: "http://insecure.example.com", keys: { p256dh: "p", auth: "a" } })).toBe(false);
    expect(push.subscribe({ endpoint: "https://x" })).toBe(false);
    expect(load().pushSubscriptions.map((s) => s.endpoint)).toEqual([sub(1).endpoint]);
  });

  it("sends to every device and drops the ones the push service says are gone", async () => {
    push.subscribe(sub(1));
    push.subscribe(sub(2));
    push.subscribe(sub(3));
    failures.set(sub(2).endpoint, 410);
    failures.set(sub(3).endpoint, 500); // a temporary error keeps the subscription
    const result = await push.notifyAll({ title: "t", body: "b", url: "/#today" });
    expect(result).toEqual({ sent: 1, removed: 1 });
    expect(JSON.parse(sent[0].payload)).toEqual({ title: "t", body: "b", url: "/#today" });
    expect(load().pushSubscriptions.map((s) => s.endpoint)).toEqual([sub(1).endpoint, sub(3).endpoint]);
  });
});
