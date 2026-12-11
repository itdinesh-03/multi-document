import { rateLimit } from "express-rate-limit";
import { env } from "../config/env";

const createLimiter = (limit: number) =>
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
  });

export const analysisLimiter = createLimiter(env.RATE_LIMIT_ANALYSIS);
export const uploadLimiter = createLimiter(env.RATE_LIMIT_UPLOAD);
