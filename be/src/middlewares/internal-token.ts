import { createHash, timingSafeEqual } from "node:crypto";
import type { RequestHandler } from "express";

function digest(token: string) {
  return createHash("sha256").update(token).digest();
}

export function requireInternalToken(internalToken: string): RequestHandler {
  const expectedToken = digest(internalToken);

  return (request, response, next) => {
    const token = request.get("x-internal-token");
    if (!token || !timingSafeEqual(digest(token), expectedToken)) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    next();
  };
}
