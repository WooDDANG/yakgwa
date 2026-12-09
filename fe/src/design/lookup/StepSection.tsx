import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import DemoIcon from "../components/DemoIcon";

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
      headerRef.current?.focus();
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
      className={`pass-lookup-item min-w-0 rounded-[17px] border border-solid bg-white transition-[border-color,box-shadow] duration-[280ms] motion-reduce:transition-none ${open ? "border-pass-blue/60 shadow-pass-step" : "border-pass-line/70"}`}
    >
      <button
        ref={headerRef}
        type="button"
        disabled={disabled}
        aria-expanded={open}
        aria-controls={panelId}
        className="flex min-h-[49px] w-full items-center justify-between gap-3 rounded-[17px] border-0 bg-transparent px-5 py-4 text-left text-sm text-pass-navy disabled:cursor-default disabled:text-pass-muted mobile:px-4"
        onClick={onOpen}
        data-motion="none"
        data-action={`입력 단계 ${index} 열기`}
      >
        <span className="flex min-w-0 items-center gap-2 font-bold">
          {completed && !open ? (
            <span className="grid size-5 shrink-0 place-items-center rounded-full bg-pass-navy text-white">
              <DemoIcon name="check" size={9} />
            </span>
          ) : (
            <span
              className={`shrink-0 text-xs font-bold ${open ? "text-pass-coral" : "text-pass-blue"}`}
            >
              STEP {index}
            </span>
          )}
          <span>{title}</span>
        </span>
        <span
          className={`flex shrink-0 items-center gap-2 text-xs ${open || completed ? "text-pass-blue" : "text-pass-muted/70"}`}
        >
          {open ? (
            openLabel
          ) : completed ? (
            <>
              <span className="max-w-[180px] truncate rounded-full bg-pass-bg px-3 py-1 font-semibold text-pass-navy mobile:max-w-[115px]">
                {summary}
              </span>
              <span>수정</span>
            </>
          ) : (
            "대기"
          )}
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
          <div className="px-5 pb-5 mobile:px-4 mobile:pb-4">{children}</div>
        </div>
      </div>
    </section>
  );
}
