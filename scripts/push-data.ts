// Copies the local data into the hosted Postgres database, replacing what is there.
// Run: DATABASE_URL='postgresql://…' npm run push-data
//
// With accounts (data/global.json + data/users/*.json) every row is copied as is, so the same email and
// password work on the hosted app. Before the first account (only data/db.json) it is copied as the
// single-user row, which the owner account adopts on the hosted setup screen.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("Set DATABASE_URL to the Neon connection string first.");
  process.exit(1);
}
const dir = process.env.DATA_DIR ?? join(import.meta.dirname, "..", "data");
const read = (file: string) => readFileSync(join(dir, file), "utf8");

const rows: [string, string][] = [];
if (existsSync(join(dir, "global.json"))) {
  rows.push(["global", read("global.json")]);
  const users = existsSync(join(dir, "users")) ? readdirSync(join(dir, "users")).filter((f) => f.endsWith(".json")) : [];
  for (const f of users) rows.push([`user:${f.slice(0, -5)}`, read(join("users", f))]);
} else if (existsSync(join(dir, "db.json"))) {
  rows.push(["state", read("db.json")]);
} else {
  console.error(`Nothing to copy in ${dir}.`);
  process.exit(1);
}

const client = new pg.Client({ connectionString: url });
await client.connect();
await client.query("CREATE TABLE IF NOT EXISTS run_tracker (key text PRIMARY KEY, value jsonb NOT NULL)");
await client.query("BEGIN");
await client.query("DELETE FROM run_tracker");
for (const [key, value] of rows) {
  await client.query("INSERT INTO run_tracker (key, value) VALUES ($1, $2)", [key, value]);
}
await client.query("COMMIT");
await client.end();

const host = new URL(url).host;
const runners = rows.filter(([k]) => k.startsWith("user:")).length;
console.log(
  rows[0][0] === "state"
    ? `Copied ${dir}/db.json to ${host}. Create the owner account on the hosted app to adopt it.`
    : `Copied the accounts and ${runners} runner(s) to ${host}. Sign in with the same email and password.`,
);
console.log("Restart the Render service (Manual Deploy → Restart) so it reads the new data.");
