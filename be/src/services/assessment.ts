import type {
  AssessmentData,
  AssessmentMedication,
  AssessmentSelection,
  FollowUpAnswer,
} from "../entity/assessment.js";
import { assessSelection } from "../policies/assessment.js";

export type LoadAssessment = (
  medicationId: string,
  destination: string
) => Promise<AssessmentData | "unsupported_medication" | null>;

export async function assess(
  load: LoadAssessment,
  destination: string,
  medications: AssessmentMedication[],
  answers: readonly FollowUpAnswer[] = []
) {
  const loaded = new Map<string, ReturnType<LoadAssessment>>();
  const selection = await Promise.all(
    medications.map(async (input) => {
      const pending =
        loaded.get(input.medicationId) ?? load(input.medicationId, destination);
      loaded.set(input.medicationId, pending);
      return { input, data: await pending };
    })
  );
  const confirmed: AssessmentSelection[] = [];
  for (const { input, data } of selection) {
    if (data === null || data === "unsupported_medication") return data;
    confirmed.push({ input, data });
  }
  const [first, ...rest] = confirmed;
  if (
    !first ||
    rest.some(
      ({ data }) =>
        data.policyVersion !== first.data.policyVersion ||
        data.policyCommitSha !== first.data.policyCommitSha
    )
  )
    return null;
  return assessSelection([first, ...rest], answers);
}
