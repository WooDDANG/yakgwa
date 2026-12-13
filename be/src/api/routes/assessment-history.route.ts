import { Router, type ErrorRequestHandler } from "express";
import {
  historyParams,
  historyQuery,
  type HistoryDetailResponse,
  type HistoryListResponse,
} from "../../dto/assessment-history.dto.js";
import { historyOwner } from "../history-owner.js";
import type { AssessmentHistory } from "../../services/assessment-history.js";
import { fail, ok } from "../../services/result.js";
import type { FailureName } from "../failures.js";
import { parseOr, resultSender, sendResult } from "../result-response.js";

/**
 * 조회 기록 경로들이 낼 수 있는 실패. OpenAPI 오류 응답도 이 목록에서 만든다.
 * 세션 저장소 장애는 앱이 조회 기록 경로 앞에 붙인 세션 미들웨어에서 난다.
 */
export const historyListFailures = [
  "invalid_history_query",
  "assessment_history_unavailable",
] as const satisfies readonly FailureName[];
export const historyRecordFailures = [
  "history_not_found",
  "assessment_history_unavailable",
] as const satisfies readonly FailureName[];
const sendList = resultSender(historyListFailures);
const sendRecord = resultSender(historyRecordFailures);

function decodeCursor(cursor: string): unknown {
  try {
    return JSON.parse(
      Buffer.from(cursor, "base64url").toString("utf8")
    ) as unknown;
  } catch {
    return null;
  }
}

/**
 * 세션 미들웨어 바로 뒤에 붙여 세션 저장소 장애를 조회 기록 저장소 장애로 응답한다.
 * 이 뒤의 핸들러에서 난 오류는 받지 않으므로 공통 오류 처리기의 500으로 간다.
 */
export const sessionStoreUnavailable: ErrorRequestHandler = (
  error,
  request,
  response,
  next
) => {
  if (response.headersSent) {
    next(error);
    return;
  }
  request.log.error({ err: error }, "조회 기록 저장소를 쓸 수 없습니다");
  sendResult(response, fail("assessment_history_unavailable"));
};

export function createAssessmentHistoryRouter(history: AssessmentHistory) {
  const router = Router();
  router.get("/", async (request, response) => {
    const query = parseOr(historyQuery, request.query, "invalid_history_query");
    if (!query.ok) {
      sendList(response, query);
      return;
    }
    const { limit = 10, cursor } = query.value;
    const after = cursor === undefined ? undefined : decodeCursor(cursor);
    const page = await history.list(historyOwner(request), limit, after);
    if (page === "invalid_cursor") {
      sendList(response, fail("invalid_history_query"));
      return;
    }
    const { histories, nextPosition } = page;
    sendList<HistoryListResponse>(
      response,
      ok({
        histories,
        nextCursor: nextPosition
          ? Buffer.from(JSON.stringify(nextPosition)).toString("base64url")
          : null,
      })
    );
  });
  router.get("/:historyId", async (request, response) => {
    const params = parseOr(historyParams, request.params, "history_not_found");
    if (!params.ok) {
      sendRecord(response, params);
      return;
    }
    const record = await history.find(
      historyOwner(request),
      params.value.historyId
    );
    sendRecord<HistoryDetailResponse>(
      response,
      record ? ok(record) : fail("history_not_found")
    );
  });
  router.delete("/:historyId", async (request, response) => {
    const params = parseOr(historyParams, request.params, "history_not_found");
    if (!params.ok) {
      sendRecord(response, params);
      return;
    }
    if (
      !(await history.remove(historyOwner(request), params.value.historyId))
    ) {
      sendRecord(response, fail("history_not_found"));
      return;
    }
    response.status(204).end();
  });
  return router;
}
