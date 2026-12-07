import {
  regulatoryAreas,
  type AssessmentCoverage,
  type CountryCoverage,
  type CoverageStatus,
  type RegulatoryArea,
} from "../entity/coverage.js";

const areaNames: Record<RegulatoryArea, string> = {
  CUSTOMS: "세관",
  PHARMACEUTICAL: "의약품",
  CONTROLLED_SUBSTANCE: "통제 성분",
};

/** 영역 이름을 받아 판정 한계 문구를 만든다. `REVIEWED`는 판정 한계가 아니다. */
const limitations: Record<
  Exclude<CoverageStatus, "REVIEWED">,
  (area: string) => string
> = {
  PARTIAL: (area) =>
    `${area} 규정은 일부만 검토했습니다. 이 영역에서 제한을 찾지 못했어도 반입이 허용된다는 뜻은 아닙니다.`,
  UNSUPPORTED: (area) =>
    `${area} 규정은 검토하지 않았습니다. 이 영역의 제한은 판정에 반영되지 않았습니다.`,
  STALE: (area) =>
    `${area} 규정의 검토가 최신이 아닐 수 있습니다. 최신 공식 안내를 확인하세요.`,
};

/**
 * 판정 목적지의 영역별 coverage를 판정 한계와 함께 돌려준다.
 * 정책 버전에 적지 않은 영역은 검토하지 않은 것(UNSUPPORTED)으로 본다.
 */
export function assessCoverage(
  coverage: Partial<CountryCoverage> = {}
): AssessmentCoverage {
  const areas = regulatoryAreas.map((area) => {
    const status = coverage[area] ?? "UNSUPPORTED";
    return {
      area,
      status,
      limitation:
        status === "REVIEWED" ? null : limitations[status](areaNames[area]),
    };
  });
  return {
    complete: areas.every(({ status }) => status === "REVIEWED"),
    areas,
  };
}
