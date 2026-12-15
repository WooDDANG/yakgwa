import { toAssessmentRule, type RuleView } from "./assessment-input.js";
import type {
  AssessmentBatch,
  AssessmentMedicationData,
  AssessmentRule,
} from "./assessment.js";
import { contentSha256 } from "./canonical-json.js";
import type { CountryCoverage } from "./coverage.js";
import { destinationClassFor } from "./destination-class.js";
import type { IngredientClassificationList } from "./ingredient-classification.js";
import {
  compareCodeUnits,
  inEvidenceOrder,
  inIngredientOrder,
  inRegulationOrder,
  type NextActions,
} from "./regulation.js";

export interface CurrentRegulation {
  regulationId: string;
  countryCode: string;
  direction: "IMPORT" | "EXPORT";
  targetType: AssessmentRule["targetType"];
  targetMedicationClass: AssessmentRule["targetMedicationClass"];
  targetDestinationClass: AssessmentRule["targetDestinationClass"];
  ingredientGroupName: string | null;
  /** 성분군을 가리키면 스냅샷에서 그 성분군의 성분으로 채운다. */
  targetIngredientIds: string[];
  ruleType: string;
  parameters: unknown;
  nextActions: NextActions;
  evidence: (Omit<RuleView["evidence"][number], "url" | "authority"> & {
    /** 근거 원문 스냅샷의 해시 */
    sourceSha256: string;
  })[];
}

/** 목적지 분류(`destinationClass`)는 판정 목적지가 정해져야 알 수 있어 담지 않는다. */
export type CurrentMedicationData = Omit<
  AssessmentMedicationData,
  "destinationClass"
>;

export interface CurrentPolicyRows {
  /** 표시용 검토일. 판정과 상태 해시에 영향을 주지 않는다. */
  reviewedOn: string;
  countries: {
    countryCode: string;
    coverage: Partial<CountryCoverage>;
    classifications: IngredientClassificationList | null;
    ingredientLinks: unknown;
  }[];
  groups: { name: string; ingredients: string[] }[];
  regulations: CurrentRegulation[];
  sources: { id: string; authority: string; url: string }[];
  medications: { medicationId: string; data: CurrentMedicationData }[];
}

export type CurrentPolicySnapshot = CurrentPolicyRows & {
  /** 판정과 승인에 영향을 주는 내용의 해시. 버전 번호가 아니다. */
  stateHash: string;
};

const byKey = <T>(items: readonly T[], key: (item: T) => string) =>
  [...items].sort((a, b) => compareCodeUnits(key(a), key(b)));

/** 품목의 판정 입력에서 행 ID와 표시용 값을 뺀다. */
function judgedFields(data: CurrentMedicationData) {
  const display: string[] = [
    "medicationDataVersion",
    "productName",
    "imageUrl",
  ] satisfies (keyof CurrentMedicationData)[];
  return Object.fromEntries(
    Object.entries(data).filter(([key]) => !display.includes(key))
  );
}

/** DB에서 읽은 행을 안정 ID 순서로 정리하고 상태 해시를 붙인다. */
export function toCurrentPolicySnapshot(
  rows: CurrentPolicyRows
): CurrentPolicySnapshot {
  const groups = byKey(rows.groups, (group) => group.name).map((group) => ({
    name: group.name,
    ingredients: inIngredientOrder(group.ingredients),
  }));
  const members = new Map(groups.map((g) => [g.name, g.ingredients]));
  const regulations = inRegulationOrder(rows.regulations, (item) => ({
    regulationId: item.regulationId,
    versionId: item.regulationId,
  })).map((regulation) => {
    const { ingredientGroupName: name } = regulation;
    const ingredients =
      name === null ? regulation.targetIngredientIds : members.get(name);
    if (!ingredients) {
      throw new Error(`${regulation.regulationId}: 성분군 ${name}이 없음`);
    }
    return {
      ...regulation,
      targetIngredientIds: inIngredientOrder(ingredients),
      evidence: inEvidenceOrder(regulation.evidence, (item) => item),
    };
  });
  const content = {
    countries: byKey(rows.countries, (c) => c.countryCode),
    groups,
    regulations,
    sources: byKey(rows.sources, (source) => source.id),
    medications: byKey(rows.medications, (m) => m.medicationId),
  };
  return {
    ...content,
    reviewedOn: rows.reviewedOn,
    stateHash: contentSha256({
      ...content,
      medications: content.medications.map(({ medicationId, data }) => ({
        medicationId,
        ...judgedFields(data),
      })),
    }),
  };
}

/** 현재 정책 스냅샷에서 판정 입력을 만든다. 날짜로 규정을 고르지 않고, 정책 버전 자리에는 상태 해시를 둔다. */
export function currentAssessmentBatch(
  snapshot: CurrentPolicySnapshot,
  destination: string
): AssessmentBatch {
  const country = snapshot.countries.find((c) => c.countryCode === destination);
  const sources = new Map(
    snapshot.sources.map((source) => [source.id, source])
  );
  return {
    policy: {
      policyVersion: snapshot.stateHash,
      policyCommitSha: snapshot.stateHash,
      reviewedOn: snapshot.reviewedOn,
      coverage: country?.coverage ?? {},
      ingredientClassificationList: country?.classifications ?? null,
      rules: snapshot.regulations
        .filter(
          (r) => r.countryCode === destination && r.direction === "IMPORT"
        )
        .map((regulation) =>
          toAssessmentRule(
            {
              ...regulation,
              id: regulation.regulationId,
              // 스냅샷을 만들 때 근거의 출처가 있는지 확인했다
              evidence: regulation.evidence.map((item) => ({
                ...item,
                ...sources.get(item.sourceId)!,
              })),
            },
            snapshot.reviewedOn
          )
        ),
    },
    medications: new Map(
      snapshot.medications.map(({ medicationId, data }) => [
        medicationId.toLowerCase(),
        {
          ...data,
          destinationClass: destinationClassFor(
            data.destinationClasses,
            destination
          ),
        },
      ])
    ),
  };
}
