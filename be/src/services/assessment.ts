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
import { randomUUID } from "node:crypto";
import {
  isJudgementSessionExpired,
  judgementSessionLifetimeMs,
  type JudgementSession,
} from "../entity/judgement-session.js";
import {
  issuedAnswers,
  type JudgementSessionRepository,
} from "./judgement-session.js";
import type { PolicyCatalog } from "./policy-catalog.js";
import { fail, failWith, ok, type Result } from "./result.js";

type LoadAssessments = PolicyCatalog["loadAssessments"];

/** 판정이 예상하는 실패. HTTP 응답은 실패 결과 표가 정한다. */
export type AssessmentFailure =
  | "policy_release_unavailable"
  | "unsupported_medication"
  | "assessment_history_unavailable"
  | "judgement_session_expired"
  | "policy_version_changed"
  | "judgement_session_unavailable";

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

/** 판정 요청: 판정 입력과, 이어 갈 판정 세션의 ID */
export type AssessmentRequestInput = AssessmentInput & { sessionId?: string };

/** 판정 응답: 조회 기록으로 저장한 판정 스냅샷과 판정 세션 ID */
export type AssessmentOutcome = AssessmentSnapshot & { sessionId: string };

/**
 * 반입 판정. 판정 결과를 조회 기록으로 저장하고 저장한 판정 스냅샷을 돌려준다.
 * prepareSession은 조회 기록을 저장할 브라우저 세션을 확정하고 세션 ID를 돌려준다.
 *
 * 판정 세션(ADR-0010): sessionId가 없으면 답을 그대로 쓰고 새 판정 세션을 만든다.
 * sessionId가 있으면 세션이 발급한 추가 질문의 답만 쓰고, 세션이 만료됐거나 없으면
 * judgement_session_expired, 세션이 고정한 정책 버전이 활성 정책 버전과 다르면
 * policy_version_changed(활성 정책 버전을 함께 준다)로 실패한다.
 */
export type Assess = (
  request: AssessmentRequestInput,
  prepareSession: () => Promise<string>
) => Promise<Result<AssessmentOutcome, AssessmentFailure>>;

export interface AssessmentDependencies {
  catalog: Pick<PolicyCatalog, "loadAssessments">;
  history: Pick<AssessmentHistory, "record">;
  sessions: Omit<JudgementSessionRepository, "deleteExpired">;
  logger?: Logger;
  /** 판정 세션의 만료를 판단할 현재 시각. 테스트가 바꿔 끼운다. */
  now?: () => Date;
}

export function createAssessment({
  catalog,
  history,
  sessions,
  logger = silentLogger,
  now = () => new Date(),
}: AssessmentDependencies): Assess {
  /** 이어 갈 판정 세션을 읽는다. 저장소 오류는 judgement_session_unavailable이다. */
  async function openSession(
    sessionId: string
  ): Promise<
    Result<
      JudgementSession,
      "judgement_session_expired" | "judgement_session_unavailable"
    >
  > {
    let session: JudgementSession | null;
    try {
      session = await sessions.find(sessionId);
    } catch (error) {
      logger.error({ err: error }, "판정 세션을 읽지 못했습니다");
      return fail("judgement_session_unavailable");
    }
    if (!session || isJudgementSessionExpired(session, now())) {
      logger.info(
        { found: session !== null },
        "판정 세션이 만료됐거나 없습니다"
      );
      return fail("judgement_session_expired");
    }
    return ok(session);
  }

  return async ({ sessionId, ...requested }, prepareSession) => {
    let session: JudgementSession | undefined;
    if (sessionId !== undefined) {
      const opened = await openSession(sessionId);
      if (!opened.ok) return opened;
      session = opened.value;
    }
    // 세션을 이어 가면 세션이 발급한 질문의 답만 판정과 조회 기록에 쓴다.
    const input: AssessmentInput = session
      ? withAnswers(requested, issuedAnswers(session, requested))
      : requested;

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
        continuedSession: session !== undefined,
        ...(result.ok ? { outcome } : { failure: result.failure }),
      },
      "판정 완료"
    );
    if (!result.ok) return result;

    const activePolicyVersion = result.value.policyVersion;
    if (session && session.policyVersion !== activePolicyVersion) {
      logger.info(
        { sessionPolicyVersion: session.policyVersion, activePolicyVersion },
        "판정 세션의 정책 버전이 활성 정책 버전과 다릅니다"
      );
      return failWith("policy_version_changed", { activePolicyVersion });
    }

    const issuedQuestionIds = result.value.questions.map(
      ({ questionId }) => questionId
    );
    let judgementSessionId: string;
    try {
      if (session) {
        await sessions.update(session.id, {
          issuedQuestionIds,
          lastInput: input,
        });
        judgementSessionId = session.id;
      } else {
        judgementSessionId = randomUUID();
        await sessions.create({
          id: judgementSessionId,
          policyVersion: activePolicyVersion,
          issuedQuestionIds,
          lastInput: input,
          expiresAt: new Date(now().getTime() + judgementSessionLifetimeMs),
        });
      }
    } catch (error) {
      logger.error({ err: error }, "판정 세션을 저장하지 못했습니다");
      return failAssessment("judgement_session_unavailable");
    }

    const trace = {
      startedAt,
      durationMs,
      outcome: outcome!,
      events: [
        { stage: "decision" as const, occurredAt: startedAt, durationMs },
      ],
    };
    try {
      const snapshot = await history.record(
        await prepareSession(),
        input,
        result.value,
        trace
      );
      return ok({ ...snapshot, sessionId: judgementSessionId });
    } catch (error) {
      logger.error({ err: error }, "조회 기록을 저장하지 못했습니다");
      return failAssessment("assessment_history_unavailable");
    }
  };
}

/** 답을 바꾼 판정 입력. 답이 없던 요청은 answers 없이 둔다. */
function withAnswers(
  input: AssessmentInput,
  answers: AssessmentInput["answers"]
): AssessmentInput {
  const { destination, medications } = input;
  return answers === undefined
    ? { destination, medications }
    : { destination, medications, answers };
}
