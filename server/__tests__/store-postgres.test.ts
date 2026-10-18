import { describe, expect, it, vi } from "vitest";

/** A stand-in for Postgres that understands the three statements the store sends. */
const table = new Map<string, unknown>();
const queries: string[] = [];

vi.mock("pg", () => ({
  default: {
    Pool: class {
      async query(sql: string, params: unknown[] = []) {
        queries.push(sql.split(" ").slice(0, 2).join(" "));
        if (sql.startsWith("CREATE")) return { rows: [] };
        if (sql.startsWith("SELECT")) {
          const value = table.get(params[0] as string);
          return { rows: value ? [{ value }] : [] };
        }
        if (sql.startsWith("INSERT")) {
          await new Promise((r) => setTimeout(r, 5)); // slow enough that writes could overlap
          table.set(params[0] as string, JSON.parse(params[1] as string));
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
  it("creates the table, starts empty, and stores every change in order", async () => {
    expect(await store.initStore()).toBe("postgres db.example.com");
    expect(queries.slice(0, 2)).toEqual(["CREATE TABLE", "SELECT value"]);
    expect(store.load().plan).toBeNull();

    store.save((db) => {
      db.settings.raceDate = "2027-01-29";
    });
    store.save((db) => {
      db.settings.weekStartsOn = 1;
    });
    await store.flushStore();
    expect(table.get("state")).toMatchObject({ settings: { raceDate: "2027-01-29", weekStartsOn: 1 } });
  });

  it("reads the stored state back after a restart", async () => {
    store.resetStoreForTests();
    await store.initStore();
    expect(store.load().settings).toEqual({ raceDate: "2027-01-29", weekStartsOn: 1 });
    await store.closeStore();
  });
});
