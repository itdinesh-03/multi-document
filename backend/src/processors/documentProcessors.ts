import fs from "node:fs/promises";
import Papa from "papaparse";
import { PDFParse } from "pdf-parse";
import { ExtractedFact, DocumentRecord, SourceLocation } from "../types";

export async function extractDocument(document: DocumentRecord): Promise<void> {
  const buffer = await fs.readFile(document.storedPath);
  if (buffer.length === 0) throw new Error("The uploaded document is empty.");

  if (document.mimeType === "application/pdf" || document.originalName.toLowerCase().endsWith(".pdf")) {
    const parser = new PDFParse({ data: new Uint8Array(buffer) });
    try {
      const parsed = await parser.getText();
      document.extractedText = parsed.text.trim();
      document.contents = parsed.pages
        .filter((page) => page.text.trim())
        .map((page) => ({ pageNumber: page.num, content: page.text.trim() }));
    } finally {
      await parser.destroy();
    }
  } else if (document.mimeType === "text/csv" || document.originalName.toLowerCase().endsWith(".csv")) {
    const text = buffer.toString("utf8").replace(/^\uFEFF/, "");
    const rows: Array<{ row: number; columns: Record<string, string> }> = [];
    const parserErrors: string[] = [];
    const headerEnd = text.search(/\r\n|\n|\r/);
    let previousCursor = headerEnd < 0 ? text.length : headerEnd + (text.startsWith("\r\n", headerEnd) ? 2 : 1);
    const parsed = Papa.parse<Record<string, string>>(text, {
      header: true,
      skipEmptyLines: true,
      step: (result) => {
        parserErrors.push(...result.errors.map((error) => error.message));
        if (result.errors.length) return;
        const segment = text.slice(previousCursor, result.meta.cursor);
        const leadingBlankLines = segment.match(/^(?:\r\n|\n|\r)*/)?.[0] ?? "";
        const row = text.slice(0, previousCursor).split(/\r\n|\n|\r/).length +
          (leadingBlankLines.match(/\r\n|\n|\r/g)?.length ?? 0);
        rows.push({ row, columns: result.data });
        previousCursor = result.meta.cursor;
      },
    });
    const error = parserErrors[0] ?? parsed.errors[0]?.message;
    if (error) throw new Error(`CSV parsing failed: ${error}`);
    document.extractedText = text;
    document.contents = rows.map(({ row, columns }) => ({
      content: JSON.stringify(columns),
      metadata: { row, columns },
    }));
  } else {
    document.extractedText = buffer.toString("utf8");
    document.contents = document.extractedText
      ? document.extractedText.split(/\r\n|\n|\r/).map((line, index) => ({
          pageNumber: undefined,
          content: line,
          metadata: { line: index + 1 },
        }))
      : [];
  }

  if (!document.extractedText.trim()) throw new Error("No readable text could be extracted.");
  document.facts = extractFacts(document);
  document.processingStatus = "completed";
}

function normalizeField(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
}

function normalizeValue(field: string, value: string): string | number {
  const cleaned = value.trim();
  if (/amount|revenue|expense|income|financial/i.test(field)) {
    const lakhMatch = cleaned.match(/₹?\s*([\d,.]+)\s*lakh/i);
    if (lakhMatch) return Math.round(Number(lakhMatch[1].replace(/,/g, "")) * 100000);
    const numeric = Number(cleaned.replace(/[^0-9.-]/g, ""));
    if (!Number.isNaN(numeric) && cleaned !== "") return numeric;
  }
  return cleaned.replace(/\s+/g, " ").replace(/[.,]$/, "").toLowerCase();
}

function extractFacts(document: DocumentRecord): ExtractedFact[] {
  const facts: ExtractedFact[] = [];
  if (document.originalName.toLowerCase().endsWith(".csv")) {
    for (const content of document.contents) {
      const row = (content.metadata as { row: number; columns: Record<string, string> }).columns;
      const rowNumber = (content.metadata as { row: number }).row;
      for (const [column, rawValue] of Object.entries(row)) {
        if (!rawValue?.trim()) continue;
        const field = normalizeField(column);
        facts.push({
          documentId: document.id,
          documentName: document.originalName,
          field,
          value: rawValue.trim(),
          normalizedValue: normalizeValue(field, rawValue),
          source: { row: rowNumber, column },
          confidence: 0.95,
        });
      }
    }
    return facts;
  }

  const isPdf = document.mimeType === "application/pdf";
  const sources = isPdf
    ? document.contents.map((content) => ({ text: content.content, page: content.pageNumber }))
    : [{ text: document.extractedText, page: undefined }];
  let lineOffset = 0;
  for (const sourceDocument of sources) {
    sourceDocument.text.split(/\r\n|\n|\r/).forEach((line, index) => {
      const match = line.match(/^([^:]{2,50}):\s*(.+)$/);
      if (!match) return;
      const field = normalizeField(match[1]);
      const rawValue = match[2].trim();
      const source: SourceLocation = isPdf
        ? { page: sourceDocument.page, line: index + 1 }
        : { line: lineOffset + index + 1 };
      facts.push({
        documentId: document.id,
        documentName: document.originalName,
        field,
        value: rawValue,
        normalizedValue: normalizeValue(field, rawValue),
        source,
        confidence: 0.92,
      });
    });
    lineOffset += sourceDocument.text.split(/\r\n|\n|\r/).length;
  }
  return facts;
}
