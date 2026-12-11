import path from "node:path";
import { z } from "zod";

const EnvironmentSchema = z.object({
  PORT: z.coerce.number().int().positive().default(5000),
  FRONTEND_URL: z.string().url().default("http://localhost:5173"),
  DATABASE_URL: z.string().url(),
  UPLOAD_DIR: z.string().default("./storage/uploads"),
  MAX_DOCUMENTS: z.coerce.number().int().positive().default(10),
  MAX_ANALYSIS_DOCUMENTS: z.coerce.number().int().positive().default(20),
  MAX_FILE_SIZE: z.coerce.number().int().positive().default(10 * 1024 * 1024),
  MAX_REQUEST_SIZE: z.coerce.number().int().positive().default(50 * 1024 * 1024),
  RATE_LIMIT_ANALYSIS: z.coerce.number().int().positive().default(30),
  RATE_LIMIT_UPLOAD: z.coerce.number().int().positive().default(60),
  AI_PROVIDER: z.enum(["gemini", "mock"]).default("mock"),
  AI_API_KEY: z.string().optional(),
  AI_MODEL: z.string().default("gemini-2.5-flash"),
  MAX_AI_FACTS: z.coerce.number().int().positive().default(500),
  MAX_AI_CONTEXT_CHARS: z.coerce.number().int().positive().default(100000),
});

const parsedEnvironment = EnvironmentSchema.safeParse(process.env);
if (!parsedEnvironment.success) {
  const details = parsedEnvironment.error.issues
    .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
    .join("; ");
  throw new Error(`Invalid environment configuration: ${details}`);
}

export const env = parsedEnvironment.data;
export const uploadDirectory = path.resolve(process.cwd(), env.UPLOAD_DIR);
