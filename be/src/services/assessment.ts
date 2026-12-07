import type {
  AssessmentBatch,
  AssessmentInput,
  AssessmentSelection,
} from "../entity/assessment.js";
import { assessSelection } from "../policies/assessment.js";
import { representativeStatus } from "../entity/decision-status.js";
import type { AssessmentHistory } from "./assessment-history.js";

export type LoadAssessments = (
  medicationIds: readonly string[],
  destination: string
) => Promise<AssessmentBatch | null>;

async function assess(
  load: LoadAssessments,
  { destination, medications, answers }: AssessmentInput
) {
  const medicationIds = [
    ...new Set(
      medications.map(({ medicationId }) => medicationId.toLowerCase())
    ),
  ];
  const batch = await load(medicationIds, destination);
  if (!batch) return null;

  const selection: AssessmentSelection[] = [];
  for (const input of medications) {
    const data = batch.medications.get(input.medicationId.toLowerCase());
    if (!data) return "unsupported_medication" as const;
    selection.push({ input, data: { ...data, ...batch.policy } });
  }
  const [first, ...rest] = selection;
  return first ? assessSelection([first, ...rest], answers) : null;
}

export function createAssessment(
  load: LoadAssessments,
  history?: Pick<AssessmentHistory, "record">
) {
  return async (
    input: AssessmentInput,
    prepareSession: () => Promise<string>
  ) => {
    const startedAt = new Date();
    const start = performance.now();
    const result = await assess(load, input).catch(() => null);
    if (result === null || result === "unsupported_medication" || !history)
      return result;

    const durationMs = Math.round(performance.now() - start);
    return history.record(await prepareSession(), input, result, {
      startedAt,
      durationMs,
      outcome: representativeStatus(
        result.medications.map(({ status }) => status)
      ),
      events: [{ stage: "decision", occurredAt: startedAt, durationMs }],
    });
  };
}

export type Assess = ReturnType<typeof createAssessment>;
