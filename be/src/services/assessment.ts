import {
  assessmentDisclaimer,
  policyChangedNotice,
  type AssessmentInput,
  type AssessmentSelection,
} from "../entity/assessment.js";
import { assessSelection } from "../policies/assessment.js";
import {
  assessCatalogMedication,
  screenCatalogMedication,
  toAssessmentData,
} from "../policies/catalog-assessment.js";
import { assessCoverage } from "../policies/coverage.js";
import type { AssessedMedication } from "../entity/assessment-result.js";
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
import { fail, ok, type Result } from "./result.js";

type AssessmentCatalog = Pick<
  PolicyCatalog,
  "loadAssessments" | "loadCatalogMedications"
>;

/** 판정이 예상하는 실패. HTTP 응답은 실패 결과 표가 정한다. */
export type AssessmentFailure =
  | "policy_release_unavailable"
  | "unsupported_medication"
  | "assessment_history_unavailable"
  | "judgement_session_expired"
  | "judgement_session_unavailable";

async function assess(
  catalog: AssessmentCatalog,
  { destination, medications, answers }: AssessmentInput
) {
  const loaded = await catalog.loadAssessments(destination);
  if (!loaded.ok) return fail(loaded.failure);
  const batch = loaded.value;

  const selection: AssessmentSelection[] = [];
  const outsidePolicy: AssessmentInput["medications"] = [];
  for (const input of medications) {
    const data = batch.medications.get(input.medicationId.toLowerCase());
    if (data) selection.push({ input, data: { ...data, ...batch.policy } });
    else outsidePolicy.push(input);
  }
  // 요청 DTO가 품목을 한 개 이상 요구하므로 빈 목록은 호출 계약 위반이다.
  if (selection.length + outsidePolicy.length === 0)
    throw new Error("판정할 품목이 없습니다.");

  // 현재 정책에 검토한 데이터가 없는 품목은 카탈로그에서 읽는다. 성분을 모두 아는 품목은 카탈로그의
  // 성분·함량으로 판정 입력을 만들어 규정 엔진에 태우고(며칠분·개수 기준도 적용된다), 목록에 이어지는 성분이
  // 없는 마약류와 성분을 다 모르는 품목은 엔진 없이 보수적으로 가른다.
  const catalogResults = new Map<string, AssessedMedication>();
  let catalogVersion: string | undefined;
  if (outsidePolicy.length > 0) {
    const screened = await catalog.loadCatalogMedications(
      destination,
      outsidePolicy.map(({ medicationId }) => medicationId)
    );
    if (!screened.ok) return fail(screened.failure);
    const { linkedMaterialCodes } = screened.value;
    const found = new Map(
      screened.value.medications.map((item) => [
        item.medicationId.toLowerCase(),
        item,
      ])
    );
    const classifications = batch.policy.ingredientClassificationList;
    for (const input of outsidePolicy) {
      const item = found.get(input.medicationId.toLowerCase());
      if (!item) return fail("unsupported_medication");
      catalogVersion ??= item.entryId;
      const verdict = screenCatalogMedication(item, linkedMaterialCodes);
      // 성분 분류 목록이 없으면 엔진이 성분을 분류하지 못하므로 규정 판정에 맡기지 않는다.
      if (verdict === "ENGINE" && classifications) {
        selection.push({
          input,
          data: {
            ...toAssessmentData(
              item,
              destination,
              linkedMaterialCodes,
              classifications
            ),
            ...batch.policy,
          },
        });
      } else {
        catalogResults.set(
          input.medicationId.toLowerCase(),
          assessCatalogMedication(
            item,
            verdict === "ENGINE" ? "UNKNOWN_INGREDIENT" : verdict
          )
        );
      }
    }
  }

  const [first, ...rest] = selection;
  const policyResult = first
    ? assessSelection([first, ...rest], answers)
    : {
        policyVersion: batch.policy.policyVersion,
        policyCommitSha: batch.policy.policyCommitSha,
        medicationDataVersion: catalogVersion!,
        reviewedOn: batch.policy.reviewedOn,
        referenceSources: [],
        medications: [],
        counts: {
          PROHIBITED: 0,
          UNKNOWN: 0,
          APPROVAL_REQUIRED: 0,
          NO_RESTRICTION_FOUND: 0,
        },
        ingredientTotals: [],
        ingredientDecisions: [],
        questions: [],
        coverage: assessCoverage(batch.policy.coverage),
        disclaimer: assessmentDisclaimer,
      };
  // 요청한 순서대로 정책 품목과 카탈로그 품목을 합친다.
  const policyById = new Map(
    policyResult.medications.map((item) => [
      item.medicationId.toLowerCase(),
      item,
    ])
  );
  const ordered = medications.map(
    ({ medicationId }) =>
      policyById.get(medicationId.toLowerCase()) ??
      catalogResults.get(medicationId.toLowerCase())!
  );
  const counts = { ...policyResult.counts };
  for (const item of catalogResults.values()) counts[item.status]++;
  return ok({
    ...policyResult,
    medications: ordered,
    counts,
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
 * 판정 세션(ADR-0018): 언제나 현재 정책으로 판정한다. sessionId가 없으면 답을 그대로 쓰고 새 판정 세션을 만든다.
 * sessionId가 있으면 세션이 발급한 추가 질문의 답만 쓰고, 세션이 만료됐거나 없으면
 * judgement_session_expired로 실패한다. 직전 판정 뒤 정책이 바뀌었으면 disclaimer 앞에 안내를 붙인다.
 */
export type Assess = (
  request: AssessmentRequestInput,
  prepareSession: () => Promise<string>
) => Promise<Result<AssessmentOutcome, AssessmentFailure>>;

export interface AssessmentDependencies {
  catalog: AssessmentCatalog;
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
    const answers = session
      ? issuedAnswers(session, requested)
      : requested.answers;
    const input: AssessmentInput = {
      destination: requested.destination,
      medications: requested.medications,
      ...(answers !== undefined && { answers }),
      ...(requested.trip !== undefined && { trip: requested.trip }),
    };

    const startedAt = new Date();
    const start = performance.now();
    const result = await assess(catalog, input);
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

    const { policyVersion, disclaimer } = result.value;
    const policyChanged =
      session !== undefined && session.policyVersion !== policyVersion;

    const issuedQuestionIds = result.value.questions.map(
      ({ questionId }) => questionId
    );
    let judgementSessionId: string;
    try {
      if (session) {
        await sessions.update(session.id, {
          policyVersion,
          issuedQuestionIds,
          lastInput: input,
        });
        judgementSessionId = session.id;
      } else {
        judgementSessionId = randomUUID();
        await sessions.create({
          id: judgementSessionId,
          policyVersion,
          issuedQuestionIds,
          lastInput: input,
          expiresAt: new Date(now().getTime() + judgementSessionLifetimeMs),
        });
      }
    } catch (error) {
      logger.error({ err: error }, "판정 세션을 저장하지 못했습니다");
      return fail("judgement_session_unavailable");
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
      return ok({
        ...snapshot,
        // 안내는 이번 응답에만 붙이고 조회 기록에는 남기지 않는다.
        ...(policyChanged && {
          disclaimer: `${policyChangedNotice} ${disclaimer}`,
        }),
        sessionId: judgementSessionId,
      });
    } catch (error) {
      logger.error({ err: error }, "조회 기록을 저장하지 못했습니다");
      return fail("assessment_history_unavailable");
    }
  };
}
