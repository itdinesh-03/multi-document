import crypto from "node:crypto";
import fs from "node:fs/promises";
import type { RequestHandler } from "express";
import { z } from "zod";
import { analyzeWithGemini } from "../ai/geminiProvider";
import { env } from "../config/env";
import { compareFacts } from "../services/comparisonService";
import { removeAnalysis, removeDocument, saveAnalysis } from "../services/database";
import { analyses, documents, projects } from "../services/workbenchState";
import type { AnalysisRecord, DocumentRecord, Finding } from "../types";
import { apiError } from "../utils/apiError";

const createAnalysisSchema = z.object({
  projectId: z.string().uuid(),
  documentIds: z
    .array(z.string().uuid())
    .min(1)
    .max(env.MAX_ANALYSIS_DOCUMENTS)
    .refine((ids) => new Set(ids).size === ids.length, "Document IDs must be unique."),
  instruction: z.string().trim().min(1).max(5000),
  analysisType: z.enum(["comparison", "summary", "discrepancy", "custom"]),
});

export const createAnalysis: RequestHandler = async (request, response) => {
  const parsed = createAnalysisSchema.safeParse(request.body);
  if (!parsed.success) {
    return apiError(
      response,
      400,
      "INVALID_ANALYSIS",
      parsed.error.issues[0].message,
      parsed.error.issues,
    );
  }
  if (!projects.has(parsed.data.projectId)) {
    return apiError(response, 404, "PROJECT_NOT_FOUND", "Project not found.");
  }

  const selectedDocuments = parsed.data.documentIds
    .map((id) => documents.get(id))
    .filter((document): document is DocumentRecord => Boolean(document));
  if (
    selectedDocuments.length !== parsed.data.documentIds.length ||
    selectedDocuments.some(
      (document) => document.projectId !== parsed.data.projectId,
    )
  ) {
    return apiError(
      response,
      400,
      "INVALID_DOCUMENT_SELECTION",
      "Selected documents must belong to the project.",
    );
  }
  if (
    selectedDocuments.some(
      (document) => document.processingStatus !== "completed",
    )
  ) {
    return apiError(
      response,
      400,
      "DOCUMENTS_NOT_READY",
      "All selected documents must be processed successfully.",
    );
  }

  const analysis: AnalysisRecord = {
    id: crypto.randomUUID(),
    ...parsed.data,
    status: "processing",
    modelName:
      env.AI_PROVIDER === "gemini" ? env.AI_MODEL : "deterministic-mock",
    createdAt: new Date().toISOString(),
    findings: [],
  };
  const allFacts = selectedDocuments.flatMap((document) => document.facts);
  const facts = selectFactsForInstruction(parsed.data.instruction, allFacts);

  if (parsed.data.analysisType === "summary") {
    analysis.findings = [createSummaryFinding(analysis, selectedDocuments, facts)];
  } else if (selectedDocuments.length < 2) {
    analysis.findings = [createSingleDocumentFinding(analysis, selectedDocuments, facts)];
  } else {
    analysis.findings = compareFacts(
      parsed.data.documentIds,
      facts,
      analysis.id,
      Object.fromEntries(
        selectedDocuments.map((document) => [
          document.id,
          document.originalName,
        ]),
      ),
    );
  }

  if (!analysis.findings.length) {
    analysis.findings = [
      createNoDiscrepanciesFinding(analysis, selectedDocuments, allFacts, facts),
    ];
  }

  if (env.AI_PROVIDER === "gemini" && facts.length) {
    const deterministicFindings = analysis.findings.filter(
      (finding) => finding.type !== "summary",
    );
    const geminiFindings = await analyzeWithGemini({
      analysisId: analysis.id,
      instruction: parsed.data.instruction,
      analysisType: parsed.data.analysisType,
      facts,
      deterministicFindings,
    });
    analysis.findings = [...geminiFindings, ...deterministicFindings];
  }

  analysis.status = "completed";
  analysis.completedAt = new Date().toISOString();
  await saveAnalysis(analysis);
  analyses.set(analysis.id, analysis);
  response.status(201).json({
    success: true,
    analysisId: analysis.id,
    status: analysis.status,
    message: "Document analysis completed.",
  });
};

