import type { ApiFailure } from "./client";

const commonMessages: Record<ApiFailure, string> = {
  "invalid-request":
    "요청이 올바르지 않아요. 입력을 확인하고 다시 시도해 주세요.",
  "not-found": "요청한 정보를 찾을 수 없어요.",
  "too-large": "요청이 너무 커요. 항목 수를 줄여 주세요.",
  unavailable:
    "지금은 의약품 정보를 확인할 수 없어요. 잠시 후 다시 시도해 주세요.",
  unreachable: "서버에 연결하지 못했어요. 네트워크 상태를 확인해 주세요.",
  unexpected: "요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.",
};

/** 화면마다 다르게 안내할 실패만 overrides로 바꾸고 나머지는 공통 문구를 쓴다. */
export function apiFailureMessage(
  failure: ApiFailure,
  overrides: Partial<Record<ApiFailure, string>> = {}
) {
  return overrides[failure] ?? commonMessages[failure];
}
