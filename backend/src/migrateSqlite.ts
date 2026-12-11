import Database from "better-sqlite3";
import dotenv from "dotenv";
import fs from "node:fs";
import path from "node:path";

dotenv.config({ path: path.resolve(__dirname, "../../.env") });

type SqliteRow = Record<string, unknown>;

function jsonValue(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return JSON.stringify(typeof value === "string" ? JSON.parse(value) : value);
}

async function importSqliteData(): Promise<void> {
  const sqlitePath = path.resolve(process.cwd(), process.env.LEGACY_SQLITE_PATH ?? process.env.DATABASE_PATH ?? "./data/workbench.sqlite");
  if (!fs.existsSync(sqlitePath)) {
    throw new Error(`Legacy SQLite database was not found at ${sqlitePath}.`);
  }

  const { database, databaseReady } = await import("./config/database.js");
  const { closeDatabase } = await import("./services/database.js");
  const sqlite = new Database(sqlitePath, { readonly: true });
  try {
    await databaseReady;
    const projects = sqlite.prepare("SELECT * FROM projects").all() as SqliteRow[];
    const documents = sqlite.prepare("SELECT * FROM documents").all() as SqliteRow[];
    const contents = sqlite.prepare("SELECT * FROM document_contents").all() as SqliteRow[];
    const facts = sqlite.prepare("SELECT * FROM extracted_facts").all() as SqliteRow[];
    const analyses = sqlite.prepare("SELECT * FROM analyses").all() as SqliteRow[];
    const findings = sqlite.prepare("SELECT * FROM findings").all() as SqliteRow[];
    const evidence = sqlite.prepare("SELECT * FROM finding_evidence").all() as SqliteRow[];
    const client = await database.connect();

    try {
      await client.query("BEGIN");
      for (const row of projects) {
        await client.query(
          "INSERT INTO projects (id, name, description, created_at) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING",
          [row.id, row.name, row.description, row.created_at],
        );
      }
      for (const row of documents) {
        await client.query(
          `INSERT INTO documents
            (id, project_id, original_name, stored_path, mime_type, file_size, file_hash, status, created_at, extracted_text, error_message)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
           ON CONFLICT (id) DO NOTHING`,
          [
            row.id,
            row.project_id,
            row.original_name,
            row.stored_path,
            row.mime_type,
            row.file_size,
            row.file_hash,
            row.status,
            row.created_at,
            row.extracted_text,
            row.error_message,
          ],
        );
      }
      for (const row of contents) {
        await client.query(
          `INSERT INTO document_contents (id, document_id, page_number, content, metadata)
           VALUES ($1, $2, $3, $4, $5::jsonb) ON CONFLICT (id) DO NOTHING`,
          [row.id, row.document_id, row.page_number, row.content, jsonValue(row.metadata)],
        );
      }
      for (const row of facts) {
        await client.query(
          `INSERT INTO extracted_facts (id, document_id, field_name, value, normalized_value, source, confidence)
           VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6::jsonb, $7) ON CONFLICT (id) DO NOTHING`,
          [
            row.id,
            row.document_id,
            row.field_name,
            jsonValue(row.value),
            jsonValue(row.normalized_value),
            jsonValue(row.source),
            row.confidence,
          ],
        );
      }
      for (const row of analyses) {
        await client.query(
          `INSERT INTO analyses
            (id, project_id, document_ids, instruction, analysis_type, status, model_name, created_at, completed_at)
           VALUES ($1, $2, $3::jsonb, $4, $5, $6, $7, $8, $9)
           ON CONFLICT (id) DO NOTHING`,
          [
            row.id,
            row.project_id,
            jsonValue(row.document_ids),
            row.instruction,
            row.analysis_type,
            row.status,
            row.model_name,
            row.created_at,
            row.completed_at,
          ],
        );
      }
      for (const row of findings) {
        await client.query(
          `INSERT INTO findings (id, analysis_id, type, field, severity, description, interpretation)
           VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (id) DO NOTHING`,
          [
            row.id,
            row.analysis_id,
            row.type,
            row.field,
            row.severity,
            row.description,
            row.interpretation,
          ],
        );
      }
      for (const row of evidence) {
        await client.query(
          `INSERT INTO finding_evidence (id, finding_id, document_id, document_name, observed_value, source_location)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb) ON CONFLICT (id) DO NOTHING`,
          [
            row.id,
            row.finding_id,
            row.document_id,
            row.document_name,
            jsonValue(row.observed_value),
            jsonValue(row.source_location),
          ],
        );
      }
      for (const table of ["document_contents", "extracted_facts", "finding_evidence"]) {
        await client.query(
          `SELECT setval(pg_get_serial_sequence('${table}', 'id'), COALESCE((SELECT MAX(id) FROM ${table}), 1))`,
        );
      }
      await client.query("COMMIT");
      console.log(`Imported ${projects.length} projects, ${documents.length} documents, and ${analyses.length} analyses from SQLite.`);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  } finally {
    sqlite.close();
    await closeDatabase();
  }
}

void importSqliteData().catch((error: unknown) => {
  console.error("SQLite import failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
