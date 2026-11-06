import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { createPool } from "./db";

async function migrate() {
  const pool = createPool();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('daily-pour-migrations'))");
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
    const directory = path.resolve(__dirname, "../migrations");
    const files = (await readdir(directory)).filter(file => /^\d+_.*\.sql$/.test(file)).sort();
    const baseline = process.argv.includes("--baseline-existing");
    if (baseline) {
      // Explicit one-time adoption of the two migrations applied manually in the walkthrough.
      const { rows: [tables] } = await client.query(`SELECT
        to_regclass('puzzles') IS NOT NULL AND to_regclass('guests') IS NOT NULL
        AND to_regclass('attempts') IS NOT NULL AND to_regclass('one_ranked_attempt_per_puzzle') IS NOT NULL AS present`);
      if (!tables.present) throw new Error("Baseline requires the existing puzzles, guests, attempts tables and ranked index");
    }
    for (const name of files) {
      const rawSql = await readFile(path.join(directory, name), "utf8");
      const sql = rawSql.replace(/\r\n/g, "\n");
      const checksum = createHash("sha256").update(sql).digest("hex");
      const { rows } = await client.query("SELECT checksum FROM schema_migrations WHERE name=$1", [name]);
      if (rows[0]) {
        const rawChecksum = createHash("sha256").update(rawSql).digest("hex");
        if (rows[0].checksum !== checksum && rows[0].checksum !== rawChecksum) {
          throw new Error(`Previously applied migration changed: ${name}`);
        }
        if (rows[0].checksum !== checksum) {
          await client.query("UPDATE schema_migrations SET checksum=$2 WHERE name=$1", [name, checksum]);
        }
        continue;
      }
      const adopt = baseline && ["001_create_puzzles.sql", "002_create_attempts.sql"].includes(name);
      if (!adopt) await client.query(sql);
      await client.query("INSERT INTO schema_migrations(name,checksum) VALUES ($1,$2)", [name, checksum]);
      console.log(`${adopt ? "Adopted existing" : "Applied"}: ${name}`);
    }
    if (process.env.BOOTSTRAP_IAM_USER === "daily_pour_api") {
      // Only the one-off owner migration task can grant application access.
      await client.query(`DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='daily_pour_api') THEN
          CREATE ROLE daily_pour_api LOGIN;
        END IF;
      END $$`);
      await client.query("GRANT rds_iam TO daily_pour_api");
      await client.query("GRANT CONNECT ON DATABASE dailypour TO daily_pour_api");
      await client.query("GRANT USAGE ON SCHEMA public TO daily_pour_api");
      await client.query("GRANT SELECT, INSERT, UPDATE ON puzzles, guests, guest_sessions, attempts TO daily_pour_api");
      console.log("Provisioned limited IAM-authenticated application role");
    }
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); await pool.end(); }
}

migrate().catch(error => { console.error(error.message); process.exitCode = 1; });
