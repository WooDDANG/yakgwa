import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import DemoIcon from "./DemoIcon";
import { createModalMotion } from "./modal-motion";
import "./modal-motion.css";

export default function DesignModal({
  title,
  children,
  onClose,
  wide = false,
}: {
  title: string;
  children: ReactNode | ((close: () => void) => ReactNode);
  onClose: () => void;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const motionRef = useRef<ReturnType<typeof createModalMotion> | null>(null);
  const closeRef = useRef(onClose);
  const pressedOutside = useRef(false);
  const titleId = useId();
  const [closeRequested, setCloseRequested] = useState(false);

  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  const close = useCallback(() => {
    setCloseRequested(true);
  }, []);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const focused =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const motion = createModalMotion(dialog, () => closeRef.current());
    motionRef.current = motion;
    motion.open();

    return () => {
      motion.dispose();
      motionRef.current = null;
      if (dialog.open) dialog.close();
      document.body.style.overflow = overflow;
      if (focused?.isConnected) focused.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    if (closeRequested) motionRef.current?.close();
  }, [closeRequested]);

  function outside(clientX: number, clientY: number) {
    const bounds = ref.current?.getBoundingClientRect();
    return (
      bounds &&
      (clientX < bounds.left ||
        clientX > bounds.right ||
        clientY < bounds.top ||
        clientY > bounds.bottom)
    );
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onPointerDown={(event) => {
        pressedOutside.current =
          event.button === 0 &&
          event.target === event.currentTarget &&
          Boolean(outside(event.clientX, event.clientY));
      }}
      onPointerCancel={() => {
        pressedOutside.current = false;
      }}
      onClick={(event) => {
        const shouldClose =
          pressedOutside.current &&
          event.target === event.currentTarget &&
          outside(event.clientX, event.clientY);
        pressedOutside.current = false;
        if (shouldClose) close();
      }}
      className={`pass-motion-modal m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto overscroll-contain rounded-[24px] border-0 bg-white p-0 text-pass-navy shadow-pass-modal backdrop:bg-pass-navy/70 ${wide ? "max-w-[640px]" : "max-w-[540px]"}`}
    >
      <div className="relative px-9 pt-14 pb-7 mobile:px-5 mobile:pt-12">
        <button
          type="button"
          onClick={close}
          aria-label="닫기"
          data-action="모달 닫기"
          className="absolute top-4 right-4 flex size-10 items-center justify-center rounded-full border-0 bg-pass-bg text-pass-muted hover:bg-pass-line"
        >
          <DemoIcon name="close" size={14} />
        </button>
        <h2
          id={titleId}
          className="m-0 mb-3 font-display text-[30px] font-bold mobile:text-2xl"
        >
          {title}
        </h2>
        {typeof children === "function" ? children(close) : children}
      </div>
    </dialog>
  );
}
