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
      className="m-0 flex flex-wrap items-center gap-x-5 gap-y-2 rounded-full bg-pass-panel px-5 py-2 text-xs/5 font-semibold mobile:grid mobile:w-full mobile:grid-cols-3 mobile:gap-x-0 mobile:px-2"
    >
      {statusOrder.map((status) => {
        const count = medications.filter(
          (medication) => resultStatusOf(medication.status) === status
        ).length;
        const presentation = statusPresentation[status];
        return (
          <li
            key={status}
            className={`flex list-none items-center gap-2 mobile:justify-center mobile:whitespace-nowrap compact:gap-1 ${presentation.text}`}
          >
            <span
              className={`rounded-full px-2 py-0.5 text-[10px]/4 font-semibold max-[359px]:px-1 ${presentation.badge}`}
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
