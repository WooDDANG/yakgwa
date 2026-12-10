import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

type Props = {
  index: number;
  title: string;
  summary: string;
  open: boolean;
  completed: boolean;
  disabled: boolean;
  onOpen: () => void;
  children: ReactNode;
  openLabel?: string;
};

export default function StepSection({
  index,
  title,
  summary,
  open,
  completed,
  disabled,
  onOpen,
  children,
  openLabel = "입력 중",
}: Props) {
  const panelId = "lookup-step-" + index;
  const headerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [settled, setSettled] = useState(open);
  useEffect(() => {
    if (!open && panelRef.current?.contains(document.activeElement)) {
      headerRef.current?.focus({ preventScroll: true });
    }
    const reduce =
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const timer = window.setTimeout(
      () => setSettled(open),
      open && !reduce ? 320 : 0
    );
    return () => window.clearTimeout(timer);
  }, [open]);
  return (
    <section
      data-open={open}
      className={`pass-lookup-item relative min-w-0 border-0 border-t border-dotted border-pass-line bg-white ${open ? "z-20" : ""}`}
    >
      <button
        ref={headerRef}
        type="button"
        disabled={disabled}
        aria-expanded={open}
        aria-controls={panelId}
        className="flex min-h-[74px] w-full items-center justify-between gap-3 border-0 bg-transparent px-5 py-5 text-left text-sm text-pass-night disabled:cursor-default mobile:gap-2 mobile:px-3 mobile:text-xs"
        onClick={onOpen}
        data-motion="none"
        data-action={`입력 단계 ${index} 열기`}
      >
        <span className="flex min-w-0 items-center gap-2 font-semibold">
          <span
            className={`shrink-0 font-pass-label text-[13px] font-semibold mobile:text-xs ${open ? "text-pass-coral" : "text-pass-night"}`}
          >
            STEP {index}
          </span>
          <span>{title}</span>
        </span>
        <span
          className={`flex shrink-0 items-center gap-3 text-xs font-normal mobile:gap-2 mobile:text-[10px] ${open ? "text-pass-coral" : "text-pass-slate"}`}
        >
          {open ? (
            openLabel
          ) : completed ? (
            <span
              className="max-w-[150px] truncate text-pass-muted mobile:max-w-[70px]"
              title={summary}
            >
              {summary || "완료"}
            </span>
          ) : (
            "대기"
          )}
          <span
            aria-hidden="true"
            className="grid size-7 shrink-0 place-items-center rounded-full border border-solid border-current mobile:size-6"
          >
            <span
              className={
                open
                  ? "h-px w-3.5 bg-current"
                  : "mb-1 size-2 border-0 border-r-2 border-b-2 border-solid border-current rotate-45"
              }
            />
          </span>
        </span>
      </button>
      <div
        ref={panelRef}
        id={panelId}
        aria-hidden={!open}
        inert={!open}
        className={`grid transition-[grid-template-rows] duration-[320ms] ease-[cubic-bezier(.22,.72,.2,1)] motion-reduce:transition-none ${open ? "grid-rows-[1fr]" : "pointer-events-none grid-rows-[0fr]"}`}
      >
        <div
          className={`min-h-0 ${open && settled ? "overflow-visible" : "overflow-hidden"}`}
        >
          <div className="px-5 pb-[30px] mobile:px-3 mobile:pb-6">
            {children}
          </div>
        </div>
      </div>
    </section>
  );
}
