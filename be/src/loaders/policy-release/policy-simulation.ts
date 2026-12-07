import { Decimal } from "decimal.js";
import { z } from "zod";
import type {
  AssessmentBatch,
  AssessmentMedicationData,
  AssessmentRule,
  AssessmentSelection,
} from "../../entity/assessment.js";
import type { AssessmentResult } from "../../entity/assessment-result.js";
import {
  representativeStatus,
  type DecisionStatus,
} from "../../entity/decision-status.js";
import { destinationClassFor } from "../../entity/destination-class.js";
import {
  inEvidenceOrder,
  inIngredientOrder,
  inRegulationOrder,
} from "../../entity/regulation.js";
import type {
  PolicyMedication,
  PolicyRegulation,
  PolicySourceSet,
} from "../../entity/policy-source.js";
import { assessmentRequest } from "../../dto/assessment.dto.js";
import { assessSelection } from "../../policies/assessment.js";
import { assessmentScope } from "../../policies/scope.js";
import { parsePolicyFiles } from "./policy-files.js";

/**
 * 격리 판정 실행(#323). 정책 원본 파일 묶음을 MySQL에 적재하지 않고 BE 판단 엔진에 넣어 대표 입력을
 * 판정한다. 연구 에이전트의 `simulate_assessment`와 수정안 검증의 대표 입력 판정 비교가 기준 정책과
 * 후보 정책을 각각 이 경로로 판정해 비교한다.
 *
 * 정책 원본은 적재와 같은 `parsePolicyFiles`로 검증하고, 판정은 판정 API와 같은 `assessSelection`이다.
 * 적재본 조회(`repositories/mysql.ts`의 `loadAssessments`)가 만드는 판정 입력을 정책 원본에서 바로
 * 만든다. 차이는 식별자뿐이다. 품목은 의약품 ID 대신 품목기준코드(`medications/<코드>.json`), 기준은
 * 규정 버전 ID 대신 규정 ID(`regulations/<나라>/<ID>.json`)로 가리킨다.
 * 적재 판정과 결과가 같음은 `tests/policy-simulation-mysql.test.ts`가 확인한다.
 */

const medicationShape = assessmentRequest.shape.medications.element.shape;

/** 대표 입력 하나. 품목은 정책 원본의 품목기준코드로 가리킨다. 개인정보를 넣지 않는다. */
export const simulationFixture = z.strictObject({
  id: z.string().min(1).max(64),
  destination: assessmentRequest.shape.destination,
  medications: z
    .array(
      z.strictObject({
        medicationId: z.string().regex(/^\d{9}$/),
        quantity: medicationShape.quantity,
        unit: medicationShape.unit,
      })
    )
    .min(1),
  answers: assessmentRequest.shape.answers,
});
export type SimulationFixture = z.infer<typeof simulationFixture>;

/** 판정 결과를 비교하기 쉽게 줄인 값. 기준과 후보의 판정 차이는 이 값의 차이다. */
export interface SimulationVerdict {
  /** 품목 판정의 대표 판정 상태 */
  status: DecisionStatus;
  medications: {
    medicationId: string;
    status: DecisionStatus;
    /** 적용한 규정 ID → 그 기준의 판정 상태 */
    rules: Record<string, DecisionStatus>;
  }[];
  /** 판정 엔진이 낸 추가 질문 ID */
  questions: string[];
}

export type SimulationOutcome =
  | {
      fixtureId: string;
      verdict: SimulationVerdict;
      result: AssessmentResult;
    }
  | { fixtureId: string; verdict: null; error: string };

/** 적재본 조회처럼 DB에 저장한 정밀도와 같은 문자열로 맞춘다(`Decimal.toString`). */
const decimalText = (value: string) => new Decimal(value).toString();

function toAssessmentRule(
  regulation: PolicyRegulation,
  policy: PolicySourceSet
): AssessmentRule {
  const sources = new Map(policy.sources.map((source) => [source.id, source]));
  return {
    id: regulation.id,
    type: regulation.ruleType,
    parameters: regulation.parameters,
    effectiveFrom: regulation.effectiveFrom,
    effectiveTo: regulation.effectiveTo ?? null,
    targetType: regulation.targetType,
    targetMedicationClass: regulation.targetMedicationClass,
    targetDestinationClass: regulation.targetDestinationClass,
    // 적재기는 성분을 WHO INN을 ID로 저장한다
    targetIngredientIds: inIngredientOrder(regulation.targetIngredients),
    evidence: inEvidenceOrder(regulation.evidence, (item) => item).map(
      ({ sourceId, locator }) => {
        // parsePolicyFiles가 출처 참조를 검증했다
        const source = sources.get(sourceId)!;
        return {
          locator,
          url: source.url,
          authority: source.authority,
          checkedOn: policy.reviewedOn,
        };
      }
    ),
    nextActions: regulation.nextActions ?? null,
  };
}

