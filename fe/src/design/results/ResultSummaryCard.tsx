import type { ReactNode } from "react";
import DesignPattern from "../components/DesignPattern";
import type { DemoMedication, TripMedication } from "../model/types";
import { resultDetailsOf } from "./resultDetails";
import { statusPresentation } from "./statusPresentation";

function SummaryLine({
  label,
  children,
  className = "",
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`grid grid-cols-[64px_minmax(0,1fr)] gap-2 border-0 border-t border-solid border-pass-line/65 px-8 py-3 mobile:grid-cols-[50px_minmax(0,1fr)] mobile:px-3 mobile:py-1.5 ${className}`}
    >
      <dt className="text-[11px]/5 font-semibold tracking-wider">{label}</dt>
      <dd className="m-0 min-w-0 text-xs/5 text-pass-ink break-keep mobile:leading-[18px]">
        {children}
      </dd>
    </div>
  );
}

export default function ResultSummaryCard({
  medication,
  item,
  onMedicationOpen,
  onAssessmentOpen,
}: {
  medication: DemoMedication;
  item: TripMedication;
  onMedicationOpen: () => void;
  onAssessmentOpen: () => void;
}) {
  const presentation = statusPresentation[medication.status];
  const details = resultDetailsOf(medication);
  const clear = medication.status === "NO_RESTRICTION_FOUND";
  const facts = [
    ["판정", medication.displayLabel],
    ["소지 개수", item.quantity ? item.quantity + medication.unit : "미입력"],
  ];
  const actionClassName =
    "min-h-8 flex-1 border-0 bg-transparent px-2 py-1.5 text-[10px]/4 font-medium tracking-wider text-pass-ink focus-visible:outline-2 focus-visible:outline-pass-blue mobile:min-h-11 mobile:text-xs";
  return (
    <section
      aria-label={medication.name + " 판정 요약"}
      className="flex min-h-[304px] min-w-0 flex-col overflow-hidden rounded-[16px] border border-solid border-pass-card-line bg-pass-panel"
    >
      <h2
        className={`relative isolate m-0 overflow-hidden px-4 py-2 text-center font-display text-base/5 font-bold tracking-wide ${presentation.heading}`}
      >
        <DesignPattern tone={presentation.patternTone} />
        {medication.displayLabel}
      </h2>
      <dl
        className={`m-0 grid grid-cols-3 text-[11px]/5 mobile:grid-cols-[1.35fr_1fr] ${clear ? "text-pass-quiet" : presentation.text}`}
      >
        {facts.map(([label, value], index) => (
          <div
            key={label}
            className={
              index
                ? "flex flex-wrap items-center justify-center gap-x-2 border-0 border-l border-solid border-pass-line/65 px-2 py-3 mobile:gap-x-1 mobile:py-2"
                : "col-span-2 grid grid-cols-[64px_minmax(0,1fr)] items-center gap-2 py-3 pr-3 pl-8 mobile:col-span-1 mobile:grid-cols-[50px_minmax(0,1fr)] mobile:py-2 mobile:pr-2 mobile:pl-3"
            }
          >
            <dt className="font-semibold tracking-wider">{label}</dt>
            <dd
              className={`m-0 min-w-0 break-keep ${clear ? "text-pass-quiet" : "text-pass-ink"}`}
            >
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <dl className="m-0 flex-1">
        {details.prohibitedReasons.length > 0 && (
          <SummaryLine
            label="금지 사유"
            className="bg-pass-prohibited text-pass-deep-coral"
          >
            {details.prohibitedReasons
              .map((reason) => reason.description)
              .join(" ")}
          </SummaryLine>
        )}
        {details.reviewReasons.length > 0 && (
          <SummaryLine
            label="확인 필요"
            className="bg-pass-review text-pass-title"
          >
            {details.reviewReasons.map((reason) => reason.title).join(", ")}
          </SummaryLine>
        )}
        {details.otherReasons.length > 0 && (
          <SummaryLine label="판정 사유" className="text-pass-quiet">
            {medication.reason}
          </SummaryLine>
        )}
        <SummaryLine label="행동 추천" className="text-pass-quiet">
          {medication.nextAction}
        </SummaryLine>
        <SummaryLine label="필요 절차" className="text-pass-quiet">
          {details.documents}
        </SummaryLine>
      </dl>
      <div className="flex border-0 border-t border-solid border-pass-line/65 bg-pass-clear px-2">
        <button
          type="button"
          onClick={onMedicationOpen}
          data-hover="none"
          className={actionClassName}
          aria-label={medication.name + " 약품 정보 상세보기"}
        >
          약품 정보 상세보기 →
        </button>
        <span aria-hidden="true" className="my-2 w-px bg-pass-line" />
        <button
          type="button"
          onClick={onAssessmentOpen}
          data-hover="none"
          className={actionClassName}
          aria-label={medication.name + " 판정 결과 상세보기"}
        >
          판정 결과 상세보기 →
        </button>
      </div>
    </section>
  );
}
