import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { RequestHandler } from "express";
import { env } from "../config/env";
import { extractDocument } from "../processors/documentProcessors";
import { removeDocument, saveDocument } from "../services/database";
import { documents, projects, analyses } from "../services/workbenchState";
import type { DocumentRecord } from "../types";
import { apiError } from "../utils/apiError";

const acceptedMimeTypes: Record<string, string[]> = {
  ".pdf": ["application/pdf", "application/octet-stream"],
  ".csv": [
    "text/csv",
    "application/csv",
    "application/vnd.ms-excel",
    "text/plain",
    "application/octet-stream",
  ],
  ".txt": ["text/plain", "application/octet-stream"],
};

export const uploadDocuments: RequestHandler = async (request, response) => {
  const projectId = String(request.body.projectId ?? "");
  const files = Array.isArray(request.files)
    ? (request.files as Express.Multer.File[])
    : [];
  if (!projects.has(projectId)) {
    await removeTemporaryUploads(files);
    return apiError(response, 404, "PROJECT_NOT_FOUND", "Project not found.");
  }
  if (files.length === 0) {
    return apiError(response, 400, "NO_DOCUMENTS", "No documents supplied.");
  }
  if (files.reduce((total, file) => total + file.size, 0) > env.MAX_REQUEST_SIZE) {
    await removeTemporaryUploads(files);
    return apiError(
      response,
      413,
      "REQUEST_TOO_LARGE",
      `Upload exceeds the ${env.MAX_REQUEST_SIZE} byte request limit.`,
    );
  }

  const existingCompletedCount = [...documents.values()].filter(
    (document) =>
      document.projectId === projectId &&
      document.processingStatus === "completed",
  ).length;
  if (existingCompletedCount + files.length > env.MAX_ANALYSIS_DOCUMENTS) {
    await removeTemporaryUploads(files);
    return apiError(
      response,
      413,
      "ANALYSIS_DOCUMENT_LIMIT",
      `This workspace can analyze up to ${env.MAX_ANALYSIS_DOCUMENTS} documents. Remove documents or create a new workspace before uploading more.`,
    );
  }

  const records: DocumentRecord[] = [];
  for (const file of files) {
    await fs.chmod(file.path, 0o600);
    const extension = path.extname(file.originalname).toLowerCase();
    const mimeType = normalizedMimeType(extension);
    if (!mimeType) {
      await fs.unlink(file.path).catch(() => undefined);
      records.push(
        await saveFailedDocument(
          file,
          projectId,
          file.mimetype,
          "Unsupported file type. Use PDF, CSV or TXT.",
        ),
      );
      continue;
    }

    const bytes = await fs.readFile(file.path);
    if (!acceptedMimeTypes[extension].includes(file.mimetype)) {
      await fs.unlink(file.path).catch(() => undefined);
      records.push(
        await saveFailedDocument(
          file,
          projectId,
          file.mimetype,
          "File extension and MIME type do not match.",
        ),
      );
      continue;
    }
    if (
      extension === ".pdf" &&
      !bytes.subarray(0, 5).toString("ascii").startsWith("%PDF")
    ) {
      await fs.unlink(file.path).catch(() => undefined);
      records.push(
        await saveFailedDocument(
          file,
          projectId,
          mimeType,
          "Invalid PDF file signature.",
        ),
      );
      continue;
    }
    if (extension !== ".pdf" && !isUtf8Text(bytes)) {
      await fs.unlink(file.path).catch(() => undefined);
      records.push(
        await saveFailedDocument(
          file,
          projectId,
          mimeType,
          "Text file is not valid UTF-8.",
        ),
      );
      continue;
    }

    const fileHash = crypto.createHash("sha256").update(bytes).digest("hex");
    const duplicate = [...documents.values()].find(
      (document) =>
        document.projectId === projectId && document.fileHash === fileHash,
    );
    if (duplicate) {
      await fs.unlink(file.path).catch(() => undefined);
      records.push(
        await saveFailedDocument(
          file,
          projectId,
          mimeType,
          `Duplicate of ${duplicate.originalName}.`,
          fileHash,
        ),
      );
      continue;
    }

    const record: DocumentRecord = {
      id: crypto.randomUUID(),
      projectId,
      originalName: file.originalname,
      storedPath: file.path,
      mimeType,
      fileSize: file.size,
      fileHash,
      processingStatus: "processing",
      createdAt: new Date().toISOString(),
      extractedText: "",
      contents: [],
      facts: [],
    };
    try {
      await extractDocument(record);
    } catch (error) {
      record.processingStatus = "failed";
      record.errorMessage =
        error instanceof Error ? error.message : "Document processing failed.";
    }
    await saveDocument(record);
    documents.set(record.id, record);
    records.push(record);
  }

  response.status(201).json({
    success: true,
    documents: records.map(publicDocument),
  });
};

export const getDocument: RequestHandler<{ id: string }> = (request, response) => {
  const document = documents.get(request.params.id);
  if (!document) {
    return apiError(response, 404, "DOCUMENT_NOT_FOUND", "Document not found.");
  }
  response.json({ success: true, document: publicDocument(document) });
};

export const getDocumentContent: RequestHandler<{ id: string }> = (
  request,
  response,
) => {
  const document = documents.get(request.params.id);
  if (!document) {
    return apiError(response, 404, "DOCUMENT_NOT_FOUND", "Document not found.");
  }
  response.json({
    success: true,
    extractedText: document.extractedText,
    contents: document.contents,
    facts: document.facts,
  });
};

export const deleteDocument: RequestHandler<{ id: string }> = async (
  request,
  response,
) => {
  const document = documents.get(request.params.id);
  if (!document) {
    return apiError(response, 404, "DOCUMENT_NOT_FOUND", "Document not found.");
  }
  const affectedAnalysisIds = [...analyses.values()]
    .filter((analysis) => analysis.documentIds.includes(document.id))
    .map((analysis) => analysis.id);
  await removeDocument(document.id);
  for (const analysisId of affectedAnalysisIds) analyses.delete(analysisId);
  documents.delete(document.id);
  await fs.unlink(document.storedPath).catch(() => undefined);
  response.json({ success: true });
};

function normalizedMimeType(extension: string): string | undefined {
  if (extension === ".pdf") return "application/pdf";
  if (extension === ".csv") return "text/csv";
  if (extension === ".txt") return "text/plain";
  return undefined;
}

function isUtf8Text(bytes: Buffer): boolean {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return !bytes.includes(0);
  } catch {
    return false;
  }
}

async function saveFailedDocument(
  file: Express.Multer.File,
  projectId: string,
  mimeType: string,
  errorMessage: string,
  fileHash = "",
): Promise<DocumentRecord> {
  const record: DocumentRecord = {
    id: crypto.randomUUID(),
    projectId,
    originalName: file.originalname,
    storedPath: file.path,
    mimeType,
    fileSize: file.size,
    fileHash,
    processingStatus: "failed",
    createdAt: new Date().toISOString(),
    extractedText: "",
    contents: [],
    facts: [],
    errorMessage,
  };
  await saveDocument(record);
  documents.set(record.id, record);
  return record;
}

function publicDocument(document: DocumentRecord) {
  return {
    id: document.id,
    projectId: document.projectId,
    originalName: document.originalName,
    mimeType: document.mimeType,
    fileSize: document.fileSize,
    processingStatus: document.processingStatus,
    createdAt: document.createdAt,
    facts: document.facts,
    errorMessage: document.errorMessage,
  };
}

async function removeTemporaryUploads(files: Express.Multer.File[]) {
  await Promise.all(files.map((file) => fs.unlink(file.path).catch(() => undefined)));
}
