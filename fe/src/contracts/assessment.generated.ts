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
   * 추가 질문의 답. 지금 필요하지 않은 질문의 답은 무시합니다. sessionId를 주면 그 판정 세션이 발급한 질문의 답만 씁니다.
   *
   * @maxItems 100
   */
  answers?: FollowUpAnswer[];
  /**
   * 여행 목적·입국일·체류 일수. 판정에는 쓰지 않고 조회 기록에 저장해 다시 열 때 보여 줍니다.
   */
  trip?: {
    purpose: string;
    startDate: string;
    stayDays: number;
  };
  /**
   * 이어 갈 판정 세션의 ID(앞선 판정 응답의 sessionId). 주면 세션이 고정한 정책 버전으로 판정하고, 세션이 발급한 추가 질문의 답만 씁니다. 생략하면 새 판정 세션을 시작합니다.
   */
  sessionId?: string;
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
    /**
     * 원문 인용문. 연결된 원문 스냅샷에 실제로 있는 문장입니다. 인용이 없는 근거에는 없습니다.
     */
    quote?: string;
    /**
     * 인용문의 원문 위치(조문 표기, 파일, 줄)
     */
    quoteLocation?: {
      /**
       * 조문 표기(예: 関税法 第六十九条の十一第一項第一号)
       */
      locator?: string;
      /**
       * 원문 파일 경로
       */
      file?: string;
      /**
       * 원문 파일의 시작 줄(1부터)
       */
      lineStart?: number;
      /**
       * 원문 파일의 끝 줄
       */
      lineEnd?: number;
    };
    /**
     * 근거 등급. 법률(law) > 정령(cabinet_order) > 성령(ministerial_ordinance) > 告示·통지(notice, official_list) > 안내문(guidance, official_guidance) > FAQ(official_faq) > 영문 안내(official_guidance_en) > 참고(reference)
     */
    grade?:
      | "law"
      | "cabinet_order"
      | "ministerial_ordinance"
      | "notice"
      | "official_list"
      | "guidance"
      | "official_guidance"
      | "official_faq"
      | "official_guidance_en"
      | "reference";
    /**
     * 인용문의 한국어 번역
     */
    translation?: string;
    /**
     * 인용문의 원문 대조 결과(verified, 찾은 줄, 메모)
     */
    quoteVerification?: {
      verified: boolean;
      /**
       * 원문에서 인용문을 찾은 줄
       */
      foundLine?: number;
      note?: string;
    };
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
        /**
         * 원문 인용문. 연결된 원문 스냅샷에 실제로 있는 문장입니다. 인용이 없는 근거에는 없습니다.
         */
        quote?: string;
        /**
         * 인용문의 원문 위치(조문 표기, 파일, 줄)
         */
        quoteLocation?: {
          /**
           * 조문 표기(예: 関税法 第六十九条の十一第一項第一号)
           */
          locator?: string;
          /**
           * 원문 파일 경로
           */
          file?: string;
          /**
           * 원문 파일의 시작 줄(1부터)
           */
          lineStart?: number;
          /**
           * 원문 파일의 끝 줄
           */
          lineEnd?: number;
        };
        /**
         * 근거 등급. 법률(law) > 정령(cabinet_order) > 성령(ministerial_ordinance) > 告示·통지(notice, official_list) > 안내문(guidance, official_guidance) > FAQ(official_faq) > 영문 안내(official_guidance_en) > 참고(reference)
         */
        grade?:
          | "law"
          | "cabinet_order"
          | "ministerial_ordinance"
          | "notice"
          | "official_list"
          | "guidance"
          | "official_guidance"
          | "official_faq"
          | "official_guidance_en"
          | "reference";
        /**
         * 인용문의 한국어 번역
         */
        translation?: string;
        /**
         * 인용문의 원문 대조 결과(verified, 찾은 줄, 메모)
         */
        quoteVerification?: {
          verified: boolean;
          /**
           * 원문에서 인용문을 찾은 줄
           */
          foundLine?: number;
          note?: string;
        };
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
    requiredProcedures: {
      type:
        | "IMPORT_CONFIRMATION"
        | "NARCOTICS_IMPORT_PERMIT"
        | "STIMULANT_RAW_MATERIALS_IMPORT_PERMIT"
        | "DOCTOR_CERTIFICATE";
      guidance: string;
      basis: {
        ruleId: string;
        evidence: {
          url: string;
          locator: string;
          authority?: string;
          checkedOn?: string;
          /**
           * 원문 인용문. 연결된 원문 스냅샷에 실제로 있는 문장입니다. 인용이 없는 근거에는 없습니다.
           */
          quote?: string;
          /**
           * 인용문의 원문 위치(조문 표기, 파일, 줄)
           */
          quoteLocation?: {
            /**
             * 조문 표기(예: 関税法 第六十九条の十一第一項第一号)
             */
            locator?: string;
            /**
             * 원문 파일 경로
             */
            file?: string;
            /**
             * 원문 파일의 시작 줄(1부터)
             */
            lineStart?: number;
            /**
             * 원문 파일의 끝 줄
             */
            lineEnd?: number;
          };
          /**
           * 근거 등급. 법률(law) > 정령(cabinet_order) > 성령(ministerial_ordinance) > 告示·통지(notice, official_list) > 안내문(guidance, official_guidance) > FAQ(official_faq) > 영문 안내(official_guidance_en) > 참고(reference)
           */
          grade?:
            | "law"
            | "cabinet_order"
            | "ministerial_ordinance"
            | "notice"
            | "official_list"
            | "guidance"
            | "official_guidance"
            | "official_faq"
            | "official_guidance_en"
            | "reference";
          /**
           * 인용문의 한국어 번역
           */
          translation?: string;
          /**
           * 인용문의 원문 대조 결과(verified, 찾은 줄, 메모)
           */
          quoteVerification?: {
            verified: boolean;
            /**
             * 원문에서 인용문을 찾은 줄
             */
            foundLine?: number;
            note?: string;
          };
        }[];
      }[];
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
  /**
   * 판정 세션 ID(ADR-0010). 판정 응답(POST /api/assessments)에만 있고 조회 기록 스냅샷에는 없습니다. 추가 질문에 답해 다시 판정할 때 요청의 sessionId로 보냅니다.
   */
  sessionId?: string;
}

