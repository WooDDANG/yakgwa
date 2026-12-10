import type {
  AssessmentMedication,
  AssessmentMedicationData,
  AssessmentPolicy,
  AssessmentSelection,
  FollowUpAnswer,
} from "../../src/entity/assessment.js";
import type { AssessmentResult } from "../../src/entity/assessment-result.js";
import { assessSelection } from "../../src/policies/assessment.js";
import { assessmentScope } from "../../src/policies/scope.js";

/**
 * 현행 판정 golden fixture(#494)의 판정 실행과 비교용 투영.
 * 리팩토링으로 판정 입력의 모양이 바뀌면 fixture가 아니라 이 파일의 `assessGolden`에서 옮긴다.
 */
export interface GoldenRequest {
  medications: AssessmentMedication[];
  answers?: FollowUpAnswer[];
}

export function assessGolden(
  policy: AssessmentPolicy,
  medications: Record<string, AssessmentMedicationData>,
  { medications: inputs, answers }: GoldenRequest
): AssessmentResult {
  const selection = inputs.map((input): AssessmentSelection => {
    const data = medications[input.medicationId];
    if (!data) throw new Error(`fixture에 없는 품목: ${input.medicationId}`);
    return { input, data: { ...data, ...policy } };
  });
  const [first, ...rest] = selection;
  return {
    ...assessSelection([first!, ...rest], answers),
    scope: assessmentScope("JP"),
  };
}

/** 요청과 무관한 값 */
export function projectCommon(result: AssessmentResult) {
  const { coverage, scope, disclaimer } = result;
  return { coverage, scope, disclaimer };
}

/**
 * 보존해야 하는 판정 의미만 남긴다. 정책 버전·커밋·검토일·확인일은 의도적 변경 후보라 빼고
 * (`change-candidates.json`), 근거 원문은 정책의 근거와 같은지 시험이 따로 확인한다.
 */
export function project(result: AssessmentResult) {
  return {
    medications: result.medications.map((medication) => ({
      medicationId: medication.medicationId,
      status: medication.status,
      displayLabel: medication.displayLabel,
      reason: medication.reason,
      nextAction: medication.nextAction,
      rules: Object.fromEntries(
        medication.rules.map(({ id, status, reason, nextAction }) => [
          id,
          { status, reason, nextAction },
        ])
      ),
      requiredProcedures: medication.requiredProcedures.map(
        ({ type, guidance, basis }) => ({
          type,
          guidance,
          ruleIds: basis.map(({ ruleId }) => ruleId),
        })
      ),
    })),
    counts: result.counts,
    ingredientTotals: result.ingredientTotals,
    ingredientDecisions: result.ingredientDecisions,
    questions: result.questions,
  };
}
