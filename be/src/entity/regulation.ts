import type { DecisionStatus } from "./decision-status.js";

/** 기준이 판정 상태별로 정한 다음 행동. 정하지 않았으면 null이다. */
export type NextActions = Partial<Record<DecisionStatus, string>> | null;

type CalendarDate = string | Date;

function calendarDate(value: CalendarDate) {
  return typeof value === "string" ? value : value.toISOString().slice(0, 10);
}

export function isRegulationEffective(
  {
    effectiveFrom,
    effectiveTo,
  }: { effectiveFrom?: CalendarDate; effectiveTo?: CalendarDate | null },
  on: CalendarDate
) {
  const date = calendarDate(on);
  return (
    (!effectiveFrom || calendarDate(effectiveFrom) <= date) &&
    (!effectiveTo || calendarDate(effectiveTo) >= date)
  );
}
