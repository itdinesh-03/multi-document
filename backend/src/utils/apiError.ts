import type { Response } from "express";

export function apiError(
  response: Response,
  status: number,
  code: string,
  message: string,
  details: unknown[] = [],
) {
  return response.status(status).json({ error: { code, message, details } });
}
