// 판정 요청·결과·추가 질문 타입은 BE Zod에서 생성한 계약(ADR-0009)에서 가져온다.
// 여기에는 생성된 타입에서 뽑은 별칭만 두고, 같은 모양을 손으로 다시 쓰지 않는다.
import type {
  AssessmentRequest,
  AssessmentResult,
  FollowUpQuestion,
} from "../../contracts/assessment.generated";

export type {
  AssessmentRequest,
  AssessmentResult,
  FollowUpAnswer,
  FollowUpQuestion,
} from "../../contracts/assessment.generated";

/** 판정 상태 코드(DecisionStatus). 의미와 표시 라벨은 GLOSSARY.md를 따른다. */
export type DecisionStatus = AssessmentResult["medications"][number]["status"];

/** 판정 근거로 쓴 공식 출처의 위치 */
export type Evidence = AssessmentResult["referenceSources"][number];

/** 판정 요청의 품목. 수량을 모르면 quantity·unit을 보내지 않는다. */
export type AssessmentRequestItem = AssessmentRequest["medications"][number];

/** 판정 목적지의 영역별 coverage와 판정 한계 */
export type AssessmentCoverage = AssessmentResult["coverage"];

/** coverage의 규제 영역 하나 */
export type CoverageArea = AssessmentCoverage["areas"][number];

/** 판정 목적지의 적용 범위(본인 사용, 직접 휴대, 입국 시점) */
export type AssessmentScope = AssessmentResult["scope"];

/**
 * 결과 화면에 보여 줄 판정 결과. 판정 응답에는 coverage·scope가 늘 있지만,
 * 그 필드가 생기기 전에 저장된 조회 기록 스냅샷에는 없을 수 있다.
 */
export type DisplayedAssessment = Omit<AssessmentResult, "coverage" | "scope"> &
  Partial<Pick<AssessmentResult, "coverage" | "scope">>;

/** 추가 질문의 상태. 답변 대기는 질문의 상태이고 판정 상태가 아니다. */
export type FollowUpQuestionState = FollowUpQuestion["state"];

/**
 * 판정 응답(`POST /api/assessments`)과 조회 기록 스냅샷. 판정 결과 계약에 조회 기록 필드를 더한
 * 모양이다(BE `assessmentResponse`·`historySnapshot`). 조회 기록 API는 아직 생성 계약이 아니어서
 * 더한 필드만 여기서 정한다. `sessionId`(판정 세션, ADR-0010)는 판정 응답에만 있다.
 */
export type AssessmentResponse = AssessmentResult & {
  historyId?: string;
  origin?: string;
  destination?: string;
  assessedAt?: string;
  sessionId?: string;
};
