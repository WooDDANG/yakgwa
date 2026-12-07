import type { AssessmentInput } from "../../entity/assessment.js";
import express, {
  Router,
  type ErrorRequestHandler,
  type RequestHandler,
} from "express";
import {
  assessmentRequest,
  type AssessmentResponse,
} from "../../dto/assessment.dto.js";
import {
  historyUnavailable,
  invalidAssessmentRequest,
  policyReleaseUnavailable,
  unsupportedMedication,
} from "../errors.js";
import type { Assess } from "../../services/assessment.js";

const invalidBody: ErrorRequestHandler = (error, _request, response, next) => {
  if (error.type !== "entity.parse.failed") {
    next(error);
    return;
  }
  response.status(400).json(invalidAssessmentRequest);
};

declare module "express-session" {
  interface SessionData {
    assessmentHistoryEnabled?: boolean;
  }
}

export function createAssessmentsRouter(assess: Assess) {
  const router = Router();
  const postAssessment: RequestHandler = async (request, response) => {
    response.set("Cache-Control", "no-store");
    const result = assessmentRequest.safeParse(request.body);
    if (!result.success) {
      response.status(400).json({
        ...invalidAssessmentRequest,
        issues: result.error.issues.map(({ path, message }) => ({
          path,
          message,
        })),
      });
      return;
    }

    const input: AssessmentInput = result.data;
    const data = await assess(input, async () => {
      if (!request.session.assessmentHistoryEnabled) {
        request.session.assessmentHistoryEnabled = true;
        await new Promise<void>((resolve, reject) =>
          request.session.save((error: unknown) =>
            error ? reject(error) : resolve()
          )
        );
      }
      return request.sessionID;
    }).catch(() => "history_unavailable" as const);
    if (data === null) {
      response.status(503).json(policyReleaseUnavailable);
      return;
    }
    if (data === "unsupported_medication") {
      response.status(400).json(unsupportedMedication);
      return;
    }
    if (data === "history_unavailable") {
      response.status(503).json(historyUnavailable);
      return;
    }
    response.json(data satisfies AssessmentResponse);
  };
  router.post(
    "/api/assessments",
    express.json({ limit: "16kb" }),
    postAssessment,
    invalidBody
  );
  return router;
}
