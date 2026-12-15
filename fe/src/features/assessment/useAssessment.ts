import { useRef, useState } from "react";
import { ApiError, classifyApiFailure, postJson } from "../../api/client";
import { apiFailureMessage } from "../../api/failureMessages";
import type {
  AssessmentRequest,
  AssessmentRequestItem,
  AssessmentResponse,
  FollowUpAnswer,
} from "./types";

/**
 * 판정 세션을 이어 가지 못해(`409`, ADR-0010) 새 판정 세션으로 다시 판정하는 까닭.
 * - policy-version-changed: 판정 세션이 고정한 정책 버전이 더는 활성이 아니다
 * - session-expired: 판정 세션이 만료됐거나 없다
 */
export type Reassessment =
  | { reason: "policy-version-changed"; activePolicyVersion?: string }
  | { reason: "session-expired" };

/** 새 판정 세션으로 다시 판정을 마친 결과의 안내 */
export type Reassessed = {
  /** 다시 판정하기 전 결과의 정책 버전 */
  fromPolicyVersion: string;
  /** 앞 결과에는 없고 다시 판정한 결과에서 새로 생긴 추가 질문의 ID */
  newQuestionIds: string[];
};

/** 판정 요청이 반영된 결과. 새 판정 세션으로 다시 판정했으면 reassessed가 있다. */
export type AssessmentOutcome = {
  result: AssessmentResponse;
  reassessed: Reassessed | null;
};

export type AssessmentState =
  | { status: "idle" }
  | { status: "pending" }
  | {
      status: "success";
      result: AssessmentResponse;
      /** 추가 질문의 답으로 결과를 갱신하는 중이면 true. 그동안 이전 결과를 그대로 보여 준다. */
      answering: boolean;
      /** 답변을 반영하지 못했을 때의 안내 */
      answerError: string;
      /** `409`를 받아 새 판정 세션으로 다시 판정하는 중이면 그 까닭 */
      reassessing: Reassessment | null;
      /** 이 결과가 새 판정 세션으로 다시 판정한 결과면 그 안내 */
      reassessed: Reassessed | null;
    }
  | { status: "error"; message: string };

const assessmentFailureOverrides = {
  "invalid-request":
    "조회 조건이 올바르지 않아요. 약 목록을 확인하고 다시 조회해 주세요.",
  "too-large": "한 번에 조회할 약이 너무 많아요. 약 개수를 줄여 주세요.",
  unexpected: "판정하지 못했어요. 잠시 후 다시 시도해 주세요.",
};

export function assessmentErrorMessage(error: unknown) {
  if (error instanceof ApiError && error.code === "UNSUPPORTED_MEDICATION") {
    return "판정을 지원하지 않는 의약품이 포함되어 있어요. 목록에서 빼고 다시 조회해 주세요.";
  }
  if (
    error instanceof ApiError &&
    error.code === "JUDGEMENT_SESSION_UNAVAILABLE"
  ) {
    return "지금은 판정을 이어 갈 수 없어요. 입력한 내용은 그대로 있으니 잠시 후 다시 시도해 주세요.";
  }
  return apiFailureMessage(
    classifyApiFailure(error),
    assessmentFailureOverrides
  );
}

function requestBody(
  destination: string,
  medications: AssessmentRequestItem[],
  answers: FollowUpAnswer[],
  sessionId?: string
): AssessmentRequest {
  // 답이 없으면 기존 요청 형태 그대로 보낸다.
  return {
    destination,
    medications,
    ...(answers.length > 0 && { answers }),
    ...(sessionId && { sessionId }),
  };
}

/** 판정 세션을 이어 가지 못한 `409`면 새 판정 세션으로 다시 판정할 까닭을 돌려준다. */
function reassessmentOf(error: unknown): Reassessment | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null;
  if (error.code === "POLICY_VERSION_CHANGED") {
    const { activePolicyVersion } = error.details;
    return {
      reason: "policy-version-changed",
      ...(typeof activePolicyVersion === "string" && { activePolicyVersion }),
    };
  }
  if (error.code === "JUDGEMENT_SESSION_EXPIRED") {
    return { reason: "session-expired" };
  }
  return null;
}

function succeeded(
  result: AssessmentResponse,
  reassessed: Reassessed | null = null
): AssessmentState {
  return {
    status: "success",
    result,
    answering: false,
    answerError: "",
    reassessing: null,
    reassessed,
  };
}

/** 앞 결과에는 없던 추가 질문의 ID */
function newQuestionIds(
  previous: AssessmentResponse,
  next: AssessmentResponse
) {
  const known = new Set(previous.questions.map(({ questionId }) => questionId));
  return next.questions
    .map(({ questionId }) => questionId)
    .filter((questionId) => !known.has(questionId));
}

