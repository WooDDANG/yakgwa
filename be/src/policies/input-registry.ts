import { z } from "zod";
import {
  inputFieldKinds,
  type FollowUpAnswer,
  type FollowUpQuestion,
  type FollowUpQuestionConstraints,
} from "../entity/assessment.js";

/**
 * **Input Registry**: 판단 기준이 요구할 수 있는 입력 필드의 공통 정의(ADR-0008).
 * BE가 소유하는 데이터이고, 시작할 때 Zod로 검증한다. 규칙 handler는 `requiredInputs`에서
 * 이 레지스트리의 필드 ID(`fieldId`)를 돌려주고, 판정 엔진은 `USER` 필드 중
 * 추가 질문으로 받는 필드만 질문으로 만든다. `CATALOG`·`DERIVED` 필드는 질문이 되지 않는다.
 */

/**
 * 필드 값이 무엇에 딸리는가. `TRIP`은 여행 전체에 하나인 값(예: 입국 예정일)이고,
 * 그 추가 질문은 품목 없이(`medicationId: null`) 질문 ID가 필드 ID 그대로다.
 */
export const inputFieldScopes = ["MEDICATION", "INGREDIENT", "TRIP"] as const;

/**
 * 필드 값을 어디서 얻는가.
 * - `USER`: 여행자가 입력한다(기본 입력 또는 추가 질문).
 * - `CATALOG`: 검토 품목 데이터에서 읽는다.
 * - `DERIVED`: 다른 값으로 계산한다.
 */
export const inputFieldSources = ["USER", "CATALOG", "DERIVED"] as const;

const fieldId = z
  .string()
  .regex(/^[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*)+$/)
  .meta({
    description: "점으로 나눈 camelCase 경로. 예: medication.dailyDose",
  });

/**
 * quantity 필드의 단위. 단위 없는 quantity 필드는 둘 수 없다(CT02).
 * - `FIXED`: 정해진 단위(예: `%`)
 * - `WITH_VALUE`: 값과 함께 단위가 온다(반입 수량, 검토 품목 데이터의 양)
 * - `SAME_AS`: 다른 필드의 단위와 같다(본인 1일 복용량은 반입 수량의 단위로 묻는다)
 */
const quantityUnit = z.discriminatedUnion("from", [
  z.strictObject({ from: z.literal("FIXED"), value: z.string().min(1) }),
  z.strictObject({ from: z.literal("WITH_VALUE") }),
  z.strictObject({ from: z.literal("SAME_AS"), fieldId }),
]);

const fieldBase = {
  fieldId,
  scope: z.enum(inputFieldScopes),
  description: z.string().min(1),
};

/** 여행자가 입력하는 필드. 추가 질문으로 받는 필드는 질문 문구와 예전 질문 종류를 둔다. */
const userField = z.object({
  ...fieldBase,
  source: z.literal("USER"),
  /** `BASIC`은 모든 판정에 받는 기본 입력이라 추가 질문으로 묻지 않는다. */
  collectedAs: z.enum(["BASIC", "FOLLOW_UP"]),
  /** 질문 문구. `{productName}`, `{unit}`을 판정 때 채운다. */
  prompt: z.strictObject({ ko: z.string().min(1) }),
  /** 이 필드로 옮기기 전의 질문 종류. 예전 질문 ID(`<종류>:<medicationId>`)의 답도 받는다. */
  legacyQuestionKinds: z.array(z.string().min(1)).default([]),
});

const derivedField = z.object({
  ...fieldBase,
  source: z.enum(["CATALOG", "DERIVED"]),
});

const sourced = z.discriminatedUnion("source", [userField, derivedField]);

/** kind별 값 제약. quantity는 단위가 있어야 한다. */
const kindConstraints = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("quantity"),
    constraints: z.strictObject({
      unit: quantityUnit,
      exclusiveMinimum: z.number().optional(),
    }),
  }),
  z.object({ kind: z.literal("boolean") }),
  z.object({
    kind: z.literal("enum"),
    constraints: z.strictObject({ values: z.array(z.string()).min(1) }),
  }),
  z.object({ kind: z.literal("date") }),
]) satisfies z.ZodType<{ kind: (typeof inputFieldKinds)[number] }>;

/** 레지스트리 필드 하나. 출처별 필드와 kind별 제약을 함께 검사한다(교집합이라 양쪽 다 다른 키를 막지 않는다). */
export const inputField = z.intersection(sourced, kindConstraints);

export type InputField = z.output<typeof inputField>;

/**
 * 레지스트리를 검증한다. 필드 형식 오류(알 수 없는 kind, 단위 없는 quantity 필드 등),
 * 필드 ID 중복, 없는 필드를 가리키는 단위는 오류로 던진다(CT02).
 */
