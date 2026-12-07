import type {
  AssessmentBatch,
  AssessmentData,
} from "../../src/entity/assessment.js";

export function assessmentBatch(
  medications: ReadonlyMap<string, AssessmentData>
): AssessmentBatch {
  const first = medications.values().next().value;
  if (!first) throw new Error("판정 픽스처에 검토 품목이 없습니다.");
  const { policyVersion, policyCommitSha, reviewedOn, rules } = first;
  return {
    policy: { policyVersion, policyCommitSha, reviewedOn, rules },
    medications,
  };
}
