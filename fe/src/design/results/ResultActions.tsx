import { useEffect, useId, useRef, useState } from "react";
import type { DemoPass, DemoSession } from "../model/types";
import { createReport } from "./export/report";

const action =
  "w-full min-h-9 rounded-full border-0 bg-pass-panel px-4 py-2 text-xs font-bold text-pass-ink hover:bg-pass-bg mobile:min-h-11 mobile:px-1";
export default function ResultActions({
  result,
  session,
  onRepeat,
}: {
  result: DemoPass;
  session: DemoSession;
  onRepeat?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        if (root.current?.contains(document.activeElement))
          trigger.current?.focus();
      }
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  async function save(format: "pdf" | "xlsx") {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    setOpen(false);
    try {
      const report = createReport(result, session);
      const exporter =
        format === "pdf"
          ? await import("./export/pdf")
          : await import("./export/excel");
      const blob = await exporter.renderReport(report);
      const a = document.createElement("a");
      a.download = report.filename + "." + format;
      a.href = URL.createObjectURL(blob);
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className={`grid gap-2 mobile:order-first mobile:w-full ${onRepeat ? "grid-cols-2" : "grid-cols-1"}`}
    >
      <div
        ref={root}
        className="relative"
        onPointerEnter={(event) => {
          if (event.pointerType === "mouse" && !busy) setOpen(true);
        }}
        onPointerLeave={(event) => {
          if (
            event.pointerType === "mouse" &&
            !root.current?.querySelector(":focus-visible")
          )
            setOpen(false);
        }}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget))
            setOpen(false);
        }}
      >
        <button
          type="button"
          ref={trigger}
          className={action}
          aria-expanded={open}
          aria-controls={id}
          disabled={busy}
          onClick={(event) => {
            const mouse =
              (event.nativeEvent as PointerEvent).pointerType === "mouse";
            setOpen((value) => mouse || !value);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setOpen(true);
              requestAnimationFrame(() =>
                root.current
                  ?.querySelector<HTMLButtonElement>("li button")
                  ?.focus()
              );
            }
          }}
        >
          {busy ? "저장 중…" : "파일로 저장하기"}{" "}
          <span aria-hidden="true">▾</span>
        </button>
        {open && (
          <div
            id={id}
            className="absolute inset-x-0 top-full z-30 pt-1.5 motion-safe:transition motion-safe:duration-150 starting:-translate-y-1 starting:opacity-0"
          >
            <ul
              aria-label="파일 형식"
              className="m-0 list-none rounded-2xl border border-solid border-pass-line bg-pass-panel p-1 shadow-lg"
            >
              {(["pdf", "xlsx"] as const).map((format) => (
                <li key={format}>
                  <button
                    type="button"
                    data-hover="none"
                    onClick={() => void save(format)}
                    className="min-h-10 w-full rounded-xl border-0 bg-transparent text-xs font-semibold text-pass-ink hover:bg-pass-bg focus-visible:bg-pass-bg mobile:min-h-11"
                  >
                    {format === "pdf" ? "PDF로 저장" : "EXCEL로 저장"}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      {onRepeat && (
        <button type="button" className={action} onClick={onRepeat}>
          다시 조회하기
        </button>
      )}
      {failed && (
        <p
          role="alert"
          className={`${onRepeat ? "col-span-2" : ""} m-0 text-xs text-pass-deep-coral`}
        >
          파일을 저장하지 못했어요. 다시 시도해 주세요.
        </p>
      )}
    </div>
  );
}
