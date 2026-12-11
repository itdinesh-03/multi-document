import { ExtractedFact, Finding } from "../types";

export function hasDifferentValues(facts: ExtractedFact[]): boolean {
  const values = facts
    .map((fact) => String(fact.normalizedValue ?? fact.value).trim().toLowerCase())
    .filter(Boolean);
  return new Set(facts.map((fact) => fact.documentId)).size > 1 && new Set(values).size > 1;
}

export function compareFacts(
  documentIds: string[],
  facts: ExtractedFact[],
  analysisId: string,
  documentNames: Record<string, string> = {},
): Finding[] {
  const grouped = new Map<string, ExtractedFact[]>();
  for (const fact of facts) if (documentIds.includes(fact.documentId)) {
    grouped.set(fact.field, [...(grouped.get(fact.field) ?? []), fact]);
  }

  const findings: Finding[] = [];
  if (documentIds.length < 2) return findings;
  for (const [field, fieldFacts] of grouped) {
    if (hasDifferentValues(fieldFacts)) {
      findings.push({
        id: `finding-${analysisId}-${findings.length + 1}`,
        analysisId,
        type: "discrepancy",
        field,
        severity: "medium",
        description: `Values for ${field.replace(/_/g, " ")} differ across the supplied documents.`,
        interpretation: "Deterministic comparison found conflicting values. Verify against the authoritative record.",
        evidence: fieldFacts.map((fact) => ({
          documentId: fact.documentId,
          documentName: fact.documentName,
          value: fact.value,
          source: fact.source,
        })),
      });
    }
  }

  for (const [field, fieldFacts] of grouped) {
    const fieldDocs = new Set(fieldFacts.map((fact) => fact.documentId));
    const missingDocumentIds = documentIds.filter((documentId) => !fieldDocs.has(documentId));
    if (missingDocumentIds.length) {
      const evidence = fieldFacts.map((fact) => ({
        documentId: fact.documentId,
        documentName: fact.documentName,
        value: fact.value,
        source: fact.source,
      }));
      findings.push({
        id: `finding-${analysisId}-${findings.length + 1}`,
        analysisId,
        type: "missing",
        field,
        severity: "low",
        description: `${field.replace(/_/g, " ")} is missing from: ${missingDocumentIds.map((id) => documentNames[id] ?? id).join(", ")}.`,
        evidence,
      });
    }
  }
  return findings;
}
