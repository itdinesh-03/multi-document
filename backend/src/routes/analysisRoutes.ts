import { Router } from "express";
import {
  createAnalysis,
  deleteAnalysis,
  exportAnalysis,
  getAnalysis,
  getAnalysisEvidence,
  getAnalysisFindings,
  getAnalysisResults,
  listAnalyses,
  redirectLegacyAnalysis,
} from "../controllers/analysisController";
import { analysisLimiter } from "../middleware/rateLimiters";

export const analysisRoutes = Router();

analysisRoutes.post("/analysis", analysisLimiter, createAnalysis);
analysisRoutes.post("/analyses", analysisLimiter, redirectLegacyAnalysis);
analysisRoutes.get("/analyses", listAnalyses);
analysisRoutes.get("/analysis/:id/results", getAnalysisResults);
analysisRoutes.get("/analysis/:id/findings", getAnalysisFindings);
analysisRoutes.get("/analysis/:id/evidence", getAnalysisEvidence);
analysisRoutes.get("/analysis/:id/export", exportAnalysis);
analysisRoutes.get("/analysis/:id", getAnalysis);
analysisRoutes.delete("/analysis/:id", deleteAnalysis);
