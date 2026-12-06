import { getJson } from "../../api/client";
import type {
  AssessmentRequest,
  AssessmentRequestItem,
  AssessmentResult,
} from "../assessment/types";
import { historyItemPath } from "./useHistoryList";

/** 조회 기록 상세: 조회 당시 판정 스냅샷과 그때의 요청 입력 */
export type HistoryDetail = AssessmentResult & {
  input: { medications: AssessmentRequestItem[] };
};

/** 조회 기록을 같은 입력(목적지·약·수량·단위)으로 다시 판정할 요청 */
export function historyRequest(detail: HistoryDetail): AssessmentRequest {
  return {
    destination: detail.destination ?? "",
    medications: detail.input.medications,
  };
}

/** 목록 카드처럼 요약만 있을 때 상세를 불러와 당시 요청을 만든다. */
export async function fetchHistoryRequest(historyId: string) {
  return historyRequest(
    await getJson<HistoryDetail>(historyItemPath(historyId))
  );
}
