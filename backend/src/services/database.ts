import type { PoolClient } from "pg";
import { database } from "../config/database";
import type { AnalysisRecord, DocumentRecord, ProjectRecord } from "../types";

async function transaction<T>(callback: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await database.connect();
  try {
    await client.query("BEGIN");
    const result = await callback(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function closeDatabase(): Promise<void> {
  await database.end();
}

export async function loadProjects(): Promise<ProjectRecord[]> {
  const result = await database.query(
    'SELECT id, name, description, created_at AS "createdAt" FROM projects ORDER BY created_at DESC',
  );
  return result.rows.map((row) => ({
    id: row.id,
    name: row.name,
    description: row.description ?? undefined,
    createdAt: new Date(row.createdAt).toISOString(),
  }));
}

export async function saveProject(project: ProjectRecord): Promise<void> {
  await database.query(
    "INSERT INTO projects (id, name, description, created_at) VALUES ($1, $2, $3, $4)",
    [project.id, project.name, project.description ?? null, project.createdAt],
  );
}

export async function loadDocuments(): Promise<DocumentRecord[]> {
  const [documents, contents, facts] = await Promise.all([
    database.query("SELECT * FROM documents"),
    database.query("SELECT * FROM document_contents ORDER BY id"),
    database.query("SELECT * FROM extracted_facts ORDER BY id"),
  ]);
  const contentsByDocument = new Map<string, DocumentRecord["contents"]>();
  for (const content of contents.rows) {
    const items = contentsByDocument.get(content.document_id) ?? [];
    items.push({
      pageNumber: content.page_number ?? undefined,
      content: content.content,
      metadata: content.metadata ?? undefined,
    });
    contentsByDocument.set(content.document_id, items);
  }
  const factsByDocument = new Map<string, DocumentRecord["facts"]>();
  for (const fact of facts.rows) {
    const items = factsByDocument.get(fact.document_id) ?? [];
    items.push({
      documentId: fact.document_id,
      documentName: "",
      field: fact.field_name,
      value: fact.value,
      normalizedValue: fact.normalized_value ?? undefined,
      source: fact.source,
      confidence: fact.confidence,
    });
    factsByDocument.set(fact.document_id, items);
  }

  return documents.rows.map((row) => {
    const document: DocumentRecord = {
      id: row.id,
      projectId: row.project_id,
      originalName: row.original_name,
      storedPath: row.stored_path,
      mimeType: row.mime_type,
      fileSize: row.file_size,
      fileHash: row.file_hash,
      processingStatus: row.status,
      createdAt: new Date(row.created_at).toISOString(),
      extractedText: row.extracted_text,
      errorMessage: row.error_message ?? undefined,
      contents: contentsByDocument.get(row.id) ?? [],
      facts: factsByDocument.get(row.id) ?? [],
    };
    for (const fact of document.facts) fact.documentName = document.originalName;
    return document;
  });
}

export async function saveDocument(document: DocumentRecord): Promise<void> {
  await transaction(async (client) => {
    await client.query(
      `INSERT INTO documents
        (id, project_id, original_name, stored_path, mime_type, file_size, file_hash, status, created_at, extracted_text, error_message)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        document.id,
        document.projectId,
        document.originalName,
        document.storedPath,
        document.mimeType,
        document.fileSize,
        document.fileHash,
        document.processingStatus,
        document.createdAt,
        document.extractedText,
        document.errorMessage ?? null,
      ],
    );
    for (const content of document.contents) {
      await client.query(
        "INSERT INTO document_contents (document_id, page_number, content, metadata) VALUES ($1, $2, $3, $4::jsonb)",
        [document.id, content.pageNumber ?? null, content.content, JSON.stringify(content.metadata ?? null)],
      );
    }
    for (const fact of document.facts) {
      await client.query(
        `INSERT INTO extracted_facts (document_id, field_name, value, normalized_value, source, confidence)
         VALUES ($1, $2, $3::jsonb, $4::jsonb, $5::jsonb, $6)`,
        [
          document.id,
          fact.field,
          JSON.stringify(fact.value),
          JSON.stringify(fact.normalizedValue ?? null),
          JSON.stringify(fact.source),
          fact.confidence,
        ],
      );
    }
  });
}

export async function removeDocument(id: string): Promise<void> {
  await transaction(async (client) => {
    await client.query("DELETE FROM analyses WHERE document_ids ? $1", [id]);
    await client.query("DELETE FROM finding_evidence WHERE document_id = $1", [id]);
    await client.query("DELETE FROM documents WHERE id = $1", [id]);
  });
}

export async function removeAnalysis(id: string): Promise<void> {
  await database.query("DELETE FROM analyses WHERE id = $1", [id]);
}

export async function loadAnalyses(): Promise<AnalysisRecord[]> {
  const [analyses, findings, evidence] = await Promise.all([
    database.query('SELECT * FROM analyses ORDER BY created_at'),
    database.query("SELECT * FROM findings ORDER BY id"),
    database.query("SELECT * FROM finding_evidence ORDER BY id"),
  ]);
  const evidenceByFinding = new Map<string, AnalysisRecord["findings"][number]["evidence"]>();
  for (const row of evidence.rows) {
    const items = evidenceByFinding.get(row.finding_id) ?? [];
    items.push({
      documentId: row.document_id,
      documentName: row.document_name,
      value: row.observed_value,
      source: row.source_location,
    });
    evidenceByFinding.set(row.finding_id, items);
  }
  const findingsByAnalysis = new Map<string, AnalysisRecord["findings"]>();
  for (const row of findings.rows) {
    const items = findingsByAnalysis.get(row.analysis_id) ?? [];
    items.push({
      id: row.id,
      analysisId: row.analysis_id,
      type: row.type,
      field: row.field ?? undefined,
      severity: row.severity,
      description: row.description,
      interpretation: row.interpretation ?? undefined,
      evidence: evidenceByFinding.get(row.id) ?? [],
    });
    findingsByAnalysis.set(row.analysis_id, items);
  }
  return analyses.rows.map((row) => ({
    id: row.id,
    projectId: row.project_id,
    documentIds: row.document_ids,
    instruction: row.instruction,
    analysisType: row.analysis_type,
    status: row.status,
    modelName: row.model_name,
    createdAt: new Date(row.created_at).toISOString(),
    completedAt: row.completed_at ? new Date(row.completed_at).toISOString() : undefined,
    findings: findingsByAnalysis.get(row.id) ?? [],
  }));
}

export async function saveAnalysis(analysis: AnalysisRecord): Promise<void> {
  await transaction(async (client) => {
    await client.query(
      `INSERT INTO analyses
        (id, project_id, document_ids, instruction, analysis_type, status, model_name, created_at, completed_at)
       VALUES ($1, $2, $3::jsonb, $4, $5, $6, $7, $8, $9)`,
      [
        analysis.id,
        analysis.projectId,
        JSON.stringify(analysis.documentIds),
        analysis.instruction,
        analysis.analysisType,
        analysis.status,
        analysis.modelName,
        analysis.createdAt,
        analysis.completedAt ?? null,
      ],
    );
    for (const finding of analysis.findings) {
      await client.query(
        `INSERT INTO findings (id, analysis_id, type, field, severity, description, interpretation)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          finding.id,
          finding.analysisId,
          finding.type,
          finding.field ?? null,
          finding.severity,
          finding.description,
          finding.interpretation ?? null,
        ],
      );
      for (const item of finding.evidence) {
        await client.query(
          `INSERT INTO finding_evidence (finding_id, document_id, document_name, observed_value, source_location)
           VALUES ($1, $2, $3, $4::jsonb, $5::jsonb)`,
          [
            finding.id,
            item.documentId,
            item.documentName,
            JSON.stringify(item.value),
            JSON.stringify(item.source),
          ],
        );
      }
    }
  });
}
