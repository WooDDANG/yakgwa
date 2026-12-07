import type {
  AssessmentRecord,
  AssessmentRecordInput,
  DebugTrace,
} from "../entity/assessment-history.js";

export interface DebugTraceWriter {
  record(
    traceId: string,
    policyReleaseId: string,
    trace: DebugTrace
  ): Promise<unknown>;
}

export function recordDebugTrace(
  debug: DebugTraceWriter,
  {
    traceId,
    policyReleaseId,
  }: Pick<AssessmentRecord, "traceId" | "policyReleaseId">,
  trace: DebugTrace
) {
  const startedAt = performance.now();
  return Promise.resolve()
    .then(() => debug.record(traceId, policyReleaseId, trace))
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
}

export async function recordAssessmentWithTrace(
  assessments: {
    record(input: AssessmentRecordInput): Promise<AssessmentRecord>;
  },
  debug: DebugTraceWriter,
  snapshot: AssessmentRecordInput,
  trace: DebugTrace
) {
  const history = await assessments.record(snapshot);
  const debugRecording = recordDebugTrace(debug, history, trace);
  return { history, debugRecording };
}
