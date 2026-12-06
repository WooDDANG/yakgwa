import type {
  AssessmentSnapshot,
  createAssessmentRepository,
} from "../repositories/assessment.js";
import type { DebugTrace } from "../repositories/debug.js";

export async function recordAssessmentWithTrace(
  assessments: Pick<ReturnType<typeof createAssessmentRepository>, "record">,
  debug: {
    record(
      traceId: string,
      policyReleaseId: string,
      trace: DebugTrace
    ): Promise<unknown>;
  },
  snapshot: AssessmentSnapshot,
  trace: DebugTrace
) {
  const history = await assessments.record(snapshot);
  const startedAt = performance.now();
  const debugRecording = Promise.resolve()
    .then(() => debug.record(history.traceId, history.policyReleaseId, trace))
    .then(
      () => ({
        status: "recorded" as const,
        durationMs: performance.now() - startedAt,
      }),
      () => ({
        status: "unavailable" as const,
        durationMs: performance.now() - startedAt,
      })
    );
  return { history, debugRecording };
}
