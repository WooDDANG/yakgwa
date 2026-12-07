import express, {
  Router,
  type ErrorRequestHandler,
  type Request,
  type RequestHandler,
} from "express";
import { assessmentRequest } from "../../dto/assessment.dto.js";
import type { AssessmentResponse } from "../../dto/assessment-history.dto.js";
import type {
  Assess,
  AssessmentRequestInput,
} from "../../services/assessment.js";
import { fail } from "../../services/result.js";
import type { FailureName } from "../failures.js";
import { parseOr, resultSender } from "../result-response.js";

/**
 * 판정 경로가 낼 수 있는 실패. OpenAPI 오류 응답도 이 목록에서 만든다.
 * 판정 Service의 실패를 하나라도 빠뜨리면 `send`의 타입 검사가 실패한다.
 */
export const assessmentFailures = [
  "invalid_assessment_request",
  "unsupported_medication",
  "invalid_request",
  "payload_too_large",
  "unsupported_media_type",
  "judgement_session_expired",
  "policy_version_changed",
  "policy_release_unavailable",
  "judgement_session_unavailable",
  "assessment_history_unavailable",
] as const satisfies readonly FailureName[];

const send = resultSender(assessmentFailures);

const invalidBody: ErrorRequestHandler = (error, _request, response, next) => {
  if (error.type !== "entity.parse.failed") {
    next(error);
    return;
  }
  send(response, fail("invalid_assessment_request"));
};

declare module "express-session" {
  interface SessionData {
    assessmentHistoryEnabled?: boolean;
  }
}

/** 조회 기록을 저장할 세션을 확정하고 세션 ID를 돌려준다. */
async function prepareSession(request: Request) {
  if (!request.session.assessmentHistoryEnabled) {
    request.session.assessmentHistoryEnabled = true;
    await new Promise<void>((resolve, reject) =>
      request.session.save((error: unknown) =>
        error ? reject(error) : resolve()
      )
    );
  }
  return request.sessionID;
}

export function createAssessmentsRouter(assess: Assess) {
  const router = Router();
  const postAssessment: RequestHandler = async (request, response) => {
    const parsed = parseOr(
      assessmentRequest,
      request.body,
      "invalid_assessment_request"
    );
    if (!parsed.ok) {
      send(response, parsed);
      return;
    }
    const input: AssessmentRequestInput = parsed.value;
    send<AssessmentResponse>(
      response,
      await assess(input, () => prepareSession(request))
    );
  };
  router.post(
    "/api/assessments",
    express.json({ limit: "16kb" }),
    postAssessment,
    invalidBody
  );
  return router;
}
