import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { DocumentRecord, Finding } from "../types";

type Project = { id: string; name: string; description?: string; createdAt: string };
type Analysis = {
  id: string;
  projectId: string;
  documentIds: string[];
  instruction: string;
  analysisType: string;
  status: string;
  modelName: string;
  createdAt: string;
  completedAt?: string;
  findings: Finding[];
};

const databasePath = path.resolve(process.cwd(), process.env.DATABASE_PATH ?? "./data/workbench.sqlite");
fs.mkdirSync(path.dirname(databasePath), { recursive: true });
export const database = new Database(databasePath);
fs.chmodSync(databasePath, 0o600);

database.pragma("foreign_keys = ON");
database.exec(fs.readFileSync(path.resolve(__dirname, "../../schema.sql"), "utf8"));

function parseJson<T>(value: string): T {
  return JSON.parse(value) as T;
}

export function loadProjects(): Project[] {
  return database.prepare("SELECT id, name, description, created_at AS createdAt FROM projects ORDER BY created_at DESC").all() as Project[];
}

export function saveProject(project: Project): void {
  database.prepare("INSERT INTO projects (id, name, description, created_at) VALUES (?, ?, ?, ?)").run(project.id, project.name, project.description ?? null, project.createdAt);
}

export function loadDocuments(): DocumentRecord[] {
  const rows = database.prepare("SELECT * FROM documents").all() as Array<Record<string, unknown>>;
  return rows.map((row) => {
    const id = String(row.id);
    const contents = database.prepare("SELECT page_number AS pageNumber, content, metadata FROM document_contents WHERE document_id = ? ORDER BY id").all(id) as Array<{ pageNumber: number | null; content: string; metadata: string | null }>;
    const facts = database.prepare("SELECT field_name AS field, value, normalized_value AS normalizedValue, source, confidence FROM extracted_facts WHERE document_id = ? ORDER BY id").all(id) as Array<{ field: string; value: string; normalizedValue: string | null; source: string; confidence: number }>;
    return {
      id,
      projectId: String(row.project_id),
      originalName: String(row.original_name),
      storedPath: String(row.stored_path),
      mimeType: String(row.mime_type),
      fileSize: Number(row.file_size),
      fileHash: String(row.file_hash),
      processingStatus: String(row.status) as DocumentRecord["processingStatus"],
      createdAt: String(row.created_at),
      extractedText: String(row.extracted_text),
      errorMessage: row.error_message ? String(row.error_message) : undefined,
      contents: contents.map((content) => ({ pageNumber: content.pageNumber ?? undefined, content: content.content, metadata: content.metadata ? parseJson<object>(content.metadata) : undefined })),
      facts: facts.map((fact) => ({
        documentId: id,
        documentName: String(row.original_name),
        field: fact.field,
        value: parseJson(fact.value),
        normalizedValue: fact.normalizedValue === null ? undefined : parseJson(fact.normalizedValue),
        source: parseJson(fact.source),
        confidence: fact.confidence,
      })),
    };
  });
}

export function saveDocument(document: DocumentRecord): void {
  const insertDocument = database.prepare(`
    INSERT INTO documents (id, project_id, original_name, stored_path, mime_type, file_size, file_hash, status, created_at, extracted_text, error_message)
    VALUES (@id, @projectId, @originalName, @storedPath, @mimeType, @fileSize, @fileHash, @processingStatus, @createdAt, @extractedText, @errorMessage)
  `);
  const insertContent = database.prepare("INSERT INTO document_contents (document_id, page_number, content, metadata) VALUES (?, ?, ?, ?)");
  const insertFact = database.prepare("INSERT INTO extracted_facts (document_id, field_name, value, normalized_value, source, confidence) VALUES (?, ?, ?, ?, ?, ?)");
  database.transaction(() => {
    insertDocument.run({ ...document, errorMessage: document.errorMessage ?? null });
    for (const content of document.contents) insertContent.run(document.id, content.pageNumber ?? null, content.content, content.metadata ? JSON.stringify(content.metadata) : null);
    for (const fact of document.facts) insertFact.run(document.id, fact.field, JSON.stringify(fact.value), fact.normalizedValue === undefined ? null : JSON.stringify(fact.normalizedValue), JSON.stringify(fact.source), fact.confidence);
  })();
}

export function removeDocument(id: string): void {
  database.prepare("DELETE FROM documents WHERE id = ?").run(id);
}

export function loadAnalyses(): Analysis[] {
  const rows = database.prepare("SELECT * FROM analyses ORDER BY created_at").all() as Array<Record<string, unknown>>;
  return rows.map((row) => {
    const findings = database.prepare("SELECT * FROM findings WHERE analysis_id = ? ORDER BY rowid").all(String(row.id)) as Array<Record<string, unknown>>;
    return {
      id: String(row.id),
      projectId: String(row.project_id),
      documentIds: parseJson<string[]>(String(row.document_ids)),
      instruction: String(row.instruction),
      analysisType: String(row.analysis_type),
      status: String(row.status),
      modelName: String(row.model_name),
      createdAt: String(row.created_at),
      completedAt: row.completed_at ? String(row.completed_at) : undefined,
      findings: findings.map((finding) => {
        const evidence = database.prepare("SELECT * FROM finding_evidence WHERE finding_id = ? ORDER BY id").all(String(finding.id)) as Array<Record<string, unknown>>;
        return {
          id: String(finding.id),
          analysisId: String(row.id),
          type: String(finding.type) as Finding["type"],
          field: finding.field ? String(finding.field) : undefined,
          severity: String(finding.severity) as Finding["severity"],
          description: String(finding.description),
          interpretation: finding.interpretation ? String(finding.interpretation) : undefined,
          evidence: evidence.map((item) => ({
            documentId: String(item.document_id),
            documentName: String(item.document_name),
            value: parseJson(String(item.observed_value)),
            source: parseJson(String(item.source_location)),
          })),
        };
      }),
    };
  });
}

export function saveAnalysis(analysis: Analysis): void {
  const insertAnalysis = database.prepare(`
    INSERT INTO analyses (id, project_id, document_ids, instruction, analysis_type, status, model_name, created_at, completed_at)
    VALUES (@id, @projectId, @documentIds, @instruction, @analysisType, @status, @modelName, @createdAt, @completedAt)
  `);
  const insertFinding = database.prepare(`
    INSERT INTO findings (id, analysis_id, type, field, severity, description, interpretation)
    VALUES (@id, @analysisId, @type, @field, @severity, @description, @interpretation)
  `);
  const insertEvidence = database.prepare(`
    INSERT INTO finding_evidence (finding_id, document_id, document_name, observed_value, source_location)
    VALUES (?, ?, ?, ?, ?)
  `);
  database.transaction(() => {
    insertAnalysis.run({ ...analysis, documentIds: JSON.stringify(analysis.documentIds), completedAt: analysis.completedAt ?? null });
    for (const finding of analysis.findings) {
      insertFinding.run({ ...finding, interpretation: finding.interpretation ?? null });
      for (const evidence of finding.evidence) insertEvidence.run(finding.id, evidence.documentId, evidence.documentName, JSON.stringify(evidence.value), JSON.stringify(evidence.source));
    }
  })();
}
