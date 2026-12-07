import type { FollowUpQuestion } from "../entity/assessment.js";
import type { DecisionStatus } from "../entity/decision-status.js";

/** 입력값으로 판정하는 기준(며칠분, 함유 비율)의 판정 결과 */
export type RuleDecision = {
  status: DecisionStatus;
  reason: string;
  /** 이 기준이 본인 1일 복용량을 물어야 할 때만 있다. 같은 질문의 기준 ID는 판정 엔진이 묶는다. */
  question?: Omit<FollowUpQuestion, "ruleIds">;
};

/** 근거가 없거나 파라미터가 틀려 기준을 적용할 수 없을 때의 이유 */
export const insufficientRuleReason =
  "자동 판정에 필요한 적용 기준 또는 근거가 부족합니다.";