export const redirectLegacyAnalysis: RequestHandler = (request, response) => {
  if (!request.body.instruction && request.body.prompt) {
    request.body.instruction = request.body.prompt;
  }
  if (!request.body.analysisType) {
    request.body.analysisType = "comparison";
  }
  response.redirect(307, "/api/analysis");
};

export const listAnalyses: RequestHandler = (_request, response) => {
  const result = [...analyses.values()].sort((left, right) =>
    right.createdAt.localeCompare(left.createdAt),
  );
  response.json({ success: true, analyses: result });
};

export const getAnalysis: RequestHandler<{ id: string }> = (request, response) => {
  const analysis = analyses.get(request.params.id);
  if (!analysis) {
    return apiError(response, 404, "ANALYSIS_NOT_FOUND", "Analysis not found.");
  }
  response.json({ success: true, analysis });
};

export const getAnalysisResults: RequestHandler<{ id: string }> = (
  request,
  response,
) => {
  const analysis = analyses.get(request.params.id);
  if (!analysis) {
    return apiError(response, 404, "ANALYSIS_NOT_FOUND", "Analysis not found.");
  }
  response.json({
    success: true,
    results: {
      executiveSummary:
        analysis.findings.find((finding) => finding.type === "summary")
          ?.description ??
        `Analysis completed with ${analysis.findings.filter((finding) => finding.type === "discrepancy").length} discrepancies.`,
      discrepancies: analysis.findings.filter(
        (finding) => finding.type === "discrepancy",
      ),
      missingInformation: analysis.findings.filter(
        (finding) => finding.type === "missing",
      ),
      findings: analysis.findings,
    },
  });
};

export const getAnalysisFindings: RequestHandler<{ id: string }> = (
  request,
  response,
) => {
  const analysis = analyses.get(request.params.id);
  if (!analysis) {
    return apiError(response, 404, "ANALYSIS_NOT_FOUND", "Analysis not found.");
  }
  response.json({ success: true, findings: analysis.findings });
};

export const getAnalysisEvidence: RequestHandler<{ id: string }> = (
  request,
  response,
) => {
  const analysis = analyses.get(request.params.id);
  if (!analysis) {
    return apiError(response, 404, "ANALYSIS_NOT_FOUND", "Analysis not found.");
  }
  response.json({
    success: true,
    evidence: analysis.findings.flatMap((finding) => finding.evidence),
  });
};

export const exportAnalysis: RequestHandler<{ id: string }> = (
  request,
  response,
) => {
  const analysis = analyses.get(request.params.id);
  if (!analysis) {
    return apiError(response, 404, "ANALYSIS_NOT_FOUND", "Analysis not found.");
  }

  const format = String(request.query.format ?? "json").toLowerCase();
  if (format !== "json" && format !== "md") {
    return apiError(
      response,
      400,
      "INVALID_EXPORT_FORMAT",
      "Export format must be json or md.",
    );
  }
  if (format === "json") {
    return response.json({ analysis });
  }

  const summary =
    analysis.findings.find((finding) => finding.type === "summary")
      ?.description ?? "Analysis completed.";
  const discrepancyLines = analysis.findings
    .filter((finding) => finding.type === "discrepancy")
    .map((finding) => {
      const sources = finding.evidence
        .map(
          (item) =>
            `${item.documentName} (${formatSource(item.source)})`,
        )
        .join("; ");
      return `- **${finding.field?.replace(/_/g, " ") ?? "Discrepancy"}** (${finding.severity}): ${finding.description}${sources ? `\n  - Sources: ${sources}` : ""}`;
    });
  const markdown = `# Analysis: ${analysis.instruction}\n\n## Summary\n${summary}\n\n## Discrepancies\n${discrepancyLines.length ? discrepancyLines.join("\n") : "No discrepancies found."}\n`;
  response.setHeader("Content-Type", "text/markdown; charset=utf-8");
  response.send(markdown);
};

export const deleteAnalysis: RequestHandler<{ id: string }> = async (
  request,
  response,
) => {
  const analysis = analyses.get(request.params.id);
  if (!analysis) {
    return apiError(response, 404, "ANALYSIS_NOT_FOUND", "Analysis not found.");
  }

  await removeAnalysis(analysis.id);
  analyses.delete(analysis.id);
  for (const documentId of analysis.documentIds) {
    const document = documents.get(documentId);
    const referencedElsewhere = [...analyses.values()].some((item) =>
      item.documentIds.includes(documentId),
    );
    if (document && !referencedElsewhere) {
      await removeDocument(documentId);
      await fs.unlink(document.storedPath).catch(() => undefined);
      documents.delete(documentId);
    }
  }
  response.json({ success: true });
};

