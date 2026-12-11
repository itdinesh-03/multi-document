import crypto from "node:crypto";
import fs from "node:fs";
import multer from "multer";
import path from "node:path";
import { env, uploadDirectory } from "./env";

fs.mkdirSync(uploadDirectory, { recursive: true, mode: 0o700 });
fs.chmodSync(uploadDirectory, 0o700);

export const documentUpload = multer({
  storage: multer.diskStorage({
    destination: uploadDirectory,
    filename: (_req, file, callback) => {
      callback(
        null,
        `${crypto.randomUUID()}${path.extname(file.originalname).toLowerCase()}`,
      );
    },
  }),
  limits: {
    fileSize: env.MAX_FILE_SIZE,
    files: env.MAX_DOCUMENTS,
  },
});