function toAssessmentMedication(
  medication: PolicyMedication,
  destination: string
): AssessmentMedicationData {
  const destinationClasses = medication.destinationClasses ?? null;
  return {
    medicationDataVersion: medication.itemCode,
    productName: medication.productName,
    imageUrl: medication.imageUrl ?? null,
    medicationClass: medication.medicationClass,
    maxDaily: medication.maxDaily
      ? {
          quantity: decimalText(medication.maxDaily.quantity),
          unit: medication.maxDaily.unit,
        }
      : null,
    destinationClasses,
    destinationClass: destinationClassFor(destinationClasses, destination),
    ingredients: medication.ingredients.map((ingredient) => ({
      ingredientId: ingredient.whoInn,
      whoInn: ingredient.whoInn,
      amount:
        ingredient.amount === null ? null : decimalText(ingredient.amount),
      amountUnit: ingredient.amountUnit,
      basisQuantity: decimalText(ingredient.basisQuantity),
      basisUnit: ingredient.basisUnit,
      percentage:
        ingredient.percentage == null
          ? null
          : decimalText(ingredient.percentage),
    })),
  };
}

/** 적재본 조회(`loadAssessments`)가 정책 버전에서 읽는 것과 같은 판정 입력을 정책 원본에서 만든다. */
export function policyAssessmentBatch(
  policy: PolicySourceSet,
  destination: string,
  policyCommitSha: string
): AssessmentBatch {
  return {
    policy: {
      policyVersion: policyCommitSha,
      policyCommitSha,
      reviewedOn: policy.reviewedOn,
      coverage: policy.coverage[destination] ?? {},
      // 적재본 조회와 같은 순서(규정 ID 순)로 읽는다. 규정 버전이 없으니 규정 ID로 대신한다.
      rules: inRegulationOrder(
        policy.regulations.filter(
          ({ countryCode, direction }) =>
            countryCode === destination && direction === "IMPORT"
        ),
        ({ id }) => ({ regulationId: id, versionId: id })
      ).map((regulation) => toAssessmentRule(regulation, policy)),
    },
    medications: new Map(
      policy.medications.map((medication) => [
        medication.itemCode,
        toAssessmentMedication(medication, destination),
      ])
    ),
  };
}

export function summarizeVerdict(result: AssessmentResult): SimulationVerdict {
  return {
    status: representativeStatus(result.medications.map((m) => m.status)),
    medications: result.medications.map(({ medicationId, status, rules }) => ({
      medicationId,
      status,
      rules: Object.fromEntries(rules.map((rule) => [rule.id, rule.status])),
    })),
    questions: result.questions.map(({ questionId }) => questionId),
  };
}

/** 검증한 정책 원본으로 대표 입력 하나를 판정한다. 정책 원본에 없는 품목이면 오류다. */
export function simulateAssessment(
  policy: PolicySourceSet,
  fixture: SimulationFixture,
  policyCommitSha: string
): SimulationOutcome {
  const { id, destination, medications, answers } = fixture;
  const batch = policyAssessmentBatch(policy, destination, policyCommitSha);
  const selection: AssessmentSelection[] = [];
  for (const input of medications) {
    const data = batch.medications.get(input.medicationId);
    if (!data) {
      return {
        fixtureId: id,
        verdict: null,
        error: `정책 원본에 없는 품목이다: ${input.medicationId}`,
      };
    }
    selection.push({ input, data: { ...data, ...batch.policy } });
  }
  const [first, ...rest] = selection;
  const result: AssessmentResult = {
    ...assessSelection([first!, ...rest], answers),
    scope: assessmentScope(destination),
  };
  return { fixtureId: id, verdict: summarizeVerdict(result), result };
}

export type SimulationReport =
  { ok: true; results: SimulationOutcome[] } | { ok: false; errors: string[] };

/**
 * 정책 원본 파일 묶음(`data/policies/` 기준 경로 → 내용)과 대표 입력으로 판정한다.
 * 정책 원본이 적재 검증을 통과하지 못하면 판정하지 않고 검증 오류를 돌려준다.
 * 형식이 틀린 대표 입력은 그 입력만 오류다.
 */
export function simulatePolicyFiles(
  files: ReadonlyMap<string, string>,
  fixtures: readonly unknown[],
  policyCommitSha = "policy-files"
): SimulationReport {
  let policy: PolicySourceSet;
  try {
    policy = parsePolicyFiles(files);
  } catch (error) {
    // parsePolicyFiles는 첫 줄 제목 뒤에 "<경로>: <까닭>"을 한 줄씩 담아 던진다
    const message = error instanceof Error ? error.message : String(error);
    const lines = message.split("\n").slice(1).filter(Boolean);
    return { ok: false, errors: lines.length ? lines : [message] };
  }
  return {
    ok: true,
    results: fixtures.map((raw, index) => {
      const parsed = simulationFixture.safeParse(raw);
      if (!parsed.success) {
        const id =
          raw && typeof raw === "object" && "id" in raw
            ? String(raw.id)
            : `#${index}`;
        return {
          fixtureId: id,
          verdict: null,
          error: `대표 입력 형식이 틀렸다: ${parsed.error.issues
            .map((issue) => `${issue.path.join(".")} ${issue.message}`)
            .join("; ")}`,
        };
      }
      return simulateAssessment(policy, parsed.data, policyCommitSha);
    }),
  };
}