function selectFactsForInstruction<T extends { field: string }>(
  instruction: string,
  facts: T[],
): T[] {
  const prompt = instruction.toLowerCase();
  if (/\b(all (fields|facts|information)|everything|every field)\b/.test(prompt)) {
    return facts;
  }
  const requestedGroups: RegExp[] = [];
  if (/\b(name|names|company|companies|legal entity)\b/.test(prompt)) {
    requestedGroups.push(/name|company|entity/);
  }
  if (/\b(registration|licen[cs]e|permit|identifier|number)\b/.test(prompt)) {
    requestedGroups.push(/registration|licen[cs]e|permit|number|identifier/);
  }
  if (/\b(address|location)\b/.test(prompt)) {
    requestedGroups.push(/address|location/);
  }
  if (/\b(financial|revenue|income|expense|profit|cost|amount|value|currency)\b/.test(prompt)) {
    requestedGroups.push(
      /revenue|income|expense|profit|cost|amount|financial|value|currency/,
    );
  }
  if (/\b(date|deadline|due|period|year)\b/.test(prompt)) {
    requestedGroups.push(/date|deadline|due|period|year/);
  }
  if (/\b(obligation|obligations|duty|duties|commitment)\b/.test(prompt)) {
    requestedGroups.push(/obligation|duty|commitment/);
  }
  if (!requestedGroups.length) return facts;
  return facts.filter((fact) =>
    requestedGroups.some((group) => group.test(fact.field)),
  );
}

function createSummaryFinding(
  analysis: AnalysisRecord,
  selectedDocuments: DocumentRecord[],
  facts: DocumentRecord["facts"],
): Finding {
  return {
    id: `finding-${analysis.id}-summary`,
    analysisId: analysis.id,
    type: "summary",
    severity: "low",
    description: `Processed ${selectedDocuments.length} document${selectedDocuments.length === 1 ? "" : "s"} and extracted ${facts.length} structured fact${facts.length === 1 ? "" : "s"}.`,
    interpretation:
      "This summary reflects extracted content only; no contextual AI interpretation was performed.",
    evidence: facts.map((fact) => ({
      documentId: fact.documentId,
      documentName: fact.documentName,
      value: fact.value,
      source: fact.source,
    })),
  };
}

function createSingleDocumentFinding(
  analysis: AnalysisRecord,
  selectedDocuments: DocumentRecord[],
  facts: DocumentRecord["facts"],
): Finding {
  return {
    id: `finding-${analysis.id}-summary`,
    analysisId: analysis.id,
    type: "summary",
    severity: "low",
    description: `Cross-document comparison needs at least two documents. Extracted ${facts.length} structured fact${facts.length === 1 ? "" : "s"} from the selected document.`,
    interpretation:
      "No discrepancy conclusion can be drawn from a single document.",
    evidence: facts.map((fact) => ({
      documentId: fact.documentId,
      documentName:
        selectedDocuments.find((document) => document.id === fact.documentId)
          ?.originalName ?? fact.documentName,
      value: fact.value,
      source: fact.source,
    })),
  };
}

function createNoDiscrepanciesFinding(
  analysis: AnalysisRecord,
  selectedDocuments: DocumentRecord[],
  allFacts: DocumentRecord["facts"],
  facts: DocumentRecord["facts"],
): Finding {
  return {
    id: `finding-${analysis.id}-summary`,
    analysisId: analysis.id,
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
    evidence: facts.map((fact) => ({
      documentId: fact.documentId,
      documentName: fact.documentName,
      value: fact.value,
      source: fact.source,
    })),
  };
}

function formatSource(source: DocumentRecord["facts"][number]["source"]): string {
  if (source.page) {
    return `p. ${source.page}${source.line ? `, line ${source.line}` : ""}`;
  }
  if (source.row) {
    return `row ${source.row}${source.column ? `, ${source.column}` : ""}`;
  }
  if (source.line) return `line ${source.line}`;
  return "source location unavailable";
}
