import { createHash, timingSafeEqual } from "node:crypto";
import type { RequestHandler } from "express";
import { sendResult } from "../api/result-response.js";
import { fail } from "../services/result.js";

function digest(token: string) {
  return createHash("sha256").update(token).digest();
}

export function requireInternalToken(internalToken: string): RequestHandler {
  const expectedToken = digest(internalToken);

  return (request, response, next) => {
    const token = request.get("x-internal-token");
    if (!token || !timingSafeEqual(digest(token), expectedToken)) {
      sendResult(response, fail("unauthorized"));
      return;
    }
    next();
  };
}
