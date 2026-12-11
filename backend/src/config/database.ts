import { Client, Pool } from "pg";
import fs from "node:fs/promises";
import path from "node:path";
import { env } from "./env";

export const database = new Pool({ connectionString: env.DATABASE_URL });
database.on("error", (error) => {
  console.error("Unexpected PostgreSQL pool error:", error.message);
});

async function ensureDatabaseExists(): Promise<void> {
  const targetUrl = new URL(env.DATABASE_URL);
  const databaseName = decodeURIComponent(targetUrl.pathname.slice(1));
  if (!databaseName) {
    throw new Error("DATABASE_URL must include a PostgreSQL database name.");
  }

  const maintenanceUrl = new URL(targetUrl);
  maintenanceUrl.pathname = "/postgres";
  const client = new Client({ connectionString: maintenanceUrl.toString() });
  try {
    await client.connect();
    const result = await client.query(
      "SELECT 1 FROM pg_database WHERE datname = $1",
      [databaseName],
    );
    if (result.rowCount === 0) {
      const quotedName = `"${databaseName.replaceAll('"', '""')}"`;
      await client.query(`CREATE DATABASE ${quotedName}`);
    }
  } finally {
    await client.end();
  }
}

async function applyMigrations(): Promise<void> {
  const migrationDirectory = path.resolve(__dirname, "../../migrations");
  const migrationNames = (await fs.readdir(migrationDirectory))
    .filter((name) => /^\d+_.+\.sql$/.test(name))
    .sort();
  const connection = await database.connect();

  try {
    await connection.query("BEGIN");
    await connection.query("SELECT pg_advisory_xact_lock(817240625019)");
    await connection.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    await connection.query("COMMIT");

    for (const migrationName of migrationNames) {
      await connection.query("BEGIN");
      try {
        await connection.query("SELECT pg_advisory_xact_lock(817240625019)");
        const applied = await connection.query(
          "SELECT 1 FROM schema_migrations WHERE version = $1",
          [migrationName],
        );
        if (applied.rowCount === 0) {
          const sql = await fs.readFile(
            path.join(migrationDirectory, migrationName),
            "utf8",
          );
          await connection.query(sql);
          await connection.query(
            "INSERT INTO schema_migrations (version) VALUES ($1)",
            [migrationName],
          );
        }
        await connection.query("COMMIT");
      } catch (error) {
        await connection.query("ROLLBACK");
        throw error;
      }
    }
  } catch (error) {
    await connection.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    connection.release();
  }
}

export const databaseReady = ensureDatabaseExists().then(applyMigrations);
