import { useState } from "react";
import { medicationOf } from "../model/catalog";
import type { DemoMedication } from "../model/types";
import MedicationIllustration from "./MedicationIllustration";
import { statusPresentation } from "./statusPresentation";

type Props = {
  medication: DemoMedication;
  index: number;
  emphasize?: boolean;
  compact?: boolean;
  onOpen: () => void;
};

export default function MedicationPouch({
  medication,
  index,
  onOpen,
  emphasize = true,
  compact = false,
}: Props) {
  const presentation = statusPresentation[medication.status];
  const imageUrl =
    medication.imageUrl ?? medicationOf(medication.id)?.imageUrl ?? null;
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showPhoto = Boolean(imageUrl && failedUrl !== imageUrl);
  const titleColor =
    emphasize && medication.status !== "NO_RESTRICTION_FOUND"
      ? medication.status === "PROHIBITED"
        ? "text-pass-deep-coral"
        : "text-pass-midnight"
      : "text-pass-navy";

  if (compact) {
    return (
      <button
        type="button"
        onClick={onOpen}
        aria-label={`${medication.name} 판정 상세 열기`}
        className="flex min-w-0 items-center gap-3 rounded-2xl border-0 bg-white px-3 py-2 text-left text-sm font-bold text-pass-navy"
      >
        <span className="grid h-11 w-14 shrink-0 place-items-center overflow-hidden rounded-lg bg-pass-bg">
          {showPhoto && imageUrl ? (
            <img
              src={imageUrl}
              alt=""
              onError={() => setFailedUrl(imageUrl)}
              className="h-11 w-14 object-contain"
            />
          ) : (
            <span className="relative h-11 w-14">
              <MedicationIllustration
                status={medication.status}
                className="origin-top-left scale-[0.38]"
              />
            </span>
          )}
        </span>
        <span className="line-clamp-2 min-w-0 [overflow-wrap:anywhere]">
          {medication.name}
        </span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`${medication.name} 약 봉투 판정 결과 열기`}
      data-action="판정 상세 열기"
      data-motion="none"
      className={`relative isolate mx-auto block aspect-[135/152] w-full max-w-[270px] box-border rounded-[18px] border-[7px] border-solid border-white bg-white p-0 text-left shadow-pass transition-shadow hover:shadow-lg tablet:max-w-[240px] mobile:max-w-[240px] ${index % 2 ? "-rotate-3" : "rotate-3"}`}
    >
      <span
        className="pointer-events-none absolute inset-0 -z-10 overflow-hidden rounded-[11px] bg-linear-to-br from-white via-[#f3f5f7] to-[#e5e9ee]"
        aria-hidden="true"
      >
        <span className="absolute inset-0 bg-[conic-gradient(from_15deg_at_50%_65%,transparent_0deg,#ffffffd9_37deg,transparent_80deg,#ffffffbf_160deg,transparent_200deg,#ffffffdd_238deg,transparent_290deg)]" />
        <span className="absolute inset-0 bg-linear-to-br from-white/45 via-transparent to-transparent" />
      </span>
      <span className="pointer-events-none absolute inset-x-0 top-[49%] z-0 flex justify-center px-5">
        {showPhoto && imageUrl ? (
          <img
            src={imageUrl}
            alt=""
            aria-hidden="true"
            onError={() => setFailedUrl(imageUrl)}
            className="block h-24 w-36 max-w-full rounded-lg object-contain opacity-85 blur-[1.2px]"
          />
        ) : (
          <MedicationIllustration status={medication.status} soft />
        )}
      </span>
      <span className="absolute inset-x-0 top-0 z-10 block px-[26px] pt-[26px] mobile:px-5 mobile:pt-5">
        <span
          className={`block text-[24px]/[1.35] font-extrabold break-keep [overflow-wrap:anywhere] mobile:text-[21px] ${titleColor}`}
        >
          {medication.name}
        </span>
        <span
          className={`mt-3 inline-block rounded-full px-3 py-1 text-[11px]/[1.5] font-bold text-white ${presentation.badge}`}
        >
          {medication.displayLabel}
        </span>
      </span>
    </button>
  );
}
