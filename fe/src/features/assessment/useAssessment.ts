import { useRef, useState } from "react";
import { ApiError, classifyApiFailure, postJson } from "../../api/client";
import { apiFailureMessage } from "../../api/failureMessages";
import type { AssessmentRequestItem, AssessmentResult } from "./types";

export type AssessmentState =
  | { status: "idle" }
  | { status: "pending" }
  | { status: "success"; result: AssessmentResult }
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

export function useAssessment() {
  const [state, setState] = useState<AssessmentState>({ status: "idle" });
  // 상태가 다시 그려지기 전에 버튼을 두 번 눌러도 요청은 한 번만 보낸다.
  const pending = useRef(false);

  async function assess(
    destination: string,
    medications: AssessmentRequestItem[]
  ) {
    if (pending.current) return null;
    pending.current = true;
    setState({ status: "pending" });
    try {
      const result = await postJson<AssessmentResult>("/assessments", {
        destination,
        medications,
      });
      setState({ status: "success", result });
      return result;
    } catch (error) {
      setState({ status: "error", message: assessmentErrorMessage(error) });
      return null;
    } finally {
      pending.current = false;
    }
  }

  return {
    state,
    assess,
    /** 결과나 오류 안내를 닫고 입력 화면으로 돌아간다. */
    dismiss: () => setState({ status: "idle" }),
    /** 오류 안내만 지운다. 진행 중이거나 끝난 판정은 그대로 둔다. */
    clearError: () =>
      setState((previous) =>
        previous.status === "error" ? { status: "idle" } : previous
      ),
  };
}
