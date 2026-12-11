import { describe, expect, it } from "vitest";
import { hasDifferentValues, compareFacts } from "./comparisonService";
import { ExtractedFact } from "../types";

describe("document comparison service", () => {
  it("identifies different company names", () => {
    const facts: ExtractedFact[] = [
      { documentId: "doc-1", documentName: "a.txt", field: "company_name", value: "ABC Technologies Ltd", normalizedValue: "abc technologies ltd", source: { line: 1 }, confidence: 0.9 },
      { documentId: "doc-2", documentName: "b.txt", field: "company_name", value: "XYZ Technologies Ltd", normalizedValue: "xyz technologies ltd", source: { line: 1 }, confidence: 0.9 },
    ];
    expect(hasDifferentValues(facts)).toBe(true);
  });

  it("treats lakh and rupee representations as the same value", () => {
    const facts: ExtractedFact[] = [
      { documentId: "doc-1", documentName: "a.txt", field: "revenue", value: "₹50 lakh", normalizedValue: 5000000, source: { line: 1 }, confidence: 0.9 },
      { documentId: "doc-2", documentName: "b.txt", field: "revenue", value: "₹5000000", normalizedValue: 5000000, source: { line: 1 }, confidence: 0.9 },
    ];
    expect(hasDifferentValues(facts)).toBe(false);
  });

  it("preserves document evidence in discrepancies", () => {
    const facts: ExtractedFact[] = [
      { documentId: "doc-1", documentName: "a.txt", field: "address", value: "One Road", normalizedValue: "one road", source: { line: 2 }, confidence: 0.9 },
      { documentId: "doc-2", documentName: "b.txt", field: "address", value: "Two Road", normalizedValue: "two road", source: { line: 3 }, confidence: 0.9 },
    ];
    const findings = compareFacts(["doc-1", "doc-2"], facts, "analysis-1");
    expect(findings[0].evidence.map((item) => item.documentId)).toEqual(["doc-1", "doc-2"]);
  });

  it("does not call multiple rows in one document a cross-document discrepancy", () => {
    const facts: ExtractedFact[] = [
      { documentId: "doc-1", documentName: "report.csv", field: "revenue", value: "5000000", normalizedValue: 5000000, source: { row: 2 }, confidence: 0.9 },
      { documentId: "doc-1", documentName: "report.csv", field: "revenue", value: "6000000", normalizedValue: 6000000, source: { row: 3 }, confidence: 0.9 },
    ];
    expect(compareFacts(["doc-1"], facts, "analysis-1")).toEqual([]);
    expect(hasDifferentValues(facts)).toBe(false);
  });

  it("names documents where a field is missing", () => {
    const facts: ExtractedFact[] = [
      { documentId: "doc-1", documentName: "application.txt", field: "address", value: "One Road", normalizedValue: "one road", source: { line: 2 }, confidence: 0.9 },
    ];
    const findings = compareFacts(["doc-1", "doc-2"], facts, "analysis-1", { "doc-2": "registration.txt" });
    expect(findings[0].description).toContain("registration.txt");
  });
});
