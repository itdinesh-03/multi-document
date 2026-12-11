import type { RequestHandler } from "express";
import { workbenchStateReady } from "../services/workbenchState";

export const ensureDatabaseReady: RequestHandler = (_req, _res, next) => {
  void workbenchStateReady.then(() => next()).catch(next);
};
