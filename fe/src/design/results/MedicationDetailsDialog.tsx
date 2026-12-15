import type { ReactNode } from "react";
import DesignModal from "../components/DesignModal";
import type { DemoMedication } from "../model/types";
import MedicationIllustration from "./MedicationIllustration";
import { resultDetailsOf } from "./resultDetails";
import ResultDialogFooter from "./ResultDialogFooter";

function MedicationField({
  label,
  children,
  className = "",
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex min-w-0 items-start gap-2 px-4 py-3 ${className}`}>
      <dt className="shrink-0 text-[11px]/5 font-bold tracking-[0.5px] text-pass-midnight mobile:text-xs">
        {label}
      </dt>
      <dd className="m-0 min-w-0 flex-1 text-xs/5 break-keep [overflow-wrap:anywhere] mobile:text-sm">
        {children}
      </dd>
    </div>
  );
}

export default function MedicationDetailsDialog({
  medication,
  onClose,
}: {
  medication: DemoMedication;
  onClose: () => void;
}) {
  const details = resultDetailsOf(medication);

  return (
    <DesignModal
      title="약품 상세 정보"
      appearance="result"
      wide
      onClose={onClose}
      footer={(close) => <ResultDialogFooter onClose={close} />}
    >
      <div className="grid min-h-[260px] grid-cols-[200px_minmax(0,1fr)] overflow-hidden rounded-2xl border border-solid border-pass-line bg-white mobile:grid-cols-1">
        <div className="grid min-h-[260px] place-items-center border-0 border-r border-solid border-pass-line mobile:min-h-[130px] mobile:border-r-0 mobile:border-b">
          <MedicationIllustration
            status={medication.status}
            className="h-[100px] w-[130px]"
          />
        </div>
        <dl className="m-0 min-w-0">
          <MedicationField
            label="품목명"
            className="border-0 border-b border-solid border-pass-line font-bold"
          >
            {medication.name}
          </MedicationField>
          <div className="grid grid-cols-2 border-0 border-b border-solid border-pass-line mobile:grid-cols-1">
            <MedicationField label="구분">
              {details.classification}
            </MedicationField>
            <MedicationField
              label="제형"
              className="border-0 border-l border-solid border-pass-line mobile:border-l-0 mobile:border-t"
            >
              {details.form}
            </MedicationField>
          </div>
          <MedicationField
            label="제조사"
            className="border-0 border-b border-solid border-pass-line"
          >
            {details.manufacturer}
          </MedicationField>
          <MedicationField
            label="주성분명 (함량)"
            className="mobile:flex-col mobile:items-stretch mobile:gap-1"
          >
            <ul
              aria-label="주성분명 및 함량"
              tabIndex={0}
              className="m-0 h-[116px] list-none space-y-1 overflow-y-auto overscroll-contain p-0 pr-1 [scrollbar-width:thin] focus-visible:outline-2 focus-visible:outline-pass-blue"
            >
              {details.ingredients.map((ingredient) => (
                <li key={ingredient.name}>
                  {ingredient.name} {ingredient.amount}
                </li>
              ))}
            </ul>
          </MedicationField>
        </dl>
      </div>
    </DesignModal>
  );
}
