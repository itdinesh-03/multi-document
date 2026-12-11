import crypto from "node:crypto";
import type { RequestHandler } from "express";
import { z } from "zod";
import { saveProject } from "../services/database";
import { analyses, documents, projects } from "../services/workbenchState";
import type { DocumentRecord, ProjectRecord } from "../types";
import { apiError } from "../utils/apiError";

const createProjectSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000).optional(),
});

export const createProject: RequestHandler = async (request, response) => {
  const parsed = createProjectSchema.safeParse(request.body);
  if (!parsed.success) {
    return apiError(
      response,
      400,
      "INVALID_PROJECT",
      parsed.error.issues[0].message,
      parsed.error.issues,
    );
  }

  const project: ProjectRecord = {
    id: crypto.randomUUID(),
    ...parsed.data,
    createdAt: new Date().toISOString(),
  };
  await saveProject(project);
  projects.set(project.id, project);
  response.status(201).json({ success: true, project });
};

export const listProjects: RequestHandler = (_request, response) => {
  const result = [...projects.values()]
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
    .map((project) => ({
      ...project,
      documents: [...documents.values()]
        .filter((document) => document.projectId === project.id)
        .map(publicDocument),
    }));
  response.json({ success: true, projects: result });
};

export const getProject: RequestHandler<{ id: string }> = (request, response) => {
  const project = projects.get(request.params.id);
  if (!project) {
    return apiError(response, 404, "PROJECT_NOT_FOUND", "Project not found.");
  }

  response.json({
    success: true,
    project: {
      ...project,
      documents: [...documents.values()]
        .filter((document) => document.projectId === project.id)
        .map(publicDocument),
      analyses: [...analyses.values()].filter(
        (analysis) => analysis.projectId === project.id,
      ),
    },
  });
};

function publicDocument(document: DocumentRecord) {
  return {
    id: document.id,
    projectId: document.projectId,
    originalName: document.originalName,
    mimeType: document.mimeType,
    fileSize: document.fileSize,
    processingStatus: document.processingStatus,
    createdAt: document.createdAt,
    facts: document.facts,
    errorMessage: document.errorMessage,
  };
}
