import type { ErrorRequestHandler } from "express";
import multer from "multer";
import { GeminiProviderError } from "../ai/geminiProvider";
import { apiError } from "../utils/apiError";

export const errorHandler: ErrorRequestHandler = (
  error: unknown,
  _request,
  response,
  _next,
) => {
  if (error instanceof GeminiProviderError) {
    return apiError(response, error.statusCode, "GEMINI_ERROR", error.message);
  }
  if (error instanceof multer.MulterError) {
    return apiError(response, 400, "UPLOAD_ERROR", error.message);
  }
  const message =
    error instanceof Error ? error.message : "Unexpected server error.";
  return apiError(response, 500, "INTERNAL_ERROR", message);
};
