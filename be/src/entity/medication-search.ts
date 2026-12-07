import type {
  AssessmentData,
  AssessmentRule,
  IngredientStrength,
  RuleEvidence,
} from "./assessment.js";
import type { DecisionStatus, decisionLabels } from "./decision-status.js";

export interface MedicationSearchResult {
  medicationId: string;
  productName: string;
  manufacturer: string | null;
  dosageForm: string | null;
  category: string | null;
  imageUrl: string | null;
  strengths: IngredientStrength[];
}

/** 의약품 상세에 보여 주는 품목 정보 */
export interface MedicationDetailItem
  extends MedicationSearchResult, Pick<AssessmentData, "medicationClass"> {
  approvedDosage: string | null;
}

/** 의약품 상세 요약에 필요한 품목 정보, 검토 품목 데이터와 나라별 기준 */
export interface MedicationDetailData {
  medication: MedicationDetailItem;
  data: Omit<AssessmentData, "rules">;
  rules: { countryCode: string; rule: AssessmentRule }[];
}

/** 반입 수량 없이 보여 주는 상한 조건: 넘으면 onExceed로 판정한다. */
export interface ExceedCondition {
  maximum: string;
  unit: string;
  onExceed: "PROHIBITED" | "APPROVAL_REQUIRED";
  ingredients: string[];
}

/** 의약품 상세의 나라별 반입 요약 */
export interface CountryDetail {
  countryCode: string;
  countryName: string;
  status: DecisionStatus;
  displayLabel: (typeof decisionLabels)[DecisionStatus];
  conditions: ExceedCondition[];
  evidence: RuleEvidence[];
}

/** 나라별 기준 근거가 확인된 날짜 순의 변경 소식 */
export interface RecentUpdate {
  updatedAt: string;
  countryCode: string;
  summary: string;
  sourceAuthority: string | null;
  sourceUrl: string;
}

/** 의약품 상세와 나라별 반입 요약. 판정 상태에 따라 세 묶음으로 나눈다. */
export interface MedicationDetail extends MedicationDetailItem {
  policyVersion: string;
  reviewedOn: string;
  disclaimer: string;
  countrySummaries: {
    noRestrictionOrConditional: (CountryDetail & { summary: string })[];
    restricted: (CountryDetail & { reason: string })[];
    undetermined: (CountryDetail & { summary: string })[];
  };
  recentUpdates: RecentUpdate[];
}
