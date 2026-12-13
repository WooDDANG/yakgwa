import DemoIcon from "../components/DemoIcon";
import type { DemoMedication, TripMedication } from "../model/types";
import { statusPresentation } from "./statusPresentation";

type Props = {
  medication: DemoMedication;
  item: TripMedication;
  originCode: string;
  destinationCode: string;
  onOpen: () => void;
  emphasize: boolean;
};

export default function MedicationPouch({
  medication,
  item,
  originCode,
  destinationCode,
  onOpen,
  emphasize,
}: Props) {
  const presentation = statusPresentation[medication.status];
  return (
    <button
      type="button"
      className={`group relative block min-h-[364px] w-full rounded-[20px] border-2 border-solid p-[7px] text-left shadow-pass transition duration-200 hover:-translate-y-1 hover:shadow-lg focus-visible:-translate-y-1 motion-reduce:transform-none ${emphasize ? presentation.border : "border-white"} bg-white`}
      onClick={onOpen}
      aria-label={`${medication.name} 반입 판정 상세 열기`}
      data-action="판정 상세 열기"
    >
      {emphasize && medication.status !== "NO_RESTRICTION_FOUND" && (
        <span
          className={`absolute -top-4 -right-3 z-1 mobile:right-0 grid size-14 place-items-center rounded-full border-4 border-solid border-pass-bg shadow-sm ${presentation.badge}`}
          aria-hidden="true"
        >
          <DemoIcon name={presentation.icon} size={24} />
        </span>
      )}
      <span className="flex min-h-[346px] flex-col rounded-[13px] border border-solid border-pass-blue/35 bg-linear-to-br from-white to-pass-bg p-[15px]">
        <span className="font-display text-[21px]/[1.5] font-bold text-pass-navy">
          {medication.name}
        </span>
        <span className="mt-1 text-sm/5 font-bold text-pass-night">
          소지 수량 {item.quantity ? item.quantity + medication.unit : "미입력"}
        </span>
        <span className="mt-1 text-xs/5 text-pass-muted">
          {medication.ingredient} · {originCode} → {destinationCode}
        </span>
        <span
          className={`mt-2 inline-flex max-w-full self-start items-center gap-1.5 rounded-full px-3 py-1 text-[11px]/[1.5] font-semibold break-keep ${presentation.badge}`}
        >
          <DemoIcon name={presentation.icon} size={12} />
          {medication.displayLabel}
        </span>
        <span
          className="relative flex min-h-[152px] flex-1 items-center justify-center"
          aria-hidden="true"
        >
          <span
            className={`absolute size-24 rounded-full ${presentation.tint}`}
          />
          <DemoIcon
            name="pill"
            size={64}
            className={`relative -rotate-20 opacity-80 ${presentation.text}`}
          />
          <DemoIcon
            name="pill"
            size={28}
            className="absolute top-9 left-[58%] text-pass-blue/45"
          />
          <DemoIcon
            name="pill"
            size={18}
            className="absolute right-[31%] bottom-8 text-pass-coral/65"
          />
        </span>
        <span
          className={`flex items-end justify-between gap-4 text-[11px]/[1.6] ${presentation.text}`}
        >
          <span className="max-w-[65%] break-keep">
            {medication.nextAction}
          </span>
          <span className="shrink-0 font-semibold group-hover:underline">
            상세보기 →
          </span>
        </span>
      </span>
    </button>
  );
}
