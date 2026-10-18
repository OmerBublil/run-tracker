// Copies the local data (data/db.json) into the hosted Postgres database, replacing what is there.
// Run: DATABASE_URL='postgresql://…' npm run push-data
import { readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("Set DATABASE_URL to the Neon connection string first.");
  process.exit(1);
}
const file = join(process.env.DATA_DIR ?? join(import.meta.dirname, "..", "data"), "db.json");
const state = readFileSync(file, "utf8");
const parsed = JSON.parse(state) as { plan?: { workouts?: unknown[] } | null; activities?: object };

const pool = new pg.Pool({ connectionString: url, max: 1 });
await pool.query("CREATE TABLE IF NOT EXISTS run_tracker (key text PRIMARY KEY, value jsonb NOT NULL)");
await pool.query(
  "INSERT INTO run_tracker (key, value) VALUES ('state', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
  [state],
);
await pool.end();
console.log(
  `Copied ${file} to ${new URL(url).host}: ${parsed.plan?.workouts?.length ?? 0} workouts, ${Object.keys(parsed.activities ?? {}).length} runs.`,
);
console.log("Restart the Render service (Manual Deploy → Restart) so it reads the new data.");
