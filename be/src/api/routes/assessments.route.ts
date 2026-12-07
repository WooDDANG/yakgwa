import type { AssessmentInput } from "../../entity/assessment.js";
import express, {
  Router,
  type ErrorRequestHandler,
  type Request,
  type RequestHandler,
} from "express";
import {
  assessmentRequest,
  type AssessmentResponse,
} from "../../dto/assessment.dto.js";
import type { Assess } from "../../services/assessment.js";
import { failureResponse } from "../failures.js";
import { parseOr, send } from "../respond.js";

const invalidBody: ErrorRequestHandler = (error, _request, response, next) => {
  if (error.type !== "entity.parse.failed") {
    next(error);
    return;
  }
  const { status, body } = failureResponse("invalid_assessment_request");
  response.status(status).json(body);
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
    const input: AssessmentInput = parsed.value;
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