export function parseInputRegistry(
  fields: unknown
): ReadonlyMap<string, InputField> {
  const parsed = z.array(inputField).parse(fields);
  const registry = new Map<string, InputField>();
  for (const field of parsed) {
    if (registry.has(field.fieldId)) {
      throw new Error(`Input Registry 필드 ID가 중복됩니다: ${field.fieldId}`);
    }
    registry.set(field.fieldId, field);
  }
  for (const field of parsed) {
    if (field.kind !== "quantity" || field.constraints.unit.from !== "SAME_AS")
      continue;
    const target = registry.get(field.constraints.unit.fieldId);
    if (target?.kind !== "quantity") {
      throw new Error(
        `Input Registry 필드 ${field.fieldId}의 단위가 quantity 필드가 아닌 ${field.constraints.unit.fieldId}를 가리킵니다.`
      );
    }
  }
  const legacyKinds = parsed.flatMap((field) =>
    field.source === "USER" ? field.legacyQuestionKinds : []
  );
  const duplicated = legacyKinds.find(
    (kind, index) => legacyKinds.indexOf(kind) !== index
  );
  if (duplicated) {
    throw new Error(`예전 질문 종류가 중복됩니다: ${duplicated}`);
  }
  return registry;
}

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
    fieldId: "ingredient.totalAmount",
    scope: "INGREDIENT",
    source: "DERIVED",
    kind: "quantity",
    description: "판정 요청의 품목 전체에서 합산한 성분 총량",
    constraints: { unit: { from: "WITH_VALUE" } },
  },
] as const;

/** 공통 Input Registry의 필드 ID */
export type InputFieldId = (typeof commonInputFields)[number]["fieldId"];

/** 시작할 때 검증한 공통 Input Registry. 형식이 틀리면 모듈을 읽을 때 실패한다. */
export const inputRegistry = parseInputRegistry(commonInputFields);

/**
 * 추가 질문 ID는 필드 ID와 품목으로 정해진다(`<fieldId>:<medicationId>`). 정책 버전이 바뀌어도 같다.
 * 여행 전체 질문(품목이 null)은 필드 ID 그대로다.
 */
export function questionIdFor(fieldId: string, medicationId: string | null) {
  return medicationId === null ? fieldId : `${fieldId}:${medicationId}`;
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
    if (field.source === "USER" && field.legacyQuestionKinds.includes(prefix))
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
  const constraints: FollowUpQuestionConstraints = {};
  const medicationId = field.scope === "TRIP" ? null : subject.medicationId;
  if (field.kind === "quantity") {
    const { unit, exclusiveMinimum } = field.constraints;
    constraints.unit = unit.from === "FIXED" ? unit.value : subject.unit;
    if (exclusiveMinimum !== undefined)
      constraints.exclusiveMinimum = exclusiveMinimum;
  } else if (field.kind === "enum") {
    constraints.values = [...field.constraints.values];
  }
  return {
    questionId: questionIdFor(field.fieldId, medicationId),
    fieldId: field.fieldId,
    kind: field.kind,
    medicationId,
    ...(constraints.unit !== undefined && { unit: constraints.unit }),
    constraints,
    state,
    prompt: field.prompt.ko
      .replaceAll("{productName}", subject.productName)
      .replaceAll("{unit}", constraints.unit ?? subject.unit),
  };
}

const isoDate = z.iso.date();

/** 질문 ID가 가리키는 추가 질문 필드. 추가 질문으로 받는 `USER` 필드가 아니면 `undefined`다. */
function followUpFieldOf(
  questionId: string,
  registry: ReadonlyMap<string, InputField>
) {
  const current = currentQuestionId(questionId, registry);
  const separator = current.indexOf(":");
  const field = registry.get(
    separator < 0 ? current : current.slice(0, separator)
  );
  if (!field || field.source !== "USER" || field.collectedAs !== "FOLLOW_UP")
    return undefined;
  // 여행 전체 질문에는 품목이 없고, 품목 질문에는 품목이 있어야 한다.
  if ((field.scope === "TRIP") !== separator < 0) return undefined;
  return field;
}

/**
 * 답 값이 질문 필드의 kind와 제약에 맞지 않으면 그 까닭을 돌려준다(#282).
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
  switch (field.kind) {
    case "quantity": {
      if (typeof value !== "object")
        return `${field.fieldId}의 답은 수량({ amount, unit? })이어야 합니다.`;
      const { exclusiveMinimum } = field.constraints;
      if (exclusiveMinimum !== undefined && !(value.amount > exclusiveMinimum))
        return `${field.fieldId}의 답은 ${exclusiveMinimum}보다 커야 합니다.`;
      return undefined;
    }
    case "boolean":
      return typeof value === "boolean"
        ? undefined
        : `${field.fieldId}의 답은 true 또는 false여야 합니다.`;
    case "enum":
      return typeof value === "string" &&
        field.constraints.values.includes(value)
        ? undefined
        : `${field.fieldId}의 답은 ${field.constraints.values.join(", ")} 중 하나여야 합니다.`;
    case "date":
      return typeof value === "string" && isoDate.safeParse(value).success
        ? undefined
        : `${field.fieldId}의 답은 YYYY-MM-DD 날짜여야 합니다.`;
  }
}
