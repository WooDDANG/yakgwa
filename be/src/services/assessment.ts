import type {
  AssessmentBatch,
  AssessmentInput,
  AssessmentSelection,
} from "../entity/assessment.js";
import { assessSelection } from "../policies/assessment.js";
import { representativeStatus } from "../entity/decision-status.js";
import type { AssessmentSnapshot } from "../entity/assessment-history.js";
import type { AssessmentResult } from "../entity/assessment-result.js";
import type { AssessmentHistory } from "./assessment-history.js";
import { fail, ok, type Result } from "./result.js";

export type LoadAssessments = (
  medicationIds: readonly string[],
  destination: string
) => Promise<AssessmentBatch | null>;

/** 판정이 예상하는 실패. HTTP 응답은 실패 결과 표가 정한다. */
export type AssessmentFailure =
  | "policy_release_unavailable"
  | "unsupported_medication"
  | "assessment_history_unavailable";

const failAssessment = (failure: AssessmentFailure) => fail(failure);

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
  if (!batch) return failAssessment("policy_release_unavailable");

  const selection: AssessmentSelection[] = [];
  for (const input of medications) {
    const data = batch.medications.get(input.medicationId.toLowerCase());
    if (!data) return failAssessment("unsupported_medication");
    selection.push({ input, data: { ...data, ...batch.policy } });
  }
  const [first, ...rest] = selection;
  // 요청 DTO가 품목을 한 개 이상 요구하므로 빈 목록은 호출 계약 위반이다.
  if (!first) throw new Error("판정할 품목이 없습니다.");
  return ok(assessSelection([first, ...rest], answers));
}

/**
 * 반입 판정. 조회 기록을 쓰면 저장한 판정 스냅샷을, 쓰지 않으면 판정 결과를 돌려준다.
 * prepareSession은 조회 기록을 저장할 세션을 확정하고 세션 ID를 돌려준다.
 */
export type Assess = (
  input: AssessmentInput,
  prepareSession: () => Promise<string>
) => Promise<Result<AssessmentSnapshot | AssessmentResult, AssessmentFailure>>;

export function createAssessment(
  load: LoadAssessments,
  history?: Pick<AssessmentHistory, "record">
): Assess {
  return async (input, prepareSession) => {
    const startedAt = new Date();
    const start = performance.now();
    const result = await assess(load, input);
    if (!result.ok || !history) return result;

    const durationMs = Math.round(performance.now() - start);
    const trace = {
      startedAt,
      durationMs,
      outcome: representativeStatus(
        result.value.medications.map(({ status }) => status)
      ),
      events: [
        { stage: "decision" as const, occurredAt: startedAt, durationMs },
      ],
    };
    try {
      return ok(
        await history.record(await prepareSession(), input, result.value, trace)
      );
    } catch {
      return failAssessment("assessment_history_unavailable");
    }
  };
}
