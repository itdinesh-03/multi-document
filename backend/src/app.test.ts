import { mkdtemp, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import type { Express } from "express";
import { Client } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

let app: Express;
let tempDirectory: string;
let closeDatabase: () => Promise<void>;
let testDatabaseName: string;
let maintenanceConnectionString: string;

beforeAll(async () => {
  tempDirectory = await mkdtemp(path.join(os.tmpdir(), "workbench-upload-test-"));
  const configuredUrl = new URL(
    process.env.DATABASE_URL ??
      "postgresql://postgres:postgres@127.0.0.1:5432/multi_document",
  );
  testDatabaseName = `multi_document_test_${process.pid}_${randomUUID().replaceAll("-", "")}`;
  configuredUrl.pathname = `/${testDatabaseName}`;
  const maintenanceUrl = new URL(configuredUrl);
  maintenanceUrl.pathname = "/postgres";
  maintenanceConnectionString = maintenanceUrl.toString();
  process.env.DATABASE_URL = configuredUrl.toString();
  process.env.UPLOAD_DIR = path.join(tempDirectory, "uploads");
  process.env.MAX_DOCUMENTS = "10";
  process.env.MAX_ANALYSIS_DOCUMENTS = "20";
  process.env.AI_PROVIDER = "mock";

  ({ app } = await import("./app"));
  const database = await import("./services/database");
  closeDatabase = database.closeDatabase;
});

afterAll(async () => {
  await closeDatabase();
  const client = new Client({ connectionString: maintenanceConnectionString });
  await client.connect();
  await client.query(`DROP DATABASE IF EXISTS "${testDatabaseName}" WITH (FORCE)`);
  await client.end();
  await rm(tempDirectory, { recursive: true, force: true });
});

describe("multi-file upload and analysis limits", () => {
  it("accepts multiple upload batches and analyzes more than one batch together", async () => {
    const projectResponse = await request(app)
      .post("/api/projects")
      .send({ name: "Multi-upload integration test" });
    expect(projectResponse.status).toBe(201);
    const projectId = projectResponse.body.project.id as string;
    const documentIds: string[] = [];

    for (const batch of [Array.from({ length: 10 }, (_, index) => index), [10, 11]]) {
      let upload = request(app)
        .post("/api/documents/upload")
        .field("projectId", projectId);
      for (const index of batch) {
        upload = upload.attach(
          "documents",
          Buffer.from(`Company Name: Example Company ${index}\n`),
          `company-${index}.txt`,
        );
      }

      const uploadResponse = await upload;
      expect(uploadResponse.status).toBe(201);
      expect(uploadResponse.body.documents).toHaveLength(batch.length);
      expect(uploadResponse.body.documents.every(
        (document: { processingStatus: string }) => document.processingStatus === "completed",
      )).toBe(true);
      documentIds.push(...uploadResponse.body.documents.map((document: { id: string }) => document.id));
    }

    const analysisResponse = await request(app)
      .post("/api/analysis")
      .send({
        projectId,
        documentIds,
        instruction: "Compare company names",
        analysisType: "comparison",
      });

    expect(analysisResponse.status).toBe(201);
    expect(analysisResponse.body.status).toBe("completed");

    const deleteResponse = await request(app).delete(
      `/api/documents/${documentIds[0]}`,
    );
    expect(deleteResponse.status).toBe(200);
    expect((await request(app).get(`/api/analysis/${analysisResponse.body.analysisId}`)).status)
      .toBe(404);
  });
});
