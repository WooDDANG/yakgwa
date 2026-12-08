import type {
  FollowUpAnswer,
  FollowUpQuestion,
  FollowUpQuestionConstraints,
} from "../entity/assessment.js";

/**
 * **Input Registry**: 판단 기준이 요구할 수 있는 입력 필드의 공통 정의(ADR-0008).
 * 판정 엔진은 `USER` 필드 중 추가 질문으로 받는 필드만 질문으로 만들고,
 * `CATALOG`·`DERIVED` 필드는 질문이 되지 않는다.
 */

type QuantityUnit =
  | { readonly from: "FIXED"; readonly value: string }
  | { readonly from: "WITH_VALUE" }
  | { readonly from: "SAME_AS"; readonly fieldId: string };

interface QuantityFieldBase {
  readonly fieldId: string;
  readonly scope: "MEDICATION" | "INGREDIENT";
  readonly kind: "quantity";
  readonly description: string;
  readonly constraints: {
    readonly unit: QuantityUnit;
    readonly exclusiveMinimum?: number;
  };
}

export type InputField =
  | (QuantityFieldBase & {
      readonly source: "USER";
      /** `BASIC`은 모든 판정에 받는 기본 입력이라 추가 질문으로 묻지 않는다. */
      readonly collectedAs: "BASIC" | "FOLLOW_UP";
      /** 질문 문구. `{productName}`, `{unit}`을 판정 때 채운다. */
      readonly prompt: { readonly ko: string };
      /** 이 필드로 옮기기 전의 질문 종류. 예전 질문 ID(`<종류>:<medicationId>`)의 답도 받는다. */
      readonly legacyQuestionKinds?: readonly string[];
    })
  | (QuantityFieldBase & {
      readonly source: "CATALOG" | "DERIVED";
    })
  | {
      readonly fieldId: string;
      readonly scope: "MEDICATION" | "INGREDIENT";
      readonly source: "CATALOG";
      readonly kind: "text";
      readonly description: string;
    };

/** 공통 Input Registry의 필드. 판단 기준이 요구하는 입력은 모두 여기 있어야 한다. */
const commonInputFields = [
  {
    fieldId: "medication.quantity",
    scope: "MEDICATION",
    source: "USER",
    collectedAs: "BASIC",
    kind: "quantity",
    description: "여행자가 들고 가는 품목의 반입 수량",
    prompt: { ko: "휴대할 수량은 얼마인가요?" },
    constraints: { unit: { from: "WITH_VALUE" }, exclusiveMinimum: 0 },
  },
  {
    fieldId: "medication.dailyDose",
    scope: "MEDICATION",
    source: "USER",
    collectedAs: "FOLLOW_UP",
    kind: "quantity",
    description: "여행자가 실제로 복용하는 본인 1일 복용량",
    prompt: { ko: "{productName}을(를) 하루에 몇 {unit}씩 복용하나요?" },
    constraints: {
      unit: { from: "SAME_AS", fieldId: "medication.quantity" },
      exclusiveMinimum: 0,
    },
    legacyQuestionKinds: ["TRAVELER_DAILY_DOSE"],
  },
  {
    fieldId: "medication.maxDaily",
    scope: "MEDICATION",
    source: "CATALOG",
    kind: "quantity",
    description: "검토 품목 데이터의 허가 1일 최대 복용량",
    constraints: { unit: { from: "WITH_VALUE" } },
  },
  {
    fieldId: "medication.unitTotal",
    scope: "MEDICATION",
    source: "CATALOG",
    kind: "quantity",
    description:
      "검토 품목 데이터의 제제 1단위 총중량(식약처 단위 총량). 함유 비율의 분모다.",
    constraints: { unit: { from: "WITH_VALUE" } },
  },
  {
    fieldId: "medication.dosageForm",
    scope: "MEDICATION",
    source: "CATALOG",
    kind: "text",
    description:
      "검토 품목 데이터의 제형(식약처 카탈로그 제형 분류 값. 예: topical, eye. ADR-0014)",
  },
  {
    fieldId: "ingredient.amount",
    scope: "INGREDIENT",
    source: "CATALOG",
    kind: "quantity",
    description: "검토 품목 데이터의 성분 함량(기준 수량당 성분량)",
    constraints: { unit: { from: "WITH_VALUE" } },
  },
  {
    fieldId: "ingredient.percentage",
    scope: "INGREDIENT",
    source: "CATALOG",
    kind: "quantity",
    description: "검토 품목 데이터의 성분 함유 비율",
    constraints: { unit: { from: "FIXED", value: "%" } },
  },
  {
    fieldId: "ingredient.saltForm",
    scope: "INGREDIENT",
    source: "CATALOG",
    kind: "text",
    description:
      "검토 품목 데이터의 성분 염 형태(식약처 salt_suffix_en. 예: hydrochloride). 염이 없으면 비어 있다.",
  },
  {
    fieldId: "ingredient.totalAmount",
    scope: "INGREDIENT",
    source: "DERIVED",
    kind: "quantity",
    description: "판정 요청의 품목 전체에서 합산한 성분 총량",
    constraints: { unit: { from: "WITH_VALUE" } },
  },
] as const satisfies readonly InputField[];

