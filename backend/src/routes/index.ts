import { Router } from "express";
import { getHealth } from "../controllers/healthController";
import { analysisRoutes } from "./analysisRoutes";
import { documentRoutes } from "./documentRoutes";
import { projectRoutes } from "./projectRoutes";

export const apiRoutes = Router();

apiRoutes.get("/health", getHealth);
apiRoutes.use("/projects", projectRoutes);
apiRoutes.use("/documents", documentRoutes);
apiRoutes.use(analysisRoutes);
