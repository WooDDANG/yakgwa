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

export function createAssessmentsRouter(loadAssessment: LoadAssessment) {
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
      result.data.medications
    ).catch(() => null);
    if (data === null) {
      response.status(503).json(policyReleaseUnavailable);
      return;
    }
    if (data === "unsupported_medication") {
      response.status(400).json(unsupportedMedication);
      return;
    }
    response.json(data satisfies AssessmentResponse);
  };
  router.post(
    "/api/assessments",
    express.json({ limit: "16kb" }),
    assess,
    invalidBody
  );
  return router;
}
