/**
 * 생성물: 직접 고치지 마세요.
 * contracts/assessment/*.schema.json(BE Zod 생성물, ADR-0009)에서 `pnpm run contracts:generate`로 만든다.
 * 계약을 바꾸려면 BE Zod 정의를 고친 뒤 다시 생성한다.
 */

export interface AssessmentRequest {
  destination: string;
  /**
   * @minItems 1
   */
  medications: {
    medicationId: string;
    quantity?: number;
    /**
     * 앞뒤 공백을 제거한 뒤 길이가 1~32여야 합니다.
     */
    unit?: string;
  }[];
  /**
   * 추가 질문의 답. 지금 필요하지 않은 질문의 답은 무시합니다.
   *
   * @maxItems 100
   */
  answers?: FollowUpAnswer[];
}

export interface AssessmentResult {
  policyVersion: string;
  policyCommitSha: string;
  medicationDataVersion: string;
  reviewedOn: string;
  referenceSources: {
    url: string;
    locator: string;
    authority?: string;
    checkedOn?: string;
  }[];
  medications: {
    medicationId: string;
    productName: string;
    medicationDataVersion: string;
    imageUrl: string | null;
    status:
      "PROHIBITED" | "UNKNOWN" | "APPROVAL_REQUIRED" | "NO_RESTRICTION_FOUND";
    displayLabel: string;
    reason: string;
    rules: {
      id: string;
      type: string;
      parameters: unknown;
      effectiveFrom?: string;
      effectiveTo?: string | null;
      targetType:
        "ALL" | "INGREDIENTS" | "MEDICATION_CLASS" | "DESTINATION_CLASS";
      targetMedicationClass: ("OTC" | "PRESCRIPTION") | null;
      /**
       * 대상 유형이 DESTINATION_CLASS일 때 고르는 목적지 분류. 이 필드가 생기기 전에 저장된 조회 기록에는 없습니다.
       */
      targetDestinationClass?:
        ("PRESCRIPTION_CATEGORY" | "OTHER" | "UNREVIEWED") | null;
      targetIngredientIds: string[];
      evidence: {
        url: string;
        locator: string;
        authority?: string;
        checkedOn?: string;
      }[];
      status:
        "PROHIBITED" | "UNKNOWN" | "APPROVAL_REQUIRED" | "NO_RESTRICTION_FOUND";
      displayLabel: string;
      reason: string;
      /**
       * 이 기준이 판정 상태에 대해 정한 다음 행동. 정하지 않았으면 null입니다.
       */
      nextAction: string | null;
    }[];
    /**
     * 품목의 대표 다음 행동. 대표 판정을 만든 기준의 다음 행동을 쓰고, 없으면 판정 상태별 기본 문구입니다.
     */
    nextAction: string;
  }[];
  counts: {
    PROHIBITED: number;
    UNKNOWN: number;
    APPROVAL_REQUIRED: number;
    NO_RESTRICTION_FOUND: number;
  };
  ingredientTotals: {
    whoInn: string;
    amount: string | null;
    unit: string | null;
    knownSubtotal: string | null;
    contributions: {
      medicationId: string;
      amount: string | null;
      unit: string | null;
    }[];
  }[];
  ingredientDecisions: {
    ruleId: string;
    whoInn: string;
    status:
      "PROHIBITED" | "UNKNOWN" | "APPROVAL_REQUIRED" | "NO_RESTRICTION_FOUND";
    displayLabel: string;
    maximum: string;
    unit: string;
    knownSubtotal: string | null;
    contributions: {
      medicationId: string;
      amount: string | null;
      unit: string | null;
    }[];
  }[];
  questions: FollowUpQuestion[];
  /**
   * 정책 버전이 판정 목적지의 규제 영역(세관·의약품·통제 성분)을 어디까지 검토했는지와 판정 한계
   */
  coverage: {
    /**
     * 모든 영역이 REVIEWED일 때만 true입니다. false이면 제한 미발견도 전체 허용을 뜻하지 않습니다.
     */
    complete: boolean;
    areas: {
      area: "CUSTOMS" | "PHARMACEUTICAL" | "CONTROLLED_SUBSTANCE";
      status: "REVIEWED" | "PARTIAL" | "UNSUPPORTED" | "STALE";
      /**
       * 판정 한계 문구. REVIEWED이면 null입니다.
       */
      limitation: string | null;
    }[];
  };
  /**
   * 판정 목적지의 적용 범위
   */
  scope: {
    /**
     * 판정이 다루는 범위(예: 본인이 쓸 약, 본인이 직접 휴대, 일본 입국 시점). 순서대로 나열합니다.
     */
    included: string[];
    /**
     * 판정을 적용할 수 없는 반입 방식(국제우편, 대리 운반 등)과 그런 여행자가 할 일
     */
    excluded: string;
  };
  disclaimer: string;
}

export interface FollowUpQuestion {
  questionId: string;
  kind: "TRAVELER_DAILY_DOSE";
  medicationId: string;
  ruleIds: string[];
  unit: string;
  state: "AWAITING_ANSWER" | "ANSWERED" | "DONT_KNOW";
  prompt: string;
}

export type FollowUpAnswer =
  | {
      questionId: string;
      value: {
        /**
         * 본인 1일 복용량. 반입 수량과 같은 단위이며 소수를 허용합니다.
         */
        amount: number;
      };
    }
  | {
      questionId: string;
      dontKnow: true;
    };
