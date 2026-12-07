import type { RequestHandler } from "express";

/** 사용자별 응답과 내부 점검 응답이 중간 캐시에 남지 않게 한다. */
export const noStore: RequestHandler = (_request, response, next) => {
  response.set("Cache-Control", "no-store");
  next();
};
