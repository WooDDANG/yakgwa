/**
 * coverage(GLOSSARY): 정책 버전이 목적지 나라의 규제 영역을 어디까지 검토했는지.
 * 정책 원본 `release.json`에 나라·영역별로 적고, 판정 결과에 판정 한계로 담는다.
 */

/** 규제 영역: 세관, 의약품, 통제 성분 */
export const regulatoryAreas = [
  "CUSTOMS",
  "PHARMACEUTICAL",
  "CONTROLLED_SUBSTANCE",
] as const;
export type RegulatoryArea = (typeof regulatoryAreas)[number];

/**
 * 영역의 검토 상태. `REVIEWED`만 그 영역을 검토했다는 뜻이고, 나머지는 판정 한계다.
 * - `PARTIAL`: 일부만 검토했다.
 * - `UNSUPPORTED`: 검토하지 않았다. 정책 원본에 적지 않은 나라·영역도 이 상태로 본다.
 * - `STALE`: 검토했지만 최신이 아닐 수 있다.
 */
export const coverageStatuses = [
  "REVIEWED",
  "PARTIAL",
  "UNSUPPORTED",
  "STALE",
] as const;
export type CoverageStatus = (typeof coverageStatuses)[number];

/** 한 나라의 영역별 coverage */
export type CountryCoverage = Record<RegulatoryArea, CoverageStatus>;

/** 판정 결과에 담는 목적지 영역 하나의 coverage와 판정 한계 */
export interface AreaCoverage {
  area: RegulatoryArea;
  status: CoverageStatus;
  /** 판정 한계 문구. `REVIEWED`이면 null이다. */
  limitation: string | null;
}

/** 판정 결과의 목적지 coverage */
export interface AssessmentCoverage {
  /** 모든 영역이 `REVIEWED`일 때만 true다. false이면 제한 미발견도 전체 허용이 아니다. */
  complete: boolean;
  areas: AreaCoverage[];
}
