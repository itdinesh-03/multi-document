import express from "express";
import cors from "cors";
import multer from "multer";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import path from "node:path";
import { z } from "zod";
import { analyzeWithGemini, GeminiProviderError } from "./ai/geminiProvider";
import { extractDocument } from "./processors/documentProcessors";
import { compareFacts } from "./services/comparisonService";
import { loadAnalyses, loadDocuments, loadProjects, removeDocument, saveAnalysis, saveDocument, saveProject } from "./services/database";
import { DocumentRecord, Finding } from "./types";

export const app = express();
app.use(cors({ origin: process.env.FRONTEND_URL ?? "http://localhost:5173" }));
app.use(express.json());

const aiProvider = (process.env.AI_PROVIDER ?? "mock").trim().toLowerCase();
if (aiProvider !== "gemini" && aiProvider !== "mock") throw new Error("AI_PROVIDER must be either gemini or mock.");

const uploadDir = path.resolve(process.cwd(), process.env.UPLOAD_DIR ?? "./storage/uploads");
fsSync.mkdirSync(uploadDir, { recursive: true, mode: 0o700 });
fsSync.chmodSync(uploadDir, 0o700);

const projects = new Map(loadProjects().map((project) => [project.id, project]));
const documents = new Map(loadDocuments().map((document) => [document.id, document]));
const analyses = new Map(loadAnalyses().map((analysis) => [analysis.id, analysis]));

const maxDocuments = Number(process.env.MAX_DOCUMENTS ?? 10);
const maxFileSize = Number(process.env.MAX_FILE_SIZE ?? 10485760);
const maxRequestSize = Number(process.env.MAX_REQUEST_SIZE ?? 52428800);
const upload = multer({
  storage: multer.diskStorage({
    destination: uploadDir,
    filename: (_req, file, callback) => callback(null, `${crypto.randomUUID()}${path.extname(file.originalname).toLowerCase()}`),
  }),
  limits: { fileSize: maxFileSize, files: maxDocuments },
});

const projectSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000).optional(),
});

app.get("/api/health", (_req, res) => res.json({
  success: true,
  status: "ok",
  provider: aiProvider === "gemini" ? "gemini" : "deterministic-mock",
  model: aiProvider === "gemini" ? process.env.AI_MODEL || "gemini-2.5-flash" : undefined,
  configured: aiProvider !== "gemini" || Boolean(process.env.AI_API_KEY),
  database: "sqlite",
}));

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

app.post("/api/projects", (req, res) => {
  const parsed = projectSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, error: parsed.error.issues[0].message });
  const project = { id: crypto.randomUUID(), ...parsed.data, createdAt: new Date().toISOString() };
  saveProject(project);
  projects.set(project.id, project);
  res.status(201).json({ success: true, project });
});

app.get("/api/projects", (_req, res) => {
  const result = [...projects.values()].sort((left, right) => right.createdAt.localeCompare(left.createdAt)).map((project) => ({
    ...project,
    documents: [...documents.values()].filter((document) => document.projectId === project.id).map(publicDocument),
  }));
  res.json({ success: true, projects: result });
});

app.get("/api/projects/:id", (req, res) => {
  const project = projects.get(req.params.id);
  if (!project) return res.status(404).json({ success: false, error: "Project not found." });
  res.json({
    success: true,
    project: {
      ...project,
      documents: [...documents.values()].filter((document) => document.projectId === project.id).map(publicDocument),
      analyses: [...analyses.values()].filter((analysis) => analysis.projectId === project.id),
    },
  });
});

