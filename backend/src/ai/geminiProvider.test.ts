import { describe, expect, it } from "vitest";
import { ExtractedFact } from "../types";
import { GeminiProviderError, parseGeminiResponse } from "./geminiProvider";

const facts: ExtractedFact[] = [
  {
    documentId: "doc-1",
    documentName: "application.txt",
    field: "company_name",
    value: "Synthetic Example Ltd",
    normalizedValue: "synthetic example ltd",
    source: { line: 2 },
    confidence: 0.9,
  },
  {
    documentId: "doc-2",
    documentName: "licence.txt",
    field: "expiry_date",
    value: "2027-01-01",
    normalizedValue: "2027-01-01",
    source: { page: 3 },
    confidence: 0.9,
  },
];

describe("Gemini result validation", () => {
  it("rebuilds evidence from trusted extracted facts", () => {
    const findings = parseGeminiResponse(JSON.stringify({
      summary: "The company is identified in the application and its licence expires on 2027-01-01.",
      summaryEvidenceFactIds: ["fact-1", "fact-2"],
      insights: [{
        field: "expiry_date",
        severity: "medium",
        description: "The licence has a stated expiry date.",
        interpretation: "Plan renewal before the cited date.",
        evidenceFactIds: ["fact-2"],
      }],
    }), "analysis-1", [{ factId: "fact-1" }, { factId: "fact-2" }], facts);

    expect(findings[0].evidence[1]).toMatchObject({
      documentId: "doc-2",
      documentName: "licence.txt",
      value: "2027-01-01",
      source: { page: 3 },
    });
    expect(findings[1].type).toBe("insight");
    expect(findings[1].evidence[0].documentId).toBe("doc-2");
  });

  it("rejects a response that cites a model-invented fact ID", () => {
    const response = JSON.stringify({
      summary: "A summary.",
      summaryEvidenceFactIds: ["fact-unknown"],
      insights: [],
    });

    expect(() => parseGeminiResponse(response, "analysis-1", [{ factId: "fact-1" }], facts))
      .toThrowError(GeminiProviderError);
  });

  it("rejects malformed structured output", () => {
    expect(() => parseGeminiResponse("{not-json", "analysis-1", [], []))
      .toThrowError("Gemini returned invalid JSON.");
  });
});