export interface FollowUpQuestion {
  /**
   * 품목 질문은 `<fieldId>:<medicationId>`, 여행 전체 질문은 `<fieldId>`. 정책 버전이 바뀌어도 같습니다.
   */
  questionId: string;
  /**
   * Input Registry의 필드 ID
   */
  fieldId: string;
  kind: "quantity" | "boolean" | "enum" | "date";
  /**
   * 질문이 딸린 품목의 ID. 여행 전체 질문(예: 입국 예정일)이면 null입니다.
   */
  medicationId: string | null;
  ruleIds: string[];
  /**
   * quantity 질문의 단위(constraints.unit과 같음). 기존 FE 호환을 위해 함께 줍니다.
   */
  unit?: string;
  constraints: {
    /**
     * quantity 답의 단위
     */
    unit?: string;
    /**
     * quantity 답이 넘어야 하는 값(초과)
     */
    exclusiveMinimum?: number;
    /**
     * enum 답에서 고를 수 있는 값
     */
    values?: string[];
  };
  state: "AWAITING_ANSWER" | "ANSWERED" | "DONT_KNOW";
  prompt: string;
}

export type FollowUpAnswer =
  | {
      /**
       * 답하는 추가 질문의 ID(품목 질문은 `<fieldId>:<medicationId>`, 여행 전체 질문은 `<fieldId>`). 예전 조회 기록을 재조회할 수 있도록 예전 질문 ID(`TRAVELER_DAILY_DOSE:<medicationId>`)도 받습니다.
       */
      questionId: string;
      value:
        | {
            /**
             * quantity 질문의 값(예: 본인 1일 복용량). 질문의 constraints.unit 단위이며 소수를 허용합니다.
             */
            amount: number;
            /**
             * 값의 단위. 생략하면 질문의 constraints.unit으로 봅니다. 다르면 환산하지 않고 그 기준만 판단 보류합니다.
             */
            unit?: string;
          }
        | boolean
        | string;
    }
  | {
      /**
       * 답하는 추가 질문의 ID(품목 질문은 `<fieldId>:<medicationId>`, 여행 전체 질문은 `<fieldId>`). 예전 조회 기록을 재조회할 수 있도록 예전 질문 ID(`TRAVELER_DAILY_DOSE:<medicationId>`)도 받습니다.
       */
      questionId: string;
      dontKnow: true;
    };
