/** 약과 판단 엔진의 입력·규칙·결과 타입. 사람이 관리하는 계약이라 패치 에이전트는 고치지 않는다. */

/** 판정. 엄격한 순서: PROHIBITED > UNKNOWN > APPROVAL_REQUIRED > NO_RESTRICTION_FOUND */
export type Verdict =
  "PROHIBITED" | "UNKNOWN" | "APPROVAL_REQUIRED" | "NO_RESTRICTION_FOUND";

export interface Quantity {
  value: number;
  unit: string; // "mg", "g", "tablets" 등
}

/** 여행자가 가져가는 서류(처방전, 진단서, 수입확인증 등) */
export interface TravelDocument {
  kind: string; // "prescription" | "medical_certificate" | "import_permit" ...
  issuedAt?: string; // 발행일 YYYY-MM-DD
}

export interface PolicyInput {
  country: string; // ISO 3166-1 alpha-2(예: "JP")
  direction: "IMPORT" | "EXPORT";
  ingredientInn: string; // WHO INN(소문자)
  travelDate: string; // 입국·출국일 YYYY-MM-DD
  concentrationPercent?: number; // 제품의 성분 함량(%)
  totalAmount?: Quantity; // 가져가는 성분의 총량
  supplyDays?: number; // 가져가는 양이 며칠분인가
  productForm?: string; // "tablet", "injection", "patch" ...
  documents?: TravelDocument[];
}

/** 규칙 행(제안서 3장의 형식). ingredient_inn이 "*"이면 그 나라·방향의 모든 성분에 적용한다. */
export interface PolicyRule {
  rule_id: string;
  country: string;
  direction: string;
  ingredient_inn: string;
  condition_type: string;
  value: number | string | null;
  unit: string | null;
  product_form: string | null;
  verdict_if_triggered: Verdict;
  effective_from: string | null;
  effective_until: string | null;
  source_id: string;
  source_url: string;
  source_quote: string;
  checked_at?: string | null;
}

export interface Policy {
  release: string;
  ingredient_aliases: Record<string, string[]>;
  rules: PolicyRule[];
}

/** 규칙 하나를 입력에 적용한 결과. triggered가 false면 이 규칙은 판정에 영향이 없다. */
export interface RuleResult {
  ruleId: string;
  conditionType: string;
  triggered: boolean;
  verdict: Verdict;
  reason: string;
}

/** 조건 처리기: 부작용 없는 순수 함수. 입력이 모자라 판단할 수 없으면 UNKNOWN으로 걸린 결과를 낸다. */
export type ConditionHandler = (
  rule: PolicyRule,
  input: PolicyInput
) => RuleResult;

export interface Decision {
  verdict: Verdict;
  results: RuleResult[];
}
