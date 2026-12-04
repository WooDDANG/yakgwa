import express, {
  Router,
  type ErrorRequestHandler,
  type RequestHandler,
} from "express";
import { z } from "zod";
import {
  assess as assessSelection,
  type LoadAssessment,
} from "../../services/assessment.js";

const assessmentRequest = z.strictObject({
  destination: z.literal("JP"),
  medications: z.tuple([
    z.strictObject({
      medicationId: z.uuid(),
      quantity: z.number().int().positive(),
      unit: z.string().trim().min(1).max(32),
    }),
  ]),
});

const invalidBody: ErrorRequestHandler = (error, _request, response, next) => {
  if (error.type !== "entity.parse.failed") {
    next(error);
    return;
  }
  response.status(400).json({ code: "INVALID_ASSESSMENT_REQUEST" });
};

export function createAssessmentsRouter(loadAssessment: LoadAssessment) {
  const router = Router();
  const assess: RequestHandler = async (request, response) => {
    response.set("Cache-Control", "no-store");
    const result = assessmentRequest.safeParse(request.body);
    if (!result.success) {
      response.status(400).json({
        code: "INVALID_ASSESSMENT_REQUEST",
        issues: result.error.issues.map(({ path, message }) => ({
          path,
          message,
        })),
      });
      return;
    }

    const [medication] = result.data.medications;
    const data = await assessSelection(loadAssessment, medication).catch(
      () => null
    );
    if (data === null) {
      response.status(503).json({ code: "POLICY_RELEASE_UNAVAILABLE" });
      return;
    }
    if (data === "unsupported_medication") {
      response.status(400).json({ code: "UNSUPPORTED_MEDICATION" });
      return;
    }
    response.json(data);
  };
  router.post(
    "/api/assessments",
    express.json({ limit: "16kb" }),
    assess,
    invalidBody
  );
  return router;
}
