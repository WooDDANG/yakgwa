import { historyOwner } from "../history-owner.js";
import express, {
  Router,
  type ErrorRequestHandler,
  type Request,
  type RequestHandler,
} from "express";
import { assessmentRequest } from "../../dto/assessment.dto.js";
import { answerValueProblem } from "../../policies/input-registry.js";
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
  "policy_release_unavailable",
  "judgement_session_unavailable",
  "assessment_history_unavailable",
] as const satisfies readonly FailureName[];

const send = resultSender(assessmentFailures);

/**
 * 판정 요청 계약에 더해, 추가 질문의 답 값이 Input Registry 필드의 kind와 제약에 맞는지 검사한다(#282).
 * 계약(JSON Schema)은 값의 모양만 정하고, 어떤 질문이 어떤 kind인지는 레지스트리가 안다.
 */
const assessmentRequestWithAnswers = assessmentRequest.superRefine(
  ({ answers = [] }, context) => {
    answers.forEach((answer, index) => {
      const problem = answerValueProblem(answer);
      if (problem)
        context.addIssue({
          code: "custom",
          path: ["answers", index, "value"],
          message: problem,
        });
    });
  }
);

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
  return historyOwner(request);
}

export function createAssessmentsRouter(assess: Assess) {
  const router = Router();
  const postAssessment: RequestHandler = async (request, response) => {
    const parsed = parseOr(
      assessmentRequestWithAnswers,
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
