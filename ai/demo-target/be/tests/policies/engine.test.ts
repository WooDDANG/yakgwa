import { describe, expect, it } from "vitest";
import { canonicalInn, decide } from "../../src/policies/engine.ts";
import type { Policy, PolicyRule } from "../../src/policies/types.ts";
import { makeInput, makeRule } from "./_helpers.ts";

function policy(
  rules: PolicyRule[],
  aliases: Record<string, string[]> = {}
): Policy {
  return { release: "test", ingredient_aliases: aliases, rules };
}

describe("decide", () => {
  it("다루는 나라·방향인데 해당하는 규칙이 없으면 제한 없음", () => {
    const other = [makeRule({ ingredient_inn: "other" })];
    expect(decide(makeInput(), policy(other)).verdict).toBe(
      "NO_RESTRICTION_FOUND"
    );
  });

  it("정책이 다루지 않는 나라·방향은 UNKNOWN(제한 미발견이 아니다)", () => {
    const rules = [makeRule({ ingredient_inn: "other" })]; // 일본 반입만 다룬다
    expect(decide(makeInput({ country: "US" }), policy(rules)).verdict).toBe(
      "UNKNOWN"
    );
    const exported = decide(makeInput({ direction: "EXPORT" }), policy(rules));
    expect(exported.verdict).toBe("UNKNOWN");
    expect(exported.results[0]?.reason).toContain("다루지 않는다");
    expect(decide(makeInput(), policy([])).verdict).toBe("UNKNOWN");
  });

  it("걸린 규칙 중 가장 엄격한 판정을 고른다", () => {
    const rules = [
      makeRule({ rule_id: "A", condition_type: "PERMIT_REQUIRED" }),
      makeRule({
        rule_id: "B",
        condition_type: "PROHIBITED",
        verdict_if_triggered: "PROHIBITED",
      }),
    ];
    const decision = decide(makeInput(), policy(rules));
    expect(decision.verdict).toBe("PROHIBITED");
    expect(decision.results.map((r) => r.ruleId)).toEqual(["A", "B"]);
  });

  it("엔진이 모르는 조건 유형은 UNKNOWN(판단 보류)", () => {
    const decision = decide(
      makeInput(),
      policy([makeRule({ condition_type: "NEW_KIND" })])
    );
    expect(decision.verdict).toBe("UNKNOWN");
    expect(decision.results[0]?.reason).toContain("NEW_KIND");
  });

  it("여행일에 유효한 규칙만 쓴다", () => {
    const rules = [
      makeRule({ rule_id: "LATER", effective_from: "2027-01-01" }),
      makeRule({ rule_id: "ENDED", effective_until: "2026-12-19" }),
      makeRule({
        rule_id: "NOW",
        effective_from: "2026-12-20",
        effective_until: "2026-12-20",
      }),
    ];
    const decision = decide(makeInput(), policy(rules));
    expect(decision.results.map((r) => r.ruleId)).toEqual(["NOW"]);
  });

  it('ingredient_inn이 "*"인 규칙은 모든 성분에 적용된다', () => {
    const decision = decide(
      makeInput({ ingredientInn: "other" }),
      policy([makeRule({ ingredient_inn: "*" })])
    );
    expect(decision.verdict).toBe("APPROVAL_REQUIRED");
  });

  it("다른 나라나 방향의 규칙은 쓰지 않는다", () => {
    const rules = [
      makeRule({ rule_id: "JP-OTHER", ingredient_inn: "other" }), // 일본 반입을 다룬다
      makeRule({ rule_id: "SG", country: "SG" }),
      makeRule({ rule_id: "JP-EXPORT", direction: "EXPORT" }),
    ];
    const decision = decide(makeInput(), policy(rules));
    expect(decision.results).toEqual([]);
    expect(decision.verdict).toBe("NO_RESTRICTION_FOUND");
  });

  it("별칭을 기준 성분명으로 바꿔 규칙을 찾는다", () => {
    const aliases = { amfetamine: ["amphetamine"] };
    const rules = [
      makeRule({
        ingredient_inn: "amfetamine",
        condition_type: "PROHIBITED",
        verdict_if_triggered: "PROHIBITED",
      }),
    ];
    expect(
      decide(
        makeInput({ ingredientInn: "Amphetamine" }),
        policy(rules, aliases)
      ).verdict
    ).toBe("PROHIBITED");
    expect(canonicalInn(" Amphetamine ", aliases)).toBe("amfetamine");
  });
});