export function useAssessment() {
  const [state, setState] = useState<AssessmentState>({ status: "idle" });
  // 요청 차수. 새 요청이나 결과 닫기가 일어나면 올려서, 늦게 도착한 이전 응답을 버린다.
  const generation = useRef(0);
  // 진행 중인 요청의 차수. 상태가 다시 그려지기 전에 버튼을 두 번 눌러도 요청은 한 번만 보낸다.
  const inFlight = useRef<number | null>(null);

  /**
   * 판정 요청을 보내고, 그 사이 더 새로운 요청이나 결과 닫기가 없었을 때만 결과를 반영한다.
   * start는 요청을 보내기 전, fail은 최신 요청이 실패했을 때 바꿀 상태만 바꾼다.
   */
  async function run(
    body: AssessmentRequest,
    start: () => void,
    fail: (message: string) => void,
    previous?: AssessmentResponse
  ): Promise<AssessmentOutcome | null> {
    if (inFlight.current === generation.current) return null;
    const current = ++generation.current;
    inFlight.current = current;
    const stale = () => current !== generation.current;
    start();
    try {
      const result = await postJson<AssessmentResponse>("/assessments", body);
      if (stale()) return null;
      setState(succeeded(result));
      return { result, reassessed: null };
    } catch (error) {
      if (stale()) return null;
      const reassessment = previous && body.sessionId && reassessmentOf(error);
      if (!reassessment) {
        fail(assessmentErrorMessage(error));
        return null;
      }
      return reassess(body, previous, reassessment, stale, fail);
    } finally {
      if (inFlight.current === current) inFlight.current = null;
    }
  }

  /**
   * 판정 세션을 이어 가지 못한 `409`(ADR-0010)를 받으면, 안내를 띄운 채 같은 입력과 답을
   * `sessionId` 없이 보내 새 판정 세션으로 한 번만 다시 판정한다. 이 요청은 `sessionId`가 없어
   * `409`가 다시 나지 않으며, 그래도 실패하면 더 되풀이하지 않고 실패로 안내한다.
   */
  async function reassess(
    body: AssessmentRequest,
    previous: AssessmentResponse,
    reassessment: Reassessment,
    stale: () => boolean,
    fail: (message: string) => void
  ) {
    updateSuccess({ reassessing: reassessment });
    const fresh = { ...body };
    delete fresh.sessionId;
    try {
      const result = await postJson<AssessmentResponse>("/assessments", fresh);
      if (stale()) return null;
      const reassessed = {
        fromPolicyVersion: previous.policyVersion,
        newQuestionIds: newQuestionIds(previous, result),
      };
      setState(succeeded(result, reassessed));
      return { result, reassessed };
    } catch (error) {
      if (!stale()) fail(assessmentErrorMessage(error));
      return null;
    }
  }

  async function assess(
    destination: string,
    medications: AssessmentRequestItem[],
    answers: FollowUpAnswer[] = []
  ) {
    const outcome = await run(
      requestBody(destination, medications, answers),
      () => setState({ status: "pending" }),
      (message) => setState({ status: "error", message })
    );
    return outcome?.result ?? null;
  }

  /**
   * 결과 화면에서 추가 질문의 답과 현재 입력으로 다시 판정한다. 지금 결과의 판정 세션을 이어 가고,
   * 판정 세션을 이어 가지 못하면(`409`) 새 판정 세션으로 다시 판정한다.
   * 실패하면 이전 결과를 그대로 두고 안내만 띄운다.
   */
  async function answer(
    destination: string,
    medications: AssessmentRequestItem[],
    answers: FollowUpAnswer[]
  ) {
    if (state.status !== "success") return null;
    const previous = state.result;
    return run(
      requestBody(destination, medications, answers, previous.sessionId),
      () => updateSuccess({ answering: true, answerError: "" }),
      (answerError) =>
        updateSuccess({ answering: false, answerError, reassessing: null }),
      previous
    );
  }

  // 결과 화면의 답변 진행 상태만 바꾼다. 그 사이 결과를 닫았으면 그대로 둔다.
  function updateSuccess(
    change: Partial<
      Pick<
        Extract<AssessmentState, { status: "success" }>,
        "answering" | "answerError" | "reassessing"
      >
    >
  ) {
    setState((previous) =>
      previous.status === "success" ? { ...previous, ...change } : previous
    );
  }

  return {
    state,
    assess,
    answer,
    /** 결과나 오류 안내를 닫고 입력 화면으로 돌아간다. 진행 중인 요청의 응답은 버린다. */
    dismiss: () => {
      generation.current += 1;
      setState({ status: "idle" });
    },
    /** 오류 안내만 지운다. 진행 중이거나 끝난 판정은 그대로 둔다. */
    clearError: () =>
      setState((previous) =>
        previous.status === "error" ? { status: "idle" } : previous
      ),
  };
}
