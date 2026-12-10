import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type {
  AssessmentMedicationData,
  AssessmentPolicy,
  AssessmentRule,
} from "../src/entity/assessment.js";
import {
  assessGolden,
  project,
  projectCommon,
  type GoldenRequest,
} from "./support/golden-judgement.js";

/**
 * 판정 엔진 리팩토링(#493) 전의 판정을 고정하는 golden 회귀 시험(#494).
 * 정책 원본이 바뀌어도 흔들리지 않게 기준 커밋의 판정 입력을 얼려 둔 `policy-batch.json`으로 판정한다.
 * 독립 정답이 아니라 현행 동작의 기록이다. 갱신 방법은 docs/architecture/refactoring-baseline.md를 따른다.
 */
function fixture<T>(name: string): T {
  const url = new URL(`./fixtures/golden-judgement/${name}`, import.meta.url);
  return JSON.parse(readFileSync(url, "utf8")) as T;
}

const { policy, medications } = fixture<{
  policy: AssessmentPolicy;
  medications: Record<string, AssessmentMedicationData>;
}>("policy-batch.json");

const { common, cases } = fixture<{
  common: ReturnType<typeof projectCommon>;
  cases: (GoldenRequest & {
    id: string;
    intent: string;
    expected: ReturnType<typeof project>;
  })[];
}>("current-behavior.json");

function caseById(id: string) {
  const found = cases.find((item) => item.id === id);
  if (!found) throw new Error(`golden 사례가 없다: ${id}`);
  return found;
}

describe("현행 판정 golden", () => {
  test.each(cases)("$id: $intent", (item) => {
    const result = assessGolden(policy, medications, item);

    expect(project(result)).toEqual(item.expected);
    expect(projectCommon(result)).toEqual(common);
    const unpinned = ["nextActions", "effectiveFrom", "effectiveTo"];
    // 기준의 유형·대상·파라미터·근거는 정책에 적힌 그대로다. 시행일·종료일은 변경 후보라 비교하지 않는다.
    for (const medication of result.medications)
      for (const rule of medication.rules) {
        const source = policy.rules.find(({ id }) => id === rule.id)!;
        const kept = Object.fromEntries(
          Object.entries(source).filter(([key]) => !unpinned.includes(key))
        );
        expect(rule).toMatchObject(kept);
      }
    // 근거: 필요 절차·참고 출처의 근거도 정책에 적힌 그대로다.
    const evidenceOf = new Map(
      policy.rules.map((rule) => [rule.id, rule.evidence])
    );
    for (const medication of result.medications)
      for (const { basis } of medication.requiredProcedures)
        for (const { ruleId, evidence } of basis)
          expect(evidence).toEqual(evidenceOf.get(ruleId));
    const used = result.medications.flatMap(({ rules }) =>
      rules.flatMap(({ evidence }) => evidence)
    );
    expect(result.referenceSources).toEqual([
      ...new Map(used.map((item) => [JSON.stringify(item), item])).values(),
    ]);
  });

  test("정책의 모든 기준이 한 번 이상 적용된다", () => {
    const applied = new Set(
      cases.flatMap(({ expected }) =>
        expected.medications.flatMap(({ rules }) => rules.map(({ id }) => id))
      )
    );
    expect(policy.rules.filter(({ id }) => !applied.has(id))).toEqual([]);
  });
});

describe("의도적 변경 후보", () => {
  const candidates = fixture<{
    responsePins: {
      case: string;
      current: Record<
        "policyVersion" | "policyCommitSha" | "reviewedOn",
        string
      > & { evidenceCheckedOn: string };
    };
    effectiveDateFilter: {
      case: string;
      ruleId: string;
      variants: {
        id: string;
        rule: Partial<AssessmentRule>;
        currentStatus: string;
        currentlyApplied: boolean;
      }[];
    };
  }>("change-candidates.json");

  test("응답이 정책 버전·커밋·검토일을 담는다", () => {
    const { case: id, current } = candidates.responsePins;
    const result = assessGolden(policy, medications, caseById(id));
    const { evidenceCheckedOn, ...pins } = current;

    expect(result).toMatchObject(pins);
    for (const { checkedOn } of result.referenceSources)
      expect(checkedOn).toBe(evidenceCheckedOn);
  });

  const { case: id, ruleId, variants } = candidates.effectiveDateFilter;
  test.each(variants)("시행일·종료일은 판정에 영향이 없다: $id", (variant) => {
    const changed = {
      ...policy,
      rules: policy.rules.map((rule) =>
        rule.id === ruleId ? { ...rule, ...variant.rule } : rule
      ),
    };
    const [medication] = assessGolden(
      changed,
      medications,
      caseById(id)
    ).medications;

    expect(medication!.status).toBe(variant.currentStatus);
    expect(medication!.rules.some((rule) => rule.id === ruleId)).toBe(
      variant.currentlyApplied
    );
  });
});
