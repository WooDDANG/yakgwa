import { textActionClassName } from "../components/controlStyles";
import { useState } from "react";
import type { ReactNode } from "react";
import DesignModal from "../components/DesignModal";
import { useDemo } from "../model/useDemo";
import { countryOf } from "../model/fixtures";
import { travelSummaryOf } from "../model/tripSummary";
import type { DemoMedication, DemoTrip, TripMedication } from "../model/types";
import { statusPresentation } from "./statusPresentation";
import DemoResultNotice from "./DemoResultNotice";

function Field({
  label,
  children,
  className = "",
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`min-w-0 p-4 ${className}`}>
      <dt className="mb-1 text-[10px]/4 font-bold tracking-[1.5px] text-pass-blue">
        {label}
      </dt>
      <dd className="m-0 text-sm/[1.7] font-semibold break-keep text-pass-navy">
        {children}
      </dd>
    </div>
  );
}

export default function AssessmentDetailsDialog({
  medication,
  item,
  trip,
  onClose,
}: {
  medication: DemoMedication;
  item: TripMedication;
  trip: DemoTrip;
  onClose: () => void;
}) {
  const { notify } = useDemo();
  const [sourceNotice, setSourceNotice] = useState<string | null>(null);
  const destination = countryOf(trip.destination);
  const presentation = statusPresentation[medication.status];
  return (
    <DesignModal title="반입 판정 상세" onClose={onClose} wide>
      {(close) => (
        <>
          <div className="mx-auto -mt-2 mb-6 flex flex-col items-center gap-2">
            <span
              className="grid size-11 place-items-center rounded-full border border-solid border-pass-blue bg-pass-bg text-base font-bold text-pass-navy"
              aria-hidden="true"
            >
              Rx
            </span>
          </div>
          <dl className="m-0 overflow-hidden rounded-2xl border border-solid border-pass-line">
            <div className="grid grid-cols-[1.5fr_1fr] border-0 border-b border-solid border-pass-line mobile:grid-cols-1">
              <Field label="MEDICATION">{medication.name}</Field>
              <Field
                label="STATUS"
                className="border-0 border-l border-solid border-pass-line bg-pass-bg mobile:border-l-0 mobile:border-t"
              >
                <span className={presentation.text}>
                  {medication.displayLabel}
                </span>
              </Field>
            </div>
            <div className="grid grid-cols-2 border-0 border-b border-solid border-pass-line bg-pass-bg mobile:grid-cols-1">
              <Field label="INGREDIENT">{medication.ingredient}</Field>
              <Field
                label="QUANTITY"
                className="border-0 border-l border-solid border-pass-line mobile:border-l-0 mobile:border-t"
              >
                {item.quantity
                  ? item.quantity + medication.unit
                  : "수량 미입력"}
              </Field>
            </div>
            <Field label={trip.mode === "simple" ? "SEARCH" : "SEARCH & STAY"}>
              {trip.mode !== "simple" && "상세 검색 · "}
              {destination?.name} · {travelSummaryOf(trip)}
              {trip.mode !== "simple" && " 체류"}
            </Field>
            <Field
              label="ASSESSMENT"
              className={`border-0 border-y border-solid border-pass-line ${presentation.tint}`}
            >
              {medication.reason}
            </Field>
            <div className="grid grid-cols-2 mobile:grid-cols-1">
              <Field label="NEXT ACTION">{medication.nextAction}</Field>
              <Field
                label="POLICY SOURCE"
                className="border-0 border-l border-solid border-pass-line mobile:border-l-0 mobile:border-t"
              >
                <button
                  type="button"
                  className={
                    textActionClassName +
                    " border-0 bg-transparent p-0 text-left text-sm/[1.7] font-semibold text-pass-navy hover:text-pass-blue"
                  }
                  onClick={() => {
                    const message = "공식 근거를 준비하고 있어요.";
                    setSourceNotice(message);
                    notify(message);
                  }}
                  data-action="공식 근거 확인"
                >
                  공식 근거 확인 →
                </button>
              </Field>
            </div>
          </dl>
          <div className="mt-4">
            <DemoResultNotice />
          </div>
          {sourceNotice && (
            <p
              role="status"
              className="mt-4 rounded-xl bg-pass-bg px-4 py-3 text-sm/6 text-pass-navy"
            >
              {sourceNotice}
            </p>
          )}
          <button
            type="button"
            onClick={close}
            className="mt-2 min-h-12 w-full rounded-full border-0 bg-pass-navy px-5 py-3 text-sm font-semibold text-white hover:bg-pass-night"
          >
            확인하고 약 봉투 목록으로 돌아가기
          </button>
        </>
      )}
    </DesignModal>
  );
}
