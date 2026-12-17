import { useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { describeMedication } from "../../features/medication-search/format";
import type { Medication } from "../../features/medication-search/types";
import type { MedicationResults } from "../../features/medication-search/useMedicationResults";
import SearchingText from "./SearchingText";

type Props = {
  query: string;
  onQuery: (query: string) => void;
  results: Medication[];
  status: MedicationResults["status"];
  count: number;
  onAdd: (medication: Medication) => void;
  onClose: () => void;
};

const messages = {
  idle: "약 이름이나 성분명을 입력해 주세요.",
  loading: "검색하는 중이에요.",
  error: "검색하지 못했어요. 잠시 후 다시 시도해 주세요.",
  success: "검색 결과가 없거나 모두 담았어요.",
};

export default function MobileMedicationSearch({
  query,
  onQuery,
  results,
  status,
  count,
  onAdd,
  onClose,
}: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    const dialog = dialogRef.current!;
    const viewport = window.visualViewport;
    const mobile = window.matchMedia("(max-width: 600px)");
    const fit = () => {
      if (!mobile.matches) {
        dialog.close();
        return;
      }
      if (viewport) {
        dialog.style.height = viewport.height + "px";
        dialog.style.top = viewport.offsetTop + "px";
      }
    };
    const html = document.documentElement;
    const previous = html.style.overflow;
    html.style.overflow = "hidden";
    dialog.showModal();
    fit();
    dialog.querySelector("input")?.focus({ preventScroll: true });
    viewport?.addEventListener("resize", fit);
    viewport?.addEventListener("scroll", fit);
    mobile.addEventListener("change", fit);
    return () => {
      viewport?.removeEventListener("resize", fit);
      viewport?.removeEventListener("scroll", fit);
      mobile.removeEventListener("change", fit);
      html.style.overflow = previous;
      dialog.close();
    };
  }, []);

  return createPortal(
    <dialog
      ref={dialogRef}
      aria-label="의약품 검색"
      onClose={(event) => {
        if (!event.currentTarget.open) onClose();
      }}
      className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-hidden border-0 bg-pass-panel p-0 font-body text-pass-ink open:flex open:flex-col"
    >
      <header className="shrink-0 px-5 pt-[max(12px,env(safe-area-inset-top))] pb-3">
        <div className="mb-3 flex items-center gap-2">
          <button
            type="button"
            aria-label="검색 닫기"
            onClick={() => dialogRef.current?.close()}
            className="-ml-3 size-11 rounded-full border-0 bg-transparent text-2xl text-pass-ink"
          >
            ←
          </button>
          <h2 className="m-0 font-display text-[23px]">의약품 검색</h2>
        </div>
        <input
          type="search"
          aria-label="약 이름 또는 성분명 검색"
          placeholder="약 이름 또는 성분명 검색"
          autoComplete="off"
          value={query}
          onChange={(event) => {
            onQuery(event.target.value);
            if (listRef.current) listRef.current.scrollTop = 0;
          }}
          className="h-12 w-full rounded-xl border border-solid border-pass-line bg-pass-bg px-4 text-base text-pass-ink focus:border-pass-blue focus:outline-none"
        />
      </header>
      <ul
        ref={listRef}
        aria-label="의약품 검색 결과"
        className="m-0 min-h-0 flex-1 list-none overflow-y-auto overscroll-contain px-5 py-0"
      >
        {results.map((medication) => (
          <li
            key={medication.medicationId}
            className="border-0 border-b border-solid border-pass-line"
          >
            <button
              type="button"
              onClick={() => onAdd(medication)}
              className="flex min-h-[76px] w-full items-center justify-between gap-3 border-0 bg-pass-panel px-0 py-3 text-left text-pass-ink active:bg-pass-bg"
            >
              <span className="min-w-0">
                <strong className="line-clamp-2 break-all text-sm/5">
                  {medication.productName}
                </strong>
                <span className="mt-1 block truncate text-xs text-pass-muted">
                  {medication.manufacturer || describeMedication(medication)}
                </span>
              </span>
              <span className="shrink-0 rounded-full bg-pass-bg px-3 py-2 text-xs font-semibold text-pass-ink">
                + 담기
              </span>
            </button>
          </li>
        ))}
        {!results.length && (
          <li
            role="status"
            className="py-8 text-center text-sm text-pass-muted"
          >
            {status === "loading" ? <SearchingText /> : messages[status]}
          </li>
        )}
      </ul>
      <footer className="shrink-0 border-0 border-t border-solid border-pass-line px-5 pt-3 pb-[max(16px,env(safe-area-inset-bottom))]">
        <button
          type="button"
          onClick={() => dialogRef.current?.close()}
          className="min-h-12 w-full rounded-full border-0 bg-pass-action text-sm font-bold text-white"
        >
          <span aria-live="polite">
            {count ? count + "개 담기 완료" : "닫기"}
          </span>
        </button>
      </footer>
    </dialog>,
    document.body
  );
}
