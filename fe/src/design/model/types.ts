import type {
  DecisionStatus,
  DisplayedAssessment,
  Evidence,
  FollowUpQuestion,
} from "../../features/assessment/types";

export type DemoSession = "guest" | "member" | null;
export type SearchMode = "simple" | "detailed" | null;
export type DemoCountry = { code: string; code3: string; name: string };
/** 결과·기록 카드에 그리는 품목. 기록 목록만 있을 때는 reason·nextAction이 비어 있다. */
export type DemoMedication = {
  id: string;
  name: string;
  ingredient: string;
  unit: string;
  status: DecisionStatus;
  displayLabel: string;
  reason: string;
  nextAction: string;
  /** 판정 규칙이 인용한 공식 근거. 기록 목록만 있을 때는 비어 있다. */
  evidence: Evidence[];
  rules?: DisplayedAssessment["medications"][number]["rules"];
  requiredProcedures?: DisplayedAssessment["medications"][number]["requiredProcedures"];
  imageUrl?: string | null;
};
export type TripMedication = {
  medicationId: string;
  quantity: string;
  unit?: string;
};
export type DemoTrip = {
  mode: SearchMode;
  origin: string;
  destination: string;
  purpose: string;
  stayDays: number;
  startDate: string;
  items: TripMedication[];
};
export type AssessmentMetadata = Pick<
  DisplayedAssessment,
  | "policyVersion"
  | "policyCommitSha"
  | "medicationDataVersion"
  | "reviewedOn"
  | "referenceSources"
  | "disclaimer"
  | "scope"
  | "coverage"
>;

/** 판정 한 건. 기록이 있으면 id는 그 조회 기록의 ID이고, 없으면 화면에서 만든 임시 ID다. */
export type DemoPass = {
  id: string;
  trip: DemoTrip;
  createdAt: string;
  medications: DemoMedication[];
  metadata?: AssessmentMetadata;
  /** 방금 받은 판정에만 있다. 답하면 같은 세션으로 다시 판정한다. */
  questions?: FollowUpQuestion[];
  sessionId?: string;
};
