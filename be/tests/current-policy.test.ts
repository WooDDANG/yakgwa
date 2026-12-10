import { describe, expect, test } from "vitest";
import {
  toCurrentPolicySnapshot,
  type CurrentPolicyRows,
} from "../src/entity/current-policy.js";

const rows = (): CurrentPolicyRows => ({
  reviewedOn: "2026-01-01",
  countries: [
    {
      countryCode: "JP",
      coverage: { CUSTOMS: "REVIEWED" },
      classifications: null,
      ingredientLinks: null,
    },
  ],
  groups: [{ name: "g", ingredients: ["b", "a"] }],
  regulations: ["r1", "r2"].map((regulationId) => ({
    regulationId,
    countryCode: "JP",
    direction: "IMPORT",
    targetType: "INGREDIENTS",
    targetMedicationClass: null,
    targetDestinationClass: null,
    ingredientGroupName: "g",
    targetIngredientIds: [],
    ruleType: "prohibited",
    parameters: { y: 1, x: 2 },
    nextActions: null,
    evidence: [
      { sourceId: "s", locator: "l", sourceSha256: "hash", quote: "q" },
    ],
  })),
  sources: [{ id: "s", authority: "a", url: "u" }],
  medications: [],
});

const hash = (change: (value: CurrentPolicyRows) => void = () => {}) => {
  const value = rows();
  change(value);
  return toCurrentPolicySnapshot(value).stateHash;
};

describe("현재 정책 상태 해시", () => {
  test("행 순서·키 순서·검토일은 해시를 바꾸지 않는다", () => {
    expect(
      hash((value) => {
        value.reviewedOn = "2030-12-31";
        value.regulations.reverse();
        value.regulations[0]!.parameters = { x: 2, y: 1 };
        value.groups[0]!.ingredients.reverse();
      })
    ).toBe(hash());
  });

  test("판정에 쓰는 값·성분군·근거 원문 해시·커버리지는 해시를 바꾼다", () => {
    const base = hash();
    for (const change of [
      (v: CurrentPolicyRows) => (v.regulations[0]!.parameters = { x: 3 }),
      (v: CurrentPolicyRows) => v.groups[0]!.ingredients.push("c"),
      (v: CurrentPolicyRows) =>
        (v.regulations[0]!.evidence[0]!.sourceSha256 = "other"),
      (v: CurrentPolicyRows) => (v.countries[0]!.coverage = {}),
    ])
      expect(hash(change)).not.toBe(base);
  });

  test("성분군을 가리키는 기준은 그 성분군의 성분을 대상으로 한다", () => {
    const snapshot = toCurrentPolicySnapshot(rows());
    expect(snapshot.regulations[0]!.targetIngredientIds).toEqual(["a", "b"]);
  });

  test("없는 성분군을 가리키면 거절한다", () => {
    expect(() => hash((value) => (value.groups = []))).toThrow("g");
  });
});
