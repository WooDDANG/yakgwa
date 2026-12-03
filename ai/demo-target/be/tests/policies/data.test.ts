/** 규칙 데이터(data/policies)가 엔진과 맞는지: 모든 조건 유형을 처리할 수 있고 값·날짜 형식이 맞다. */
import { describe, expect, it } from "vitest";
import jp from "../../../data/policies/jp.json" with { type: "json" };
import conditions from "../../src/policies/conditions.json" with { type: "json" };
import { VERDICT_ORDER } from "../../src/policies/engine.ts";
import { HANDLERS } from "../../src/policies/registry.ts";
import type { Policy } from "../../src/policies/types.ts";

interface ConditionSpec {
  module: string;
  value: string;
  units: string[];
}

const SPECS = conditions.conditions as Record<string, ConditionSpec>;
const POLICIES: [string, Policy][] = [["jp", jp as unknown as Policy]];
const DATE = /^\d{4}-\d{2}-\d{2}$/;

describe.each(POLICIES)("%s 규칙 데이터", (_name, policy) => {
  it("rule_id가 겹치지 않는다", () => {
    const ids = policy.rules.map((rule) => rule.rule_id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("모든 규칙의 조건 유형을 엔진이 처리한다", () => {
    for (const rule of policy.rules) {
      expect(Object.keys(HANDLERS), rule.rule_id).toContain(
        rule.condition_type
      );
    }
  });

  it("판정이 정해진 값 중 하나다", () => {
    for (const rule of policy.rules) {
      expect(VERDICT_ORDER, rule.rule_id).toContain(rule.verdict_if_triggered);
    }
  });

  it("시행일 형식과 순서가 맞다", () => {
    for (const rule of policy.rules) {
      for (const date of [rule.effective_from, rule.effective_until]) {
        if (date !== null) expect(date, rule.rule_id).toMatch(DATE);
      }
      if (rule.effective_from !== null && rule.effective_until !== null) {
        expect(rule.effective_from <= rule.effective_until, rule.rule_id).toBe(
          true
        );
      }
    }
  });

  it("숫자 기준 조건은 값이 숫자이고 단위가 정해진 것 중 하나다", () => {
    for (const rule of policy.rules) {
      const spec = SPECS[rule.condition_type];
      if (spec?.value === "number") {
        expect(typeof rule.value, rule.rule_id).toBe("number");
        expect(spec.units, rule.rule_id).toContain(rule.unit);
      }
    }
  });
});

describe("조건 유형 목록", () => {
  it("conditions.json과 registry.ts가 같은 조건 유형을 가진다", () => {
    expect(Object.keys(HANDLERS).sort()).toEqual(Object.keys(SPECS).sort());
  });
});
