import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "run-tracker-test-"));
process.env.STRAVA_CLIENT_ID = "1";
process.env.STRAVA_CLIENT_SECRET = "s";

const { load, save } = await import("../store.ts");
const { syncActivities } = await import("../strava.ts");

const activity = (id: number, sport: string, hr: boolean) => ({
  id,
  name: `a${id}`,
  sport_type: sport,
  type: sport,
  start_date_local: `2026-10-0${id}T07:00:00Z`,
  distance: 4000,
  moving_time: 1800,
  elapsed_time: 1900,
  average_heartrate: hr ? 145.4 : undefined,
  max_heartrate: hr ? 160.6 : undefined,
  has_heartrate: hr,
});

const calls: string[] = [];

beforeAll(() => {
  save((db) => {
    db.strava.tokens = { accessToken: "t", refreshToken: "r", expiresAt: Date.now() / 1000 + 3600 };
  });
  vi.stubGlobal("fetch", async (url: string) => {
    calls.push(url);
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (url.includes("/athlete/activities")) {
      return json([activity(1, "Run", true), activity(2, "Walk", true), activity(3, "TrailRun", false), activity(4, "Run", true)]);
    }
    if (url.includes("/activities/4/streams")) return json({ time: { data: [0, 10, 20] }, heartrate: { data: [140, 145, 150] } });
    if (url.includes("/activities/1/streams")) return json({ message: "Rate Limit Exceeded" }, 429);
    return json({}, 404);
  });
});

afterAll(() => vi.unstubAllGlobals());

describe("syncActivities", () => {
  it("keeps runs only, fetches heart-rate streams newest first and stops on rate limit", async () => {
    expect(await syncActivities("2026-10-01")).toBe(3);
    const acts = load().activities;
    expect(Object.keys(acts).sort()).toEqual(["1", "3", "4"]);
    expect(acts["4"]).toMatchObject({ avgHr: 145, maxHr: 161, hrHistogram: { "145": 10, "150": 10 } });
    expect(acts["1"].hrHistogram).toBeUndefined(); // rate limited: retried next sync
    expect(acts["3"].hrHistogram).toBeUndefined(); // no heart rate: never requested
    expect(calls.filter((c) => c.includes("/streams"))).toHaveLength(2);
  });

  it("keeps a fetched histogram when the activity list is synced again", async () => {
    await syncActivities("2026-10-01");
    expect(load().activities["4"].hrHistogram).toEqual({ "145": 10, "150": 10 });
  });

  it("forgets the connection when Strava says the access was revoked", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 401 }));
    await expect(syncActivities("2026-10-01")).rejects.toThrow("להתחבר מחדש");
    expect(load().strava.tokens).toBeNull();
    expect(load().activities["4"]).toBeDefined(); // runs already synced are kept
  });
});
