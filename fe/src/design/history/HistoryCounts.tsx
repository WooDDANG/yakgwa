import type { DemoMedication } from "../model/types";
import {
  historyStatusOf,
  historyStatuses,
  type HistoryStatus,
} from "./historyStatus";
export default function HistoryCounts({
  medications,
}: {
  medications: DemoMedication[];
}) {
  const counts: Record<HistoryStatus, number> = {
    prohibited: 0,
    caution: 0,
    allowed: 0,
  };
  for (const medication of medications)
    counts[historyStatusOf(medication)] += 1;

  return (
    <ul
      aria-label="판정 상태별 약품 수"
      className="m-0 grid list-none grid-cols-3 gap-1.5 p-0"
    >
      {(["prohibited", "caution", "allowed"] as const).map((status) => (
        <li
          key={status}
          className={`flex min-h-[49px] flex-col items-center justify-center rounded-[13px] px-1 py-2 text-center ${historyStatuses[status].summary}`}
        >
          <span className="text-[10px]/4 font-semibold">
            {historyStatuses[status].label}
          </span>
          <span className="text-xs/4 font-semibold">{counts[status]}개</span>
        </li>
      ))}
    </ul>
  );
}
