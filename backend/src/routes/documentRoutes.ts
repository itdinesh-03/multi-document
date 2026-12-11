import { Router } from "express";
import { documentUpload } from "../config/upload";
import { env } from "../config/env";
import {
  deleteDocument,
  getDocument,
  getDocumentContent,
  uploadDocuments,
} from "../controllers/documentController";
import { uploadLimiter } from "../middleware/rateLimiters";

export const documentRoutes = Router();

documentRoutes.post(
  "/upload",
  uploadLimiter,
  documentUpload.array("documents", env.MAX_DOCUMENTS),
  uploadDocuments,
);
documentRoutes.get("/:id/content", getDocumentContent);
documentRoutes.get("/:id", getDocument);
documentRoutes.delete("/:id", deleteDocument);
