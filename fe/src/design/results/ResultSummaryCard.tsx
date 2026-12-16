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
      className={`grid grid-cols-[64px_minmax(0,1fr)] gap-2 border-0 border-t border-solid border-pass-line/65 px-8 py-3 mobile:grid-cols-1 mobile:gap-1 mobile:px-4 ${className}`}
    >
      <dt className="text-[11px]/5 font-semibold tracking-wider">{label}</dt>
      <dd className="m-0 min-w-0 text-xs/5 text-pass-navy break-keep mobile:text-sm/6">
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
    "min-h-8 flex-1 border-0 bg-transparent px-2 py-1.5 text-[10px]/4 font-medium tracking-wider text-pass-navy focus-visible:outline-2 focus-visible:outline-pass-blue mobile:min-h-11 mobile:text-xs";
  return (
    <section
      aria-label={medication.name + " 판정 요약"}
      className="flex min-h-[304px] min-w-0 flex-col overflow-hidden rounded-[16px] border border-solid border-[#cfd1d5] bg-white"
    >
      <h2
        className={`relative isolate m-0 overflow-hidden px-4 py-2 text-center font-display text-base/5 font-bold tracking-wide ${presentation.heading}`}
      >
        <DesignPattern tone={presentation.patternTone} />
        {medication.displayLabel}
      </h2>
      <dl
        className={`m-0 grid grid-cols-3 text-[11px]/5 mobile:grid-cols-1 ${clear ? "text-pass-slate" : presentation.text}`}
      >
        {facts.map(([label, value], index) => (
          <div
            key={label}
            className={`flex flex-wrap justify-center gap-x-2 px-2 py-3 mobile:justify-start mobile:px-4 mobile:py-2 ${index ? "border-0 border-l border-solid border-pass-line/65 mobile:border-l-0 mobile:border-t" : "col-span-2 mobile:col-span-1"}`}
          >
            <dt className="font-semibold tracking-wider">{label}</dt>
            <dd
              className={`m-0 ${clear ? "text-pass-slate" : "text-pass-navy"}`}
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
            className="bg-[#fff1ed] text-pass-deep-coral"
          >
            {details.prohibitedReasons
              .map((reason) => reason.description)
              .join(" ")}
          </SummaryLine>
        )}
        {details.reviewReasons.length > 0 && (
          <SummaryLine
            label="확인 필요"
            className="bg-[#eef5fc] text-pass-midnight"
          >
            {details.reviewReasons.map((reason) => reason.title).join(", ")}
          </SummaryLine>
        )}
        {details.otherReasons.length > 0 && (
          <SummaryLine label="판정 사유" className="text-pass-slate">
            {medication.reason}
          </SummaryLine>
        )}
        <SummaryLine label="행동 추천" className="text-pass-slate">
          {medication.nextAction}
        </SummaryLine>
        <SummaryLine label="필요 절차" className="text-pass-slate">
          {details.documents}
        </SummaryLine>
      </dl>
      <div className="flex border-0 border-t border-solid border-pass-line/65 bg-[#f5f5f6] px-2">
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
