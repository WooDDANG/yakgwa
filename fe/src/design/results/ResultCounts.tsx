import type { DemoMedication } from "../model/types";
import {
  resultStatusOf,
  statusOrder,
  statusPresentation,
  type ResultStatus,
} from "./statusPresentation";

export type ResultFilter = "ALL" | ResultStatus;

const filterStyles: Record<
  ResultFilter,
  { selected: string; unselected: string }
> = {
  ALL: {
    selected:
      'border-pass-navy bg-pass-navy text-white [html[data-theme="dark"]_&]:border-white [html[data-theme="dark"]_&]:bg-white [html[data-theme="dark"]_&]:text-pass-navy',
    unselected: "border-pass-heading bg-transparent text-pass-heading",
  },
  PROHIBITED: {
    selected: "border-pass-coral bg-pass-coral text-white",
    unselected: "border-pass-coral bg-transparent text-pass-coral",
  },
  APPROVAL_REQUIRED: {
    selected: "border-pass-blue bg-pass-blue text-white",
    unselected: "border-pass-blue bg-transparent text-pass-blue",
  },
  NO_RESTRICTION_FOUND: {
    selected: "border-pass-slate bg-pass-slate text-white",
    unselected: "border-pass-slate bg-transparent text-pass-slate",
  },
};

export default function ResultCounts({
  medications,
  selected = "ALL",
  onSelect,
}: {
  medications: DemoMedication[];
  selected?: ResultFilter;
  onSelect?: (filter: ResultFilter) => void;
}) {
  const items: { key: ResultFilter; label: string; count: number }[] = [
    { key: "ALL", label: "전체", count: medications.length },
    ...statusOrder.map((status) => ({
      key: status,
      label: statusPresentation[status].label,
      count: medications.filter(
        (medication) => resultStatusOf(medication.status) === status
      ).length,
    })),
  ];

  return (
    <div className="flex items-center gap-2 rounded-full bg-pass-panel px-3.5 py-1.5 text-xs/5 font-semibold mobile:w-full mobile:rounded-2xl mobile:p-2">
      <span
        aria-hidden="true"
        style={{
          mask: `url("${import.meta.env.BASE_URL}images/design/filter-rounded-duotone.svg") center / contain no-repeat`,
        }}
        className="inline-block size-5 shrink-0 bg-pass-heading mobile:hidden"
      />
      <ul
        aria-label="판정 상태별 약품 필터"
        className="m-0 grid grid-cols-4 items-center gap-2 p-0 mobile:w-full mobile:grid-cols-2"
      >
        {items.map(({ key, label, count }) => {
          const active = selected === key;
          const style = filterStyles[key];
          return (
            <li key={key} className="list-none">
              <button
                type="button"
                data-hover="none"
                aria-pressed={active}
                data-action={`결과 필터 ${label}`}
                onClick={() => onSelect?.(key)}
                className={`inline-flex w-full cursor-pointer items-center justify-center gap-1 rounded-full border border-solid px-3 py-1 text-[11px]/4 font-semibold whitespace-nowrap transition-colors ${active ? style.selected : style.unselected}`}
              >
                <span>{label}</span>
                <span>{count}종</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
