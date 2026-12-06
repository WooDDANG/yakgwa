import { createHash, timingSafeEqual } from "node:crypto";
import type { RequestHandler } from "express";
import { unauthorized } from "../api/errors.js";

function digest(token: string) {
  return createHash("sha256").update(token).digest();
}

export function requireInternalToken(internalToken: string): RequestHandler {
  const expectedToken = digest(internalToken);

  return (request, response, next) => {
    const token = request.get("x-internal-token");
    if (!token || !timingSafeEqual(digest(token), expectedToken)) {
      // 인증 실패 응답이 중간 캐시에 남지 않게 한다.
      response.set("Cache-Control", "no-store").status(401).json(unauthorized);
      return;
    }
    next();
  };
}
