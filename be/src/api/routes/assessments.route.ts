import type { AssessmentHistory } from "../../services/assessment-history.js";
import { historyUnavailable } from "../errors.js";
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
  invalidAssessmentRequest,
  policyReleaseUnavailable,
  unsupportedMedication,
} from "../errors.js";
import {
  assess as assessSelection,
  type LoadAssessment,
} from "../../services/assessment.js";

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

export function createAssessmentsRouter(
  loadAssessment: LoadAssessment,
  history?: AssessmentHistory
) {
  const router = Router();
  const assess: RequestHandler = async (request, response) => {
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

    const data = await assessSelection(
      loadAssessment,
      result.data.destination,
      result.data.medications,
      result.data.answers
    ).catch(() => null);
    if (data === null) {
      response.status(503).json(policyReleaseUnavailable);
      return;
    }
    if (data === "unsupported_medication") {
      response.status(400).json(unsupportedMedication);
      return;
    }
    if (!history) {
      response.json(data satisfies AssessmentResponse);
      return;
    }
    try {
      if (!request.session.assessmentHistoryEnabled) {
        request.session.assessmentHistoryEnabled = true;
        await new Promise<void>((resolve, reject) =>
          request.session.save((error: unknown) =>
            error ? reject(error) : resolve()
          )
        );
      }
      response.json(await history.record(request.sessionID, result.data, data));
    } catch {
      response.status(503).json(historyUnavailable);
    }
  };
  router.post(
    "/api/assessments",
    express.json({ limit: "16kb" }),
    assess,
    invalidBody
  );
  return router;
}
