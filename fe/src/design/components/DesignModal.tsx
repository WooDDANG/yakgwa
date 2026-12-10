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
  appearance = "standard",
  description,
}: {
  title: string;
  children: ReactNode | ((close: () => void) => ReactNode);
  onClose: () => void;
  wide?: boolean;
  appearance?: "standard" | "login";
  description?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const motionRef = useRef<ReturnType<typeof createModalMotion> | null>(null);
  const closeRef = useRef(onClose);
  const pressedOutside = useRef(false);
  const titleId = useId();
  const descriptionId = useId();
  const loginAppearance = appearance === "login";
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
      aria-describedby={description ? descriptionId : undefined}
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
      className={`pass-motion-modal m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto overscroll-contain rounded-[24px] border-0 p-0 text-pass-navy shadow-pass-modal ${loginAppearance ? "bg-transparent backdrop:bg-pass-navy/15 backdrop:backdrop-blur-[8px]" : "bg-white backdrop:bg-pass-navy/70"} ${wide ? "max-w-[640px]" : "max-w-[540px]"}`}
    >
      <div
        className={
          loginAppearance
            ? "relative bg-white [mask-image:radial-gradient(circle_at_0_calc(100%_-_60px),transparent_8.75px,#000_9.25px),radial-gradient(circle_at_100%_calc(100%_-_60px),transparent_8.75px,#000_9.25px)] [mask-composite:intersect]"
            : "relative px-9 pt-14 pb-7 mobile:px-5 mobile:pt-12"
        }
      >
        <button
          type="button"
          onClick={close}
          aria-label="닫기"
          data-action="모달 닫기"
          className={`absolute z-10 flex size-10 items-center justify-center rounded-full border-0 ${loginAppearance ? "top-3 right-3 bg-transparent p-0 text-white hover:opacity-80" : "top-4 right-4 bg-pass-bg text-pass-muted hover:bg-pass-line"}`}
        >
          {loginAppearance ? (
            <img
              src="/images/design/login-close.svg"
              alt=""
              className="size-7"
            />
          ) : (
            <DemoIcon name="close" size={14} />
          )}
        </button>
        <div
          className={
            loginAppearance
              ? "border-0 border-b border-solid border-pass-line px-9 pt-8 pb-6 mobile:px-5"
              : ""
          }
        >
          <h2
            id={titleId}
            className={`m-0 font-display font-bold mobile:text-2xl ${loginAppearance ? "text-[32px]/[1.4]" : "mb-3 text-[30px]"}`}
          >
            {title}
          </h2>
          {description && (
            <p
              id={descriptionId}
              className="mt-1 mb-0 text-sm/[1.7] text-pass-secondary"
            >
              {description}
            </p>
          )}
        </div>
        {typeof children === "function" ? children(close) : children}
      </div>
    </dialog>
  );
}
