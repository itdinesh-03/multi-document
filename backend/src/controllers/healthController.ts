import type { RequestHandler } from "express";
import { env } from "../config/env";

export const getHealth: RequestHandler = (_request, response) => {
  response.json({
    success: true,
    status: "ok",
    provider: env.AI_PROVIDER === "gemini" ? "gemini" : "deterministic-mock",
    model: env.AI_PROVIDER === "gemini" ? env.AI_MODEL : undefined,
    configured: env.AI_PROVIDER !== "gemini" || Boolean(env.AI_API_KEY),
    database: "postgresql",
    limits: {
      maxFilesPerUpload: env.MAX_DOCUMENTS,
      maxAnalysisDocuments: env.MAX_ANALYSIS_DOCUMENTS,
      maxFileSizeBytes: env.MAX_FILE_SIZE,
      maxRequestSizeBytes: env.MAX_REQUEST_SIZE,
    },
  });
};
