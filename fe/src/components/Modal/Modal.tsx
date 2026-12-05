import { useEffect, useId, useRef } from "react";
import type { ReactNode } from "react";
import Icon from "../Icon/Icon";

type ModalProps = {
  title: string;
  children: ReactNode;
  onClose: () => void;
};

function Modal({ title, children, onClose }: ModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    const previousOverflow = document.body.style.overflow;
    const previousFocus = document.activeElement;

    document.body.style.overflow = "hidden";
    dialog?.showModal();

    return () => {
      dialog?.close();
      document.body.style.overflow = previousOverflow;
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-modal="true"
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-[480px] overflow-y-auto overscroll-contain rounded-[22px] border border-solid border-border bg-white p-0 text-ink shadow-modal backdrop:bg-[#0c252b]/38 backdrop:backdrop-blur-[3px]"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="p-7 mobile:p-5">
        <header className="mb-5 flex items-start justify-between gap-4">
          <h2 id={titleId} className="m-0 text-xl/normal font-bold">
            {title}
          </h2>
          <button
            type="button"
            className="grid size-8 shrink-0 place-items-center rounded-full border-0 bg-surface p-0 text-muted hover:bg-mint hover:text-teal"
            onClick={onClose}
            aria-label="닫기"
          >
            <Icon name="close" />
          </button>
        </header>
        {children}
        <button
          type="button"
          className="mt-6 w-full rounded-full border-0 bg-teal px-4 py-[0.8rem] text-base/normal font-semibold text-white hover:bg-[color-mix(in_srgb,var(--color-teal)_90%,black)]"
          onClick={onClose}
        >
          확인
        </button>
      </div>
    </dialog>
  );
}

export default Modal;
