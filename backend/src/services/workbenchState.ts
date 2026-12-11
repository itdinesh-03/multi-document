import type { AnalysisRecord, DocumentRecord, ProjectRecord } from "../types";
import { databaseReady } from "../config/database";
import { loadAnalyses, loadDocuments, loadProjects } from "./database";

export const projects = new Map<string, ProjectRecord>();
export const documents = new Map<string, DocumentRecord>();
export const analyses = new Map<string, AnalysisRecord>();

export const workbenchStateReady = databaseReady.then(async () => {
  const [storedProjects, storedDocuments, storedAnalyses] = await Promise.all([
    loadProjects(),
    loadDocuments(),
    loadAnalyses(),
  ]);
  for (const project of storedProjects) projects.set(project.id, project);
  for (const document of storedDocuments) documents.set(document.id, document);
  for (const analysis of storedAnalyses) analyses.set(analysis.id, analysis);
});
