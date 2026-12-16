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
}: {
  medications: DemoMedication[];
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
            className="flex h-[37px] items-center justify-between gap-2 border-0 border-b border-solid border-pass-line py-2 text-xs/5 last:border-b-0"
          >
            <span
              className="min-w-0 truncate font-medium"
              title={medication.name}
            >
              {medication.name}
            </span>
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