app.post("/api/documents/upload", upload.array("documents", maxDocuments), async (req, res) => {
  const projectId = String(req.body.projectId ?? "");
  if (!projects.has(projectId)) return res.status(404).json({ success: false, error: "Project not found." });
  if (!req.files || !Array.isArray(req.files) || req.files.length === 0) {
    return res.status(400).json({ success: false, error: "No documents supplied." });
  }
  const uploadedFiles = req.files as Express.Multer.File[];
  if (uploadedFiles.reduce((sum, file) => sum + file.size, 0) > maxRequestSize) {
    await Promise.all(uploadedFiles.map((file) => fs.unlink(file.path).catch(() => undefined)));
    return res.status(413).json({ success: false, error: `Upload exceeds the ${maxRequestSize} byte request limit.` });
  }

  const records: DocumentRecord[] = [];
  for (const file of uploadedFiles) {
    await fs.chmod(file.path, 0o600);
    const ext = path.extname(file.originalname).toLowerCase();
    let mimeType = file.mimetype;
    const allowed = ext === ".pdf" || ext === ".csv" || ext === ".txt";
    if (!allowed) {
      await fs.unlink(file.path).catch(() => undefined);
      records.push({ id: crypto.randomUUID(), projectId, originalName: file.originalname, storedPath: file.path, mimeType, fileSize: file.size, fileHash: "", processingStatus: "failed", createdAt: new Date().toISOString(), extractedText: "", contents: [], facts: [], errorMessage: "Unsupported file type. Use PDF, CSV or TXT." });
      continue;
    }
    if (ext === ".pdf") mimeType = "application/pdf";
    if (ext === ".csv") mimeType = "text/csv";
    if (ext === ".txt") mimeType = "text/plain";

    const bytes = await fs.readFile(file.path);
    const acceptedMimeTypes: Record<string, string[]> = {
      ".pdf": ["application/pdf", "application/octet-stream"],
      ".csv": ["text/csv", "application/csv", "application/vnd.ms-excel", "text/plain", "application/octet-stream"],
      ".txt": ["text/plain", "application/octet-stream"],
    };
    if (!acceptedMimeTypes[ext].includes(file.mimetype)) {
      await fs.unlink(file.path).catch(() => undefined);
      records.push({ id: crypto.randomUUID(), projectId, originalName: file.originalname, storedPath: file.path, mimeType: file.mimetype, fileSize: file.size, fileHash: "", processingStatus: "failed", createdAt: new Date().toISOString(), extractedText: "", contents: [], facts: [], errorMessage: "File extension and MIME type do not match." });
      continue;
    }
    if (ext === ".pdf" && !(bytes.subarray(0, 5).toString("ascii").startsWith("%PDF"))) {
      await fs.unlink(file.path).catch(() => undefined);
      records.push({ id: crypto.randomUUID(), projectId, originalName: file.originalname, storedPath: file.path, mimeType, fileSize: file.size, fileHash: "", processingStatus: "failed", createdAt: new Date().toISOString(), extractedText: "", contents: [], facts: [], errorMessage: "Invalid PDF file signature." });
      continue;
    }
    if (ext !== ".pdf") {
      try {
        new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        if (bytes.includes(0)) throw new Error("Binary content is not supported.");
      } catch {
        await fs.unlink(file.path).catch(() => undefined);
        records.push({ id: crypto.randomUUID(), projectId, originalName: file.originalname, storedPath: file.path, mimeType, fileSize: file.size, fileHash: "", processingStatus: "failed", createdAt: new Date().toISOString(), extractedText: "", contents: [], facts: [], errorMessage: "Text file is not valid UTF-8." });
        continue;
      }
    }
    const fileHash = crypto.createHash("sha256").update(bytes).digest("hex");
    const duplicate = [...documents.values()].find((document) => document.projectId === projectId && document.fileHash === fileHash);
    if (duplicate) {
      await fs.unlink(file.path).catch(() => undefined);
      records.push({ id: crypto.randomUUID(), projectId, originalName: file.originalname, storedPath: file.path, mimeType, fileSize: file.size, fileHash, processingStatus: "failed", createdAt: new Date().toISOString(), extractedText: "", contents: [], facts: [], errorMessage: `Duplicate of ${duplicate.originalName}.` });
      continue;
    }

    const record: DocumentRecord = { id: crypto.randomUUID(), projectId, originalName: file.originalname, storedPath: file.path, mimeType, fileSize: file.size, fileHash, processingStatus: "processing", createdAt: new Date().toISOString(), extractedText: "", contents: [], facts: [] };
    try {
      await extractDocument(record);
    } catch (error) {
      record.processingStatus = "failed";
      record.errorMessage = error instanceof Error ? error.message : "Document processing failed.";
    }
    documents.set(record.id, record);
    saveDocument(record);
    records.push(record);
  }
  res.status(201).json({ success: true, documents: records.map(publicDocument) });
});

