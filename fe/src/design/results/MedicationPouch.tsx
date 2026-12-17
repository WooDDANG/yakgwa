import { useLayoutEffect, useRef, useState } from "react";
import { medicationOf } from "../model/catalog";
import type { DemoMedication } from "../model/types";
import MedicationIllustration from "./MedicationIllustration";
import { statusPresentation } from "./statusPresentation";

const MIN_POUCH_TITLE_PX = 14;
const MAX_ORPHAN_CHARS = 2;

function measureLineCounts(element: HTMLElement): number[] {
  const textNode = element.firstChild;
  if (!textNode || textNode.nodeType !== Node.TEXT_NODE) return [];
  const text = textNode.textContent ?? "";
  if (!text.length || typeof document.createRange !== "function") return [];
  const range = document.createRange();
  if (typeof range.getClientRects !== "function") return [];

  const counts: number[] = [];
  let currentTop: number | null = null;
  for (let i = 0; i < text.length; i += 1) {
    if (/\s/.test(text[i])) continue;
    range.setStart(textNode, i);
    range.setEnd(textNode, i + 1);
    const rect = range.getClientRects()[0];
    if (!rect || rect.width === 0) continue;
    if (currentTop === null || Math.abs(rect.top - currentTop) > 2) {
      counts.push(1);
      currentTop = rect.top;
    } else {
      counts[counts.length - 1] += 1;
    }
  }
  return counts;
}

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
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  const titleRef = useRef<HTMLSpanElement>(null);
  const showPhoto = Boolean(imageUrl && failedUrl !== imageUrl);
  const photoLoaded = Boolean(showPhoto && loadedUrl === imageUrl);

  useLayoutEffect(() => {
    const element = titleRef.current;
    if (compact || !element) return;

    const adjust = () => {
      element.style.fontSize = "";
      const initialLines = measureLineCounts(element);
      if (initialLines.length < 2) return;
      const lastLineChars = initialLines[initialLines.length - 1];
      if (lastLineChars > MAX_ORPHAN_CHARS) return;

      const targetLineCount = initialLines.length - 1;
      const baseSize = Number.parseFloat(
        window.getComputedStyle(element).fontSize
      );
      if (!Number.isFinite(baseSize) || baseSize <= MIN_POUCH_TITLE_PX) return;

      let fitted = false;
      for (let size = baseSize - 0.5; size >= MIN_POUCH_TITLE_PX; size -= 0.5) {
        element.style.fontSize = `${size}px`;
        const nextLines = measureLineCounts(element);
        if (nextLines.length > 0 && nextLines.length <= targetLineCount) {
          fitted = true;
          break;
        }
      }
      if (!fitted) element.style.fontSize = "";
    };

    adjust();
    const observer =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(adjust) : null;
    observer?.observe(element);
    return () => {
      observer?.disconnect();
      element.style.fontSize = "";
    };
  }, [compact, medication.name]);
  const titleColor =
    emphasize && medication.status !== "NO_RESTRICTION_FOUND"
      ? medication.status === "PROHIBITED"
        ? "text-pass-deep-coral"
        : "text-pass-title"
      : "text-pass-ink";

  if (compact) {
    return (
      <button
        type="button"
        onClick={onOpen}
        aria-label={`${medication.name} 판정 상세 열기`}
        className="flex min-w-0 items-center gap-3 rounded-2xl border-0 bg-pass-panel px-3 py-2 text-left text-sm font-bold text-pass-ink"
      >
        <span className="grid h-11 w-14 shrink-0 place-items-center overflow-hidden rounded-lg bg-pass-bg">
          <span
            className={`relative col-start-1 row-start-1 z-0 h-11 w-14 transition-opacity duration-200 motion-reduce:transition-none ${photoLoaded ? "opacity-0" : "opacity-100"}`}
          >
            <MedicationIllustration
              status={medication.status}
              className="origin-top-left scale-[0.38]"
            />
          </span>
          {showPhoto && imageUrl && (
            <img
              src={imageUrl}
              alt=""
              ref={(node) => {
                if (
                  node?.complete &&
                  node.naturalWidth > 0 &&
                  loadedUrl !== imageUrl
                ) {
                  setLoadedUrl(imageUrl);
                }
              }}
              onLoad={() => setLoadedUrl(imageUrl)}
              onError={() => setFailedUrl(imageUrl)}
              className={`col-start-1 row-start-1 z-10 h-11 w-14 object-contain transition-opacity duration-200 motion-reduce:transition-none ${photoLoaded ? "opacity-100" : "opacity-0"}`}
            />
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
      className={`relative isolate mx-auto block aspect-[135/152] w-full max-w-[270px] box-border rounded-[18px] border-[7px] border-solid border-pass-panel bg-pass-panel p-0 text-left shadow-pass transition-shadow hover:shadow-lg tablet:max-w-[240px] mobile:max-w-[240px] ${index % 2 ? "-rotate-3" : "rotate-3"}`}
    >
      <span
        className="pointer-events-none absolute inset-0 -z-10 overflow-hidden rounded-[11px] bg-linear-to-br from-pass-panel via-pass-pouch to-pass-pouch-edge"
        aria-hidden="true"
      >
        <span className="pass-pouch-sheen absolute inset-0 bg-[conic-gradient(from_15deg_at_50%_65%,transparent_0deg,#ffffffd9_37deg,transparent_80deg,#ffffffbf_160deg,transparent_200deg,#ffffffdd_238deg,transparent_290deg)]" />
        <span className="pass-pouch-sheen absolute inset-0 bg-linear-to-br from-white/45 via-transparent to-transparent" />
      </span>
      <span className="pointer-events-none absolute inset-x-0 top-[49%] z-0 grid place-items-center px-5">
        <MedicationIllustration
          status={medication.status}
          soft
          className={`col-start-1 row-start-1 z-0 transition-opacity duration-200 motion-reduce:transition-none ${photoLoaded ? "opacity-0" : "opacity-100"}`}
        />
        {showPhoto && imageUrl && (
          <img
            src={imageUrl}
            alt=""
            aria-hidden="true"
            ref={(node) => {
              if (
                node?.complete &&
                node.naturalWidth > 0 &&
                loadedUrl !== imageUrl
              ) {
                setLoadedUrl(imageUrl);
              }
            }}
            onLoad={() => setLoadedUrl(imageUrl)}
            onError={() => setFailedUrl(imageUrl)}
            className={`col-start-1 row-start-1 z-10 block h-24 w-36 max-w-full rounded-lg object-contain blur-[1.2px] transition-opacity duration-200 motion-reduce:transition-none ${photoLoaded ? "opacity-85" : "opacity-0"}`}
          />
        )}
      </span>
      <span className="absolute inset-x-0 top-0 z-10 block px-[26px] pt-[26px] mobile:px-5 mobile:pt-5">
        <span
          ref={titleRef}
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
