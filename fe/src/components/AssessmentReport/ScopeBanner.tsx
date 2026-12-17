import { useId, useState } from "react";
import type {
  AssessmentCoverage,
  AssessmentScope,
  CoverageArea,
} from "../../features/assessment/types";

// 칩의 영역·상태 이름은 GLOSSARY의 규제 영역·coverage 표기를 따른다. 판정 한계 문구는 BE가 준다.
const areaNames: Record<CoverageArea["area"], string> = {
  CUSTOMS: "세관",
  PHARMACEUTICAL: "의약품",
  CONTROLLED_SUBSTANCE: "통제 성분",
};

// 색만으로 구분하지 않도록 칩 글자에 상태 이름을 함께 쓴다.
const statusStyles: Record<
  CoverageArea["status"],
  { label: string; className: string }
> = {
  REVIEWED: { label: "검토함", className: "bg-mint text-teal" },
  PARTIAL: { label: "일부 검토", className: "bg-caution-bg text-caution" },
  UNSUPPORTED: { label: "검토 안 함", className: "bg-danger-bg text-danger" },
  STALE: { label: "최신 아님", className: "bg-soft text-secondary" },
};

const chipClassName =
  "inline-flex items-center gap-1 rounded-full border-0 px-2.5 py-1 text-xs/4 font-semibold";

type ScopeBannerProps = {
  /** 예전에 저장된 조회 기록에는 없을 수 있다. */
  scope?: AssessmentScope;
  /** 예전에 저장된 조회 기록에는 없을 수 있다. */
  coverage?: AssessmentCoverage;
  inheritText?: boolean;
};

/**
 * 결과 제목 바로 아래의 적용 범위·판정 한계 배너(#286, 프로토타입 변형 A).
 * 적용 범위 문장과 제외 범위 문장, 그 아래 영역별 coverage 칩을 두고, 판정 한계가 있는 칩을 누르면
 * BE가 준 판정 한계 문구를 칩 아래에 펼친다.
 */
function ScopeBanner({
  scope,
  coverage,
  inheritText = false,
}: ScopeBannerProps) {
  const headingId = useId();
  const limitationId = useId();
  const [openArea, setOpenArea] = useState<CoverageArea["area"] | null>(null);
  const opened = coverage?.areas.find(
    ({ area, limitation }) => area === openArea && limitation
  );

  return (
    <section
      aria-labelledby={headingId}
      className={`rounded-2xl border border-solid border-caution bg-caution-bg/60 px-4 py-3 ${inheritText ? "" : "text-sm/[1.7] text-ink"}`}
    >
      <h3 id={headingId} className="sr-only">
        적용 범위와 판정 한계
      </h3>
      {scope && (
        <>
          <p className="m-0">
            <strong className="font-semibold">이 판정이 다루는 범위</strong>:{" "}
            {scope.included.join(" · ")}
          </p>
          <p className={inheritText ? "m-0" : "m-0 text-secondary"}>
            {scope.excluded}
          </p>
        </>
      )}
      {coverage && (
        <>
          <ul
            aria-label="영역별 판정 한계"
            className="m-0 mt-2 flex list-none flex-wrap gap-2 p-0"
          >
            {coverage.areas.map(({ area, status, limitation }) => {
              const { label, className } = statusStyles[status];
              const text = `${areaNames[area]}: ${label}`;
              return (
                <li key={area}>
                  {limitation ? (
                    <button
                      type="button"
                      aria-expanded={openArea === area}
                      aria-controls={limitationId}
                      className={`${chipClassName} cursor-pointer ${className}`}
                      onClick={() =>
                        setOpenArea((current) =>
                          current === area ? null : area
                        )
                      }
                    >
                      {text}
                      <span aria-hidden="true">
                        {openArea === area ? "▴" : "▾"}
                      </span>
                    </button>
                  ) : (
                    <span className={`${chipClassName} ${className}`}>
                      {text}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          <p
            id={limitationId}
            aria-live="polite"
            className={`m-0 mt-2 empty:hidden ${inheritText ? "" : "text-secondary"}`}
          >
            {opened?.limitation}
          </p>
        </>
      )}
      {(!scope || !coverage) && (
        <p className="m-0 mt-1 text-xs/normal text-muted">
          이 기록을 저장할 때는 적용 범위나 판정 한계를 함께 저장하지 않았어요.
          재조회하면 지금 기준으로 확인할 수 있어요.
        </p>
      )}
    </section>
  );
}

export default ScopeBanner;
