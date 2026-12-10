// 조회 기록 저장소를 쓸 수 없을 때(503 ASSESSMENT_HISTORY_UNAVAILABLE)의 안내
export const historyUnavailable =
  "지금은 조회 기록을 불러올 수 없어요. 잠시 후 다시 시도해 주세요.";

export const snapshotFailureOverrides = {
  "not-found": "이 조회 기록을 찾을 수 없어요. 이미 삭제되었을 수 있어요.",
  "invalid-request":
    "이 조회 기록을 찾을 수 없어요. 이미 삭제되었을 수 있어요.",
  unavailable: historyUnavailable,
  unexpected: "조회 기록을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.",
};
