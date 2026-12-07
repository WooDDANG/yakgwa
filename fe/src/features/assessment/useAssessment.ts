import { useRef, useState } from "react";
import { ApiError, classifyApiFailure, postJson } from "../../api/client";
import { apiFailureMessage } from "../../api/failureMessages";
import type {
  AssessmentRequest,
  AssessmentRequestItem,
  AssessmentResponse,
  FollowUpAnswer,
} from "./types";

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
    }
  | { status: "error"; message: string };

const assessmentFailureOverrides = {
  "invalid-request":
    "조회 조건이 올바르지 않아요. 약 목록을 확인하고 다시 조회해 주세요.",
  "too-large": "한 번에 조회할 약이 너무 많아요. 약 개수를 줄여 주세요.",
  unexpected: "판정하지 못했어요. 잠시 후 다시 시도해 주세요.",
};

function assessmentErrorMessage(error: unknown) {
  if (error instanceof ApiError && error.code === "UNSUPPORTED_MEDICATION") {
    return "판정을 지원하지 않는 의약품이 포함되어 있어요. 목록에서 빼고 다시 조회해 주세요.";
  }
  return apiFailureMessage(
    classifyApiFailure(error),
    assessmentFailureOverrides
  );
}

function requestBody(
  destination: string,
  medications: AssessmentRequestItem[],
  answers: FollowUpAnswer[]
): AssessmentRequest {
  // 답이 없으면 기존 요청 형태 그대로 보낸다.
  return answers.length > 0
    ? { destination, medications, answers }
    : { destination, medications };
}

function succeeded(result: AssessmentResponse): AssessmentState {
  return { status: "success", result, answering: false, answerError: "" };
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
    fail: (message: string) => void
  ) {
    if (inFlight.current === generation.current) return null;
    const current = ++generation.current;
    inFlight.current = current;
    const stale = () => current !== generation.current;
    start();
    try {
      const result = await postJson<AssessmentResponse>("/assessments", body);
      if (stale()) return null;
      setState(succeeded(result));
      return result;
    } catch (error) {
      if (!stale()) fail(assessmentErrorMessage(error));
      return null;
    } finally {
      if (inFlight.current === current) inFlight.current = null;
    }
  }

  function assess(
    destination: string,
    medications: AssessmentRequestItem[],
    answers: FollowUpAnswer[] = []
  ) {
    return run(
      requestBody(destination, medications, answers),
      () => setState({ status: "pending" }),
      (message) => setState({ status: "error", message })
    );
  }

  /**
   * 결과 화면에서 추가 질문의 답과 현재 입력으로 다시 판정한다.
   * 실패하면 이전 결과를 그대로 두고 안내만 띄운다.
   */
  async function answer(
    destination: string,
    medications: AssessmentRequestItem[],
    answers: FollowUpAnswer[]
  ) {
    if (state.status !== "success") return null;
    return run(
      requestBody(destination, medications, answers),
      () => updateSuccess({ answering: true, answerError: "" }),
      (answerError) => updateSuccess({ answering: false, answerError })
    );
  }

  // 결과 화면의 답변 진행 상태만 바꾼다. 그 사이 결과를 닫았으면 그대로 둔다.
  function updateSuccess(change: { answering: boolean; answerError: string }) {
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
