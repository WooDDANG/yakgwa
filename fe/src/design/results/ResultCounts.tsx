import type { DemoMedication } from "../model/types";
import {
  resultStatusOf,
  statusOrder,
  statusPresentation,
} from "./statusPresentation";

export default function ResultCounts({
  medications,
}: {
  medications: DemoMedication[];
}) {
  return (
    <ul
      aria-label="판정 상태별 약품 수"
      className="m-0 flex flex-wrap items-center gap-x-5 gap-y-2 rounded-full bg-white px-5 py-2 text-xs/5 font-semibold mobile:gap-x-3 mobile:px-3 compact:gap-x-2 compact:px-2"
    >
      {statusOrder.map((status) => {
        const count = medications.filter(
          (medication) => resultStatusOf(medication.status) === status
        ).length;
        const presentation = statusPresentation[status];
        return (
          <li
            key={status}
            className={`flex list-none items-center gap-2 compact:gap-1 ${presentation.text}`}
          >
            <span
              className={`rounded-full px-2 py-0.5 text-[10px]/4 font-semibold ${presentation.badge}`}
            >
              {presentation.label}
            </span>
            <span>{count}종</span>
          </li>
        );
      })}
    </ul>
  );
}
