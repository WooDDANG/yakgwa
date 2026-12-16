import { textActionClassName } from "../components/controlStyles";
import type { DemoMedication } from "../model/types";
import {
  historyStatusOf,
  historyStatuses,
  type HistoryStatus,
} from "./historyStatus";

const statusPriority: Record<HistoryStatus, number> = {
  prohibited: 0,
  caution: 1,
  allowed: 2,
};

export default function HistoryMedicationList({
  medications,
  onSelect,
}: {
  medications: DemoMedication[];
  onSelect?: (medication: DemoMedication) => void;
}) {
  const visibleMedications =
    medications.length > 3
      ? [...medications]
          .sort(
            (left, right) =>
              statusPriority[historyStatusOf(left)] -
              statusPriority[historyStatusOf(right)]
          )
          .slice(0, 3)
      : medications;

  return (
    <ul
      aria-label="검색한 의약품 목록"
      className="m-0 h-[111px] shrink-0 list-none p-0"
    >
      {visibleMedications.map((medication) => {
        const presentation = historyStatuses[historyStatusOf(medication)];
        return (
          <li
            key={medication.id}
            className="flex h-[37px] min-w-0 items-center justify-between gap-2 border-0 border-b border-solid border-pass-line py-2 text-xs/5 last:border-b-0"
          >
            <button
              type="button"
              onClick={() => onSelect?.(medication)}
              title={medication.name}
              data-action="기록 약품 상세 보기"
              className={
                textActionClassName +
                " min-w-0 flex-1 truncate border-0 bg-transparent p-0 text-left text-xs/5 font-medium text-pass-navy hover:underline"
              }
            >
              {medication.name}
            </button>
            <span
              className={`shrink-0 rounded-full px-2 py-0.5 text-[10px]/4 font-semibold ${presentation.badge}`}
            >
              {presentation.label}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
