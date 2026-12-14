import type { Request, Response, NextFunction } from "express";
import { logger } from "../config/logger.js";
import { requestStore } from "./requestStore.js";
import crypto from "crypto";

declare global {
  namespace Express {
    interface Request {
      id?: string;
    }
  }
}

const SENSITIVE_QUERY_KEYS = new Set([
  "code",
  "state",
  "exchange",
  "token",
  "id_token",
  "idtoken",
  "access_token",
  "refresh_token",
  "secret",
  "password",
  "otp",
]);

function redactSensitiveQueryParams(rawUrl: string): string {
  const qIndex = rawUrl.indexOf("?");
  if (qIndex === -1) return rawUrl;
  const pathname = rawUrl.slice(0, qIndex);
  const query = rawUrl.slice(qIndex + 1);
  if (!query) return pathname;
  try {
    const params = new URLSearchParams(query);
    for (const [key] of params.entries()) {
      if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase())) {
        params.set(key, "[redacted]");
      }
    }
    const serialized = params.toString();
    return serialized ? `${pathname}?${serialized}` : pathname;
  } catch {
    return pathname;
  }
}

export const requestLogger = (req: Request, res: Response, next: NextFunction) => {
  const { method, originalUrl, ip, headers } = req;
  const requestId = crypto.randomUUID();
  req.id = requestId;

  requestStore.run({ requestId }, () => {
    logger.info("Incoming request", {
      method,
      path: redactSensitiveQueryParams(originalUrl),
      ip,
      userAgent: headers["user-agent"] || "unknown",
      contentType: headers["content-type"] || "unknown"
    });
    next();
  });
};
