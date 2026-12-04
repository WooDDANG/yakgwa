import type {
  AssessmentSnapshot,
  createAssessmentRepository,
} from "../repositories/assessment.js";
import type {
  createDebugRepository,
  DebugTrace,
} from "../repositories/debug.js";

export async function recordAssessmentWithTrace(
  assessments: Pick<ReturnType<typeof createAssessmentRepository>, "record">,
  debug: Pick<ReturnType<typeof createDebugRepository>, "record">,
  snapshot: AssessmentSnapshot,
  trace: DebugTrace
) {
  const history = await assessments.record(snapshot);
  try {
    await debug.record(history.traceId, history.policyReleaseId, trace);
    return { history, debugStatus: "recorded" as const };
  } catch {
    return { history, debugStatus: "unavailable" as const };
  }
}
