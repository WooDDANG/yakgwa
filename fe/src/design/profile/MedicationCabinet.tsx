import { useId, useState } from "react";
import { textButtonClassName } from "../components/controlStyles";
import MedicationCabinetDialog from "./MedicationCabinetDialog";
import MedicationCabinetList from "./MedicationCabinetList";
import { cabinetMedications } from "./profilePreview";
import type { CabinetMedication } from "./profilePreview";

export default function MedicationCabinet({
  medications = cabinetMedications,
}: {
  medications?: readonly CabinetMedication[];
}) {
  const [showAll, setShowAll] = useState(false);
  const titleId = useId();
  return (
    <section
      className="min-w-0 rounded-2xl border border-solid border-pass-line p-4"
      aria-labelledby={titleId}
    >
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <h3
          id={titleId}
          className="m-0 flex items-center gap-2 text-xs font-bold"
        >
          <img
            src="/images/design/results/title-pill.svg"
            alt=""
            className="size-[18px]"
          />
          내 복용약 보관함 ({medications.length})
        </h3>
        {medications.length >= 3 && (
          <button
            type="button"
            aria-label="내 복용약 보관함 더보기"
            aria-haspopup="dialog"
            onClick={() => setShowAll(true)}
            data-action="복용약 보관함 전체 보기"
            className={`${textButtonClassName} min-h-5 border-0 bg-transparent p-0 text-[10px] font-semibold text-pass-muted hover:text-pass-navy mobile:min-h-11`}
          >
            더보기 <span aria-hidden="true">→</span>
          </button>
        )}
      </div>
      <MedicationCabinetList medications={medications.slice(0, 3)} />
      {showAll && (
        <MedicationCabinetDialog
          medications={medications}
          onClose={() => setShowAll(false)}
        />
      )}
    </section>
  );
}
