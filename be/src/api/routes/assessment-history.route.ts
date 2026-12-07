import { Router, type ErrorRequestHandler } from "express";
import {
  historyParams,
  historyQuery,
  type HistoryDetailResponse,
  type HistoryListResponse,
} from "../../dto/assessment-history.dto.js";
import type { AssessmentHistory } from "../../services/assessment-history.js";
import { fail } from "../../services/result.js";
import { historyNotFound, invalidHistoryQuery } from "../errors.js";
import { sendResult } from "../result-response.js";

function decodeCursor(cursor: string): unknown {
  try {
    return JSON.parse(
      Buffer.from(cursor, "base64url").toString("utf8")
    ) as unknown;
  } catch {
    return null;
  }
}

export const historyError: ErrorRequestHandler = (
  error,
  request,
  response,
  next
) => {
  if (response.headersSent) {
    next(error);
    return;
  }
  // 세션 저장소 장애. 판정 경로 앞단의 세션 미들웨어에서도 같은 실패로 응답한다.
  request.log.error({ err: error }, "조회 기록 저장소를 쓸 수 없습니다");
  sendResult(response, fail("assessment_history_unavailable"));
};

export function createAssessmentHistoryRouter(history: AssessmentHistory) {
  const router = Router();
  router.use((_request, response, next) => {
    response.set("Cache-Control", "no-store");
    next();
  });
  router.get("/", async (request, response) => {
    const query = historyQuery.safeParse(request.query);
    if (!query.success) {
      response.status(400).json(invalidHistoryQuery);
      return;
    }
    const { limit = 10, cursor } = query.data;
    const after = cursor === undefined ? undefined : decodeCursor(cursor);
    const page = await history.list(request.sessionID, limit, after);
    if (page === "invalid_cursor") {
      response.status(400).json(invalidHistoryQuery);
      return;
    }
    const { histories, nextPosition } = page;
    response.json({
      histories,
      nextCursor: nextPosition
        ? Buffer.from(JSON.stringify(nextPosition)).toString("base64url")
        : null,
    } satisfies HistoryListResponse);
  });
  router.get("/:historyId", async (request, response) => {
    const params = historyParams.safeParse(request.params);
    const record = params.success
      ? await history.find(request.sessionID, params.data.historyId)
      : null;
    if (!record) {
      response.status(404).json(historyNotFound);
      return;
    }
    response.json(record satisfies HistoryDetailResponse);
  });
  router.delete("/:historyId", async (request, response) => {
    const params = historyParams.safeParse(request.params);
    if (
      !params.success ||
      !(await history.remove(request.sessionID, params.data.historyId))
    ) {
      response.status(404).json(historyNotFound);
      return;
    }
    response.status(204).end();
  });
  router.use(historyError);
  return router;
}
