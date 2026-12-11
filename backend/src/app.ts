import express from "express";
import cors from "cors";
import helmet from "helmet";
import { env } from "./config/env";
import { ensureDatabaseReady } from "./middleware/databaseReady";
import { errorHandler } from "./middleware/errorHandler";
import { apiRoutes } from "./routes";

export const app = express();

app.use(helmet());
app.use(cors({ origin: env.FRONTEND_URL }));
app.use(express.json({ limit: "1mb" }));
app.use("/api", ensureDatabaseReady, apiRoutes);
app.use(errorHandler);
