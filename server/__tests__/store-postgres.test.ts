import { describe, expect, it, vi } from "vitest";

/** A stand-in for Postgres that understands the statements the store sends. */
const table = new Map<string, unknown>();
const queries: string[] = [];
// A row from the single-user version, before accounts.
table.set("state", { settings: { raceDate: "2027-02-26", weekStartsOn: 0 } });

vi.mock("pg", () => ({
  default: {
    Pool: class {
      async query(sql: string, params: unknown[] = []) {
        queries.push(sql.split(" ").slice(0, 2).join(" "));
        if (sql.startsWith("CREATE")) return { rows: [] };
        if (sql.startsWith("SELECT")) return { rows: [...table].map(([key, value]) => ({ key, value })) };
        if (sql.startsWith("INSERT")) {
          await new Promise((r) => setTimeout(r, 5)); // slow enough that writes could overlap
          table.set(params[0] as string, JSON.parse(params[1] as string));
          return { rows: [] };
        }
        if (sql.startsWith("DELETE")) {
          table.delete(params[0] as string);
          return { rows: [] };
        }
        throw new Error(`unexpected SQL: ${sql}`);
      }
      async end() {}
    },
  },
}));

process.env.DATABASE_URL = "postgres://user:pw@db.example.com/runs";
const store = await import("../store.ts");

describe("Postgres storage", () => {
  it("loads every row and keeps the single-user row until it is adopted", async () => {
    expect(await store.initStore()).toBe("postgres db.example.com");
    expect(queries.slice(0, 2)).toEqual(["CREATE TABLE", "SELECT key,"]);
    expect(store.hasLegacy()).toBe(true);
    store.createUserDoc("owner", store.takeLegacy());
    await store.flushStore();
    expect(table.has("state")).toBe(false);
    expect(table.get("user:owner")).toMatchObject({ settings: { raceDate: "2027-02-26" } });
  });

  it("stores each runner in their own row, in order", async () => {
    store.runAs("owner", () => {
      store.save((db) => {
        db.settings.weekStartsOn = 1;
      });
    });
    store.runAs("friend", () => {
      store.save((db) => {
        db.settings.raceDate = "2027-03-12";
      });
    });
    store.saveGlobal((g) => {
      g.stravaSubscriptionId = 5;
    });
    await store.flushStore();
    expect(table.get("user:owner")).toMatchObject({ settings: { raceDate: "2027-02-26", weekStartsOn: 1 } });
    expect(table.get("user:friend")).toMatchObject({ settings: { raceDate: "2027-03-12" } });
    expect(table.get("global")).toMatchObject({ stravaSubscriptionId: 5 });
  });

  it("reads everything back after a restart", async () => {
    store.resetStoreForTests();
    await store.initStore();
    expect(store.userIds().sort()).toEqual(["friend", "owner"]);
    expect(store.runAs("friend", () => store.load().settings.raceDate)).toBe("2027-03-12");
    expect(store.loadGlobal().stravaSubscriptionId).toBe(5);
    await store.closeStore();
  });
});
