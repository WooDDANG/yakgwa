/** 조건 처리기들이 함께 쓰는 도우미(모두 순수 함수). */
import type { PolicyRule, RuleResult } from "../types.ts";

/** 조건에 걸렸으면 규칙의 판정, 걸리지 않았으면 제한 없음 */
export function outcome(
  rule: PolicyRule,
  triggered: boolean,
  reason: string
): RuleResult {
  return {
    ruleId: rule.rule_id,
    conditionType: rule.condition_type,
    triggered,
    verdict: triggered ? rule.verdict_if_triggered : "NO_RESTRICTION_FOUND",
    reason,
  };
}

/** 입력이나 규칙 값이 모자라 판단할 수 없음(보수적으로 UNKNOWN에 걸린 것으로 본다) */
export function unknown(rule: PolicyRule, reason: string): RuleResult {
  return {
    ruleId: rule.rule_id,
    conditionType: rule.condition_type,
    triggered: true,
    verdict: "UNKNOWN",
    reason,
  };
}

/** 규칙 값을 숫자로 읽는다(숫자가 아니면 null) */
export function numberValue(rule: PolicyRule): number | null {
  const value =
    typeof rule.value === "string" ? Number(rule.value) : rule.value;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

const MILLIGRAMS: Record<string, number> = {
  mg: 1,
  g: 1000,
  ug: 0.001,
  mcg: 0.001,
};

/** 질량을 mg로 바꾼다(질량 단위가 아니면 null) */
export function toMilligrams(value: number, unit: string): number | null {
  const factor = MILLIGRAMS[unit.toLowerCase()];
  return factor === undefined ? null : value * factor;
}

/** 두 날짜(YYYY-MM-DD) 사이의 일수(to - from) */
export function daysBetween(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  return Math.round((end - start) / 86_400_000);
}

/** 날짜(YYYY-MM-DD)에 개월 수를 더한다. 그 달에 같은 날이 없으면 말일로 맞춘다(1월 31일 + 1개월 = 2월 말일). */
export function addMonths(date: string, months: number): string {
  const [year, month, day] = date.split("-").map(Number);
  const first = new Date(Date.UTC(year, month - 1 + months, 1));
  const lastDay = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)
  ).getUTCDate();
  first.setUTCDate(Math.min(day, lastDay));
  return first.toISOString().slice(0, 10);
}
