import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DocumentRecord } from "../types";
import { extractDocument } from "./documentProcessors";

let tempDirectory: string | undefined;

afterEach(async () => {
  if (tempDirectory) await rm(tempDirectory, { recursive: true, force: true });
  tempDirectory = undefined;
});

describe("document extraction", () => {
  it("preserves CSV row numbers when blank lines are skipped", async () => {
    tempDirectory = await mkdtemp(path.join(os.tmpdir(), "workbench-csv-"));
    const storedPath = path.join(tempDirectory, "report.csv");
    await writeFile(storedPath, "company_name,revenue\r\nAlpha,10\r\n\r\nBeta,20\r\n");
    const document = createDocument(storedPath, "report.csv", "text/csv");

    await extractDocument(document);

    expect(document.facts.map((fact) => fact.source.row)).toEqual([2, 2, 4, 4]);
  });

  it("preserves blank leading lines in TXT source references", async () => {
    tempDirectory = await mkdtemp(path.join(os.tmpdir(), "workbench-txt-"));
    const storedPath = path.join(tempDirectory, "details.txt");
    await writeFile(storedPath, "\nCompany Name: Synthetic Co\n");
    const document = createDocument(storedPath, "details.txt", "text/plain");

    await extractDocument(document);

    expect(document.facts[0].source.line).toBe(2);
  });
});

function createDocument(storedPath: string, originalName: string, mimeType: string): DocumentRecord {
  return {
    id: "doc-test",
    projectId: "project-test",
    originalName,
    storedPath,
    mimeType,
    fileSize: 0,
    fileHash: "",
    processingStatus: "processing",
    createdAt: new Date().toISOString(),
    extractedText: "",
    contents: [],
    facts: [],
  };
}
