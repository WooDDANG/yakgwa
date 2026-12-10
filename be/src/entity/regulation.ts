import type { DecisionStatus } from "./decision-status.js";

/** 기준이 판정 상태별로 정한 다음 행동. 정하지 않았으면 null이다. */
export type NextActions = Partial<Record<DecisionStatus, string>> | null;

type CalendarDate = string | Date;

/** 정책 버전의 검토일과 그 버전에 묶인 입국 규정의 목적지·시행 기간. */
export interface DestinationRegulations {
  reviewedOn: string;
  regulations: {
    countryCode: string;
    effectiveFrom: string;
    effectiveTo: string | null;
  }[];
}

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

/** 문자열을 UTF-16 코드 단위로 비교한다. DB 정렬 규칙(collation)이나 로캘에 따라 달라지지 않는다. */
export function compareCodeUnits(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sortedBy<T>(
  items: readonly T[],
  key: (item: T) => readonly [string, string]
): T[] {
  return items
    .map((item) => ({ item, key: key(item) }))
    .sort(
      (a, b) =>
        compareCodeUnits(a.key[0], b.key[0]) ||
        compareCodeUnits(a.key[1], b.key[1])
    )
    .map(({ item }) => item);
}

/**
 * 판정 엔진이 기준을 읽는 순서로 늘어놓는다(#333). 규정 ID 순이고, 규정 ID가 같으면 규정 버전 순이다.
 *
 * 판정 상태가 같은 기준이 둘 이상이면 먼저 읽은 기준의 다음 행동을 품목의 대표 다음 행동으로 쓴다.
 * 그래서 이 순서가 적재 때 정해지는 규정 버전 ID(UUID)에 기대면 같은 정책 커밋을 다시 적재했을 때
 * 다음 행동이 달라질 수 있다. 적재본 조회(`repositories/mysql.ts`)와 격리 판정 실행
 * (`policy-simulation.ts`)이 모두 이 순서를 쓴다. 격리 판정 실행은 규정 버전이 없으므로 규정 ID를
 * 버전 자리에도 넣는다.
 */
export function inRegulationOrder<T>(
  items: readonly T[],
  key: (item: T) => { regulationId: string; versionId: string }
): T[] {
  return sortedBy(items, (item) => {
    const { regulationId, versionId } = key(item);
    return [regulationId, versionId];
  });
}

/** 기준의 대상 성분 ID를 정해진 순서(ID 순)로 늘어놓는다. 적재본은 정책 원본에 적은 순서를 기억하지 않는다. */
export function inIngredientOrder(ingredientIds: readonly string[]): string[] {
  return sortedBy(ingredientIds, (id) => [id, ""]);
}

/**
 * 기준의 공식 근거를 정해진 순서로 늘어놓는다. 출처 ID 순이고, 같으면 위치 순이다.
 * 적재본은 근거를 정책 원본에 적은 순서로 기억하지 않으므로 두 판정 경로가 이 순서로 맞춘다.
 */
export function inEvidenceOrder<T>(
  items: readonly T[],
  key: (item: T) => { sourceId: string; locator: string }
): T[] {
  return sortedBy(items, (item) => {
    const { sourceId, locator } = key(item);
    return [sourceId, locator];
  });
}