app.get("/api/documents/:id", (req, res) => {
  const document = documents.get(req.params.id);
  if (!document) return res.status(404).json({ success: false, error: "Document not found." });
  res.json({ success: true, document: publicDocument(document) });
});

app.get("/api/documents/:id/content", (req, res) => {
  const document = documents.get(req.params.id);
  if (!document) return res.status(404).json({ success: false, error: "Document not found." });
  res.json({ success: true, extractedText: document.extractedText, contents: document.contents, facts: document.facts });
});

app.delete("/api/documents/:id", async (req, res) => {
  const document = documents.get(req.params.id);
  if (!document) return res.status(404).json({ success: false, error: "Document not found." });
  await fs.unlink(document.storedPath).catch(() => undefined);
  documents.delete(req.params.id);
  removeDocument(req.params.id);
  res.json({ success: true });
});

function selectFactsForInstruction<T extends { field: string }>(instruction: string, facts: T[]): T[] {
  const prompt = instruction.toLowerCase();
  if (/\b(all (fields|facts|information)|everything|every field)\b/.test(prompt)) return facts;
  const requestedGroups: RegExp[] = [];
  if (/\b(name|names|company|companies|legal entity)\b/.test(prompt)) requestedGroups.push(/name|company|entity/);
  if (/\b(registration|licen[cs]e|permit|identifier|number)\b/.test(prompt)) requestedGroups.push(/registration|licen[cs]e|permit|number|identifier/);
  if (/\b(address|location)\b/.test(prompt)) requestedGroups.push(/address|location/);
  if (/\b(financial|revenue|income|expense|profit|cost|amount|value|currency)\b/.test(prompt)) requestedGroups.push(/revenue|income|expense|profit|cost|amount|financial|value|currency/);
  if (/\b(date|deadline|due|period|year)\b/.test(prompt)) requestedGroups.push(/date|deadline|due|period|year/);
  if (/\b(obligation|obligations|duty|duties|commitment)\b/.test(prompt)) requestedGroups.push(/obligation|duty|commitment/);
  if (!requestedGroups.length) return facts;
  return facts.filter((fact) => requestedGroups.some((group) => group.test(fact.field)));
}

const analysisSchema = z.object({
  projectId: z.string().uuid(),
  documentIds: z.array(z.string().uuid()).min(1).max(maxDocuments).refine((ids) => new Set(ids).size === ids.length, "Document IDs must be unique."),
  instruction: z.string().trim().min(1).max(5000),
  analysisType: z.enum(["comparison", "summary", "discrepancy", "custom"]),
});

