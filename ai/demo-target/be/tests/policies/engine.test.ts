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
  it("해당하는 규칙이 없으면 제한 없음", () => {
    expect(decide(makeInput(), policy([])).verdict).toBe(
      "NO_RESTRICTION_FOUND"
    );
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
      makeRule({ country: "SG" }),
      makeRule({ direction: "EXPORT" }),
    ];
    expect(decide(makeInput(), policy(rules)).results).toEqual([]);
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
