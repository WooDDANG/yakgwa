import type {
  AssessmentInput,
  AssessmentSelection,
} from "../entity/assessment.js";
import { assessSelection } from "../policies/assessment.js";
import { assessmentScope } from "../policies/scope.js";
import { representativeStatus } from "../entity/decision-status.js";
import type { AssessmentSnapshot } from "../entity/assessment-history.js";
import type { AssessmentHistory } from "./assessment-history.js";
import { silentLogger, type Logger } from "../config/logger.js";
import type { PolicyCatalog } from "./policy-catalog.js";
import { fail, ok, type Result } from "./result.js";

type LoadAssessments = PolicyCatalog["loadAssessments"];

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
  const loaded = await load(medicationIds, destination);
  if (!loaded.ok) return failAssessment(loaded.failure);
  const batch = loaded.value;

  const selection: AssessmentSelection[] = [];
  for (const input of medications) {
    const data = batch.medications.get(input.medicationId.toLowerCase());
    if (!data) return failAssessment("unsupported_medication");
    selection.push({ input, data: { ...data, ...batch.policy } });
  }
  const [first, ...rest] = selection;
  // 요청 DTO가 품목을 한 개 이상 요구하므로 빈 목록은 호출 계약 위반이다.
  if (!first) throw new Error("판정할 품목이 없습니다.");
  return ok({
    ...assessSelection([first, ...rest], answers),
    scope: assessmentScope(destination),
  });
}

/**
 * 반입 판정. 판정 결과를 조회 기록으로 저장하고 저장한 판정 스냅샷을 돌려준다.
 * prepareSession은 조회 기록을 저장할 세션을 확정하고 세션 ID를 돌려준다.
 */
export type Assess = (
  input: AssessmentInput,
  prepareSession: () => Promise<string>
) => Promise<Result<AssessmentSnapshot, AssessmentFailure>>;

export function createAssessment(
  catalog: Pick<PolicyCatalog, "loadAssessments">,
  history: Pick<AssessmentHistory, "record">,
  logger: Logger = silentLogger
): Assess {
  return async (input, prepareSession) => {
    const startedAt = new Date();
    const start = performance.now();
    const result = await assess(catalog.loadAssessments, input);
    const durationMs = Math.round(performance.now() - start);
    // 품목·수량·답변은 건강 관련 입력이라 남기지 않고, 개수와 결과만 남긴다.
    const outcome = result.ok
      ? representativeStatus(
          result.value.medications.map(({ status }) => status)
        )
      : undefined;
    logger.debug(
      {
        destination: input.destination,
        medicationCount: input.medications.length,
        durationMs,
        ...(result.ok ? { outcome } : { failure: result.failure }),
      },
      "판정 완료"
    );
    if (!result.ok) return result;

    const trace = {
      startedAt,
      durationMs,
      outcome: outcome!,
      events: [
        { stage: "decision" as const, occurredAt: startedAt, durationMs },
      ],
    };
    try {
      return ok(
        await history.record(await prepareSession(), input, result.value, trace)
      );
    } catch (error) {
      logger.error({ err: error }, "조회 기록을 저장하지 못했습니다");
      return failAssessment("assessment_history_unavailable");
    }
  };
}
