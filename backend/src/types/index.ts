export interface SourceLocation {
  page?: number;
  row?: number;
  line?: number;
  column?: string;
}

export interface ExtractedFact {
  documentId: string;
  documentName: string;
  field: string;
  value: string | number | boolean | null;
  normalizedValue?: string | number | null;
  source: SourceLocation;
  confidence: number;
}

export interface DocumentRecord {
  id: string;
  projectId: string;
  originalName: string;
  storedPath: string;
  mimeType: string;
  fileSize: number;
  fileHash: string;
  processingStatus: "pending" | "processing" | "completed" | "failed";
  createdAt: string;
  extractedText: string;
  contents: Array<{ pageNumber?: number; content: string; metadata?: object }>;
  facts: ExtractedFact[];
  errorMessage?: string;
}

export interface Finding {
  id: string;
  analysisId: string;
  type: "discrepancy" | "missing" | "summary" | "insight";
  field?: string;
  severity: "low" | "medium" | "high";
  description: string;
  interpretation?: string;
  evidence: Array<{
    documentId: string;
    documentName: string;
    value: unknown;
    source: SourceLocation;
  }>;
}

export interface ProjectRecord {
  id: string;
  name: string;
  description?: string;
  createdAt: string;
}

export interface AnalysisRecord {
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
}