/** 공통 Input Registry의 필드 ID */
export type InputFieldId = (typeof commonInputFields)[number]["fieldId"];

export const inputRegistry: ReadonlyMap<string, InputField> = new Map(
  commonInputFields.map((field) => [field.fieldId, field])
);

/** 추가 질문 ID는 필드 ID와 품목으로 정해진다(`<fieldId>:<medicationId>`). 정책 버전이 바뀌어도 같다. */
export function questionIdFor(fieldId: string, medicationId: string) {
  return `${fieldId}:${medicationId}`;
}

/**
 * 답의 질문 ID를 지금의 질문 ID로 바꾼다. 예전 질문 ID(`TRAVELER_DAILY_DOSE:<medicationId>`)로
 * 저장된 조회 기록을 재조회해도 같은 판정을 내도록, 레지스트리의 예전 질문 종류를 필드 ID로 옮긴다.
 */
export function currentQuestionId(
  questionId: string,
  registry: ReadonlyMap<string, InputField> = inputRegistry
) {
  const separator = questionId.indexOf(":");
  if (separator < 0) return questionId;
  const prefix = questionId.slice(0, separator);
  for (const field of registry.values()) {
    if (field.source === "USER" && field.legacyQuestionKinds?.includes(prefix))
      return questionIdFor(field.fieldId, questionId.slice(separator + 1));
  }
  return questionId;
}

/** 질문을 만들 때 채우는 값 */
export interface QuestionSubject {
  medicationId: string;
  productName: string;
  /** `SAME_AS`·`WITH_VALUE` 단위를 채울 값. 반입 수량의 단위다. */
  unit: string;
}

/**
 * 레지스트리 필드에서 추가 질문을 만든다. 추가 질문으로 받는 `USER` 필드가 아니면
 * (`CATALOG`·`DERIVED`·기본 입력) 질문을 만들지 않고 `undefined`를 돌려준다.
 */
export function followUpQuestionFor(
  fieldId: string,
  subject: QuestionSubject,
  state: FollowUpQuestion["state"],
  registry: ReadonlyMap<string, InputField> = inputRegistry
): Omit<FollowUpQuestion, "ruleIds"> | undefined {
  const field = registry.get(fieldId);
  if (!field || field.source !== "USER" || field.collectedAs !== "FOLLOW_UP")
    return undefined;
  const { unit, exclusiveMinimum } = field.constraints;
  const resolvedUnit = unit.from === "FIXED" ? unit.value : subject.unit;
  const constraints: FollowUpQuestionConstraints = {
    unit: resolvedUnit,
    ...(exclusiveMinimum !== undefined && { exclusiveMinimum }),
  };
  return {
    questionId: questionIdFor(field.fieldId, subject.medicationId),
    fieldId: field.fieldId,
    kind: field.kind,
    medicationId: subject.medicationId,
    unit: resolvedUnit,
    constraints,
    state,
    prompt: field.prompt.ko
      .replaceAll("{productName}", subject.productName)
      .replaceAll("{unit}", resolvedUnit),
  };
}

/** 질문 ID가 가리키는 추가 질문 필드. 추가 질문으로 받는 `USER` 필드가 아니면 `undefined`다. */
function followUpFieldOf(
  questionId: string,
  registry: ReadonlyMap<string, InputField>
) {
  const current = currentQuestionId(questionId, registry);
  const separator = current.indexOf(":");
  if (separator < 0) return undefined;
  const field = registry.get(current.slice(0, separator));
  if (!field || field.source !== "USER" || field.collectedAs !== "FOLLOW_UP")
    return undefined;
  return field;
}

/**
 * 답 값이 질문 필드의 제약에 맞지 않으면 그 까닭을 돌려준다(#282).
 * 모름 답과, 레지스트리의 추가 질문 필드를 가리키지 않는 답(지금 필요 없는 답)은 검사하지 않는다.
 * quantity 답의 단위가 질문의 단위와 다른 것은 오류가 아니라 그 기준만 판단 보류할 일이므로 여기서 막지 않는다.
 */
export function answerValueProblem(
  answer: FollowUpAnswer,
  registry: ReadonlyMap<string, InputField> = inputRegistry
): string | undefined {
  if (!("value" in answer)) return undefined;
  const field = followUpFieldOf(answer.questionId, registry);
  if (!field) return undefined;
  const { value } = answer;
  if (typeof value !== "object")
    return `${field.fieldId}의 답은 수량({ amount, unit? })이어야 합니다.`;
  const { exclusiveMinimum } = field.constraints;
  if (exclusiveMinimum !== undefined && !(value.amount > exclusiveMinimum))
    return `${field.fieldId}의 답은 ${exclusiveMinimum}보다 커야 합니다.`;
  return undefined;
}
