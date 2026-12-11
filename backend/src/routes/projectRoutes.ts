import { Router } from "express";
import {
  createProject,
  getProject,
  listProjects,
} from "../controllers/projectController";

export const projectRoutes = Router();

projectRoutes.post("/", createProject);
projectRoutes.get("/", listProjects);
projectRoutes.get("/:id", getProject);