app.post("/api/analysis", async (req, res) => {
  const parsed = analysisSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, error: parsed.error.issues[0].message });
  if (!projects.has(parsed.data.projectId)) return res.status(404).json({ success: false, error: "Project not found." });
  const selected = parsed.data.documentIds.map((id) => documents.get(id)).filter((document): document is DocumentRecord => Boolean(document));
  if (selected.length !== parsed.data.documentIds.length || selected.some((document) => document.projectId !== parsed.data.projectId)) {
    return res.status(400).json({ success: false, error: "Selected documents must belong to the project." });
  }
  if (selected.some((document) => document.processingStatus !== "completed")) {
    return res.status(400).json({ success: false, error: "All selected documents must be processed successfully." });
  }

  const id = crypto.randomUUID();
  const analysis: {
    id: string;
    projectId: string;
    instruction: string;
    analysisType: "comparison" | "summary" | "discrepancy" | "custom";
    documentIds: string[];
    status: string;
    modelName: string;
    createdAt: string;
    completedAt?: string;
    findings: Finding[];
  } = { id, ...parsed.data, status: "processing", modelName: aiProvider === "gemini" ? process.env.AI_MODEL || "gemini-2.5-flash" : "deterministic-mock", createdAt: new Date().toISOString(), findings: [] };
  const allFacts = selected.flatMap((document) => document.facts);
  const facts = selectFactsForInstruction(parsed.data.instruction, allFacts);
  if (parsed.data.analysisType === "summary") {
    analysis.findings = [{
      id: `finding-${id}-summary`,
      analysisId: id,
      type: "summary",
      severity: "low",
      description: `Processed ${selected.length} document${selected.length === 1 ? "" : "s"} and extracted ${facts.length} structured fact${facts.length === 1 ? "" : "s"}.`,
      interpretation: "This summary reflects extracted content only; no contextual AI interpretation was performed.",
      evidence: facts.map((fact) => ({ documentId: fact.documentId, documentName: fact.documentName, value: fact.value, source: fact.source })),
    }];
  } else if (selected.length < 2) {
    analysis.findings = [{
      id: `finding-${id}-summary`,
      analysisId: id,
      type: "summary",
      severity: "low",
      description: `Cross-document comparison needs at least two documents. Extracted ${facts.length} structured fact${facts.length === 1 ? "" : "s"} from the selected document.`,
      interpretation: "No discrepancy conclusion can be drawn from a single document.",
      evidence: facts.map((fact) => ({ documentId: fact.documentId, documentName: fact.documentName, value: fact.value, source: fact.source })),
    }];
  } else {
    analysis.findings = compareFacts(
      parsed.data.documentIds,
      facts,
      id,
      Object.fromEntries(selected.map((document) => [document.id, document.originalName])),
    );
  }
  if (!analysis.findings.length) {
    analysis.findings.push({
      id: `finding-${analysis.id}-summary`,
      analysisId: id,
      type: "summary",
      severity: "low",
      description: facts.length
        ? "No discrepancies were found in the extracted structured fields."
        : allFacts.length
          ? "No extracted fields matched the categories in the analysis instruction."
          : "Documents were readable, but no structured facts could be extracted for comparison.",
      interpretation: facts.length
        ? "Deterministic comparison completed across the selected documents."
        : allFacts.length
          ? "Broaden the requested categories or check the extracted key-value facts."
          : "The current mock extractor requires labeled text lines or CSV headers and cannot infer facts from free-form prose.",
      evidence: facts.map((fact) => ({ documentId: fact.documentId, documentName: fact.documentName, value: fact.value, source: fact.source })),
    });
  }
  if (aiProvider === "gemini" && facts.length) {
    const deterministicFindings = analysis.findings.filter((finding) => finding.type !== "summary");
    const geminiFindings = await analyzeWithGemini({
      analysisId: id,
      instruction: parsed.data.instruction,
      analysisType: parsed.data.analysisType,
      facts,
      deterministicFindings,
    });
    analysis.findings = [...geminiFindings, ...deterministicFindings];
  }
  analysis.status = "completed";
  analysis.completedAt = new Date().toISOString();
  saveAnalysis(analysis);
  analyses.set(id, analysis);
  res.status(201).json({ success: true, analysisId: id, status: "completed", message: "Document analysis completed." });
});

app.get("/api/analysis/:id", (req, res) => {
  const analysis = analyses.get(req.params.id);
  if (!analysis) return res.status(404).json({ success: false, error: "Analysis not found." });
  res.json({ success: true, analysis });
});

app.get("/api/analysis/:id/results", (req, res) => {
  const analysis = analyses.get(req.params.id);
  if (!analysis) return res.status(404).json({ success: false, error: "Analysis not found." });
  res.json({
    success: true,
    results: {
      executiveSummary: analysis.findings.find((finding) => finding.type === "summary")?.description ??
        `Analysis completed with ${analysis.findings.filter((finding) => finding.type === "discrepancy").length} discrepancies.`,
      discrepancies: analysis.findings.filter((finding) => finding.type === "discrepancy"),
      missingInformation: analysis.findings.filter((finding) => finding.type === "missing"),
      findings: analysis.findings,
    },
  });
});

app.get("/api/analysis/:id/findings", (req, res) => {
  const analysis = analyses.get(req.params.id);
  if (!analysis) return res.status(404).json({ success: false, error: "Analysis not found." });
  res.json({ success: true, findings: analysis.findings });
});

app.get("/api/analysis/:id/evidence", (req, res) => {
  const analysis = analyses.get(req.params.id);
  if (!analysis) return res.status(404).json({ success: false, error: "Analysis not found." });
  res.json({ success: true, evidence: analysis.findings.flatMap((finding) => finding.evidence) });
});

app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (error instanceof GeminiProviderError) return res.status(error.statusCode).json({ success: false, error: error.message });
  if (error instanceof multer.MulterError) return res.status(400).json({ success: false, error: error.message });
  const message = error instanceof Error ? error.message : "Unexpected server error.";
  res.status(500).json({ success: false, error: message });
});
