import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import DemoIcon from "./DemoIcon";
import DesignPattern from "./DesignPattern";
import { createModalMotion } from "./modal-motion";
import "./modal-motion.css";

export default function DesignModal({
  title,
  children,
  onClose,
  wide = false,
  appearance = "standard",
  closeVariant = "default",
  inlineHeaderClose = false,
  titleClassName = "",
  description,
  footer,
  dialogClassName = "",
  nonBlocking = false,
}: {
  title: string;
  children: ReactNode | ((close: () => void) => ReactNode);
  onClose: () => void;
  wide?: boolean;
  appearance?: "standard" | "login" | "result";
  closeVariant?: "default" | "login";
  inlineHeaderClose?: boolean;
  titleClassName?: string;
  description?: string;
  footer?: ReactNode | ((close: () => void) => ReactNode);
  dialogClassName?: string;
  nonBlocking?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const motionRef = useRef<ReturnType<typeof createModalMotion> | null>(null);
  const closeRef = useRef(onClose);
  const pressedOutside = useRef(false);
  const titleId = useId();
  const descriptionId = useId();
  const loginAppearance = appearance === "login";
  const resultAppearance = appearance === "result";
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

  useEffect(() => {
    const dialog = ref.current;
    if (!nonBlocking || !dialog || !dialog.open) return;
    document.body.style.overflow = "";
    dialog.close();
    dialog.show();
  }, [nonBlocking]);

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
      className={`pass-motion-modal m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overscroll-contain border-0 p-0 text-pass-ink shadow-pass-modal ${resultAppearance ? "pass-result-modal overflow-hidden rounded-2xl bg-pass-panel backdrop:bg-pass-navy/70 backdrop:[backdrop-filter:none]!" : loginAppearance ? "overflow-y-auto rounded-[24px] bg-transparent backdrop:bg-pass-navy/15" : "overflow-y-auto rounded-[24px] bg-pass-panel backdrop:bg-pass-navy/70"} ${wide || resultAppearance ? "max-w-[640px]" : "max-w-[540px]"} ${dialogClassName}`}
    >
      <div
        className={
          resultAppearance
            ? "relative isolate box-border flex max-h-[calc(100dvh-2rem)] min-h-0 flex-col px-9 pt-7 mobile:px-4 mobile:pt-5"
            : loginAppearance
              ? "relative bg-pass-panel [mask-image:radial-gradient(circle_at_0_calc(100%_-_60px),transparent_8.75px,#000_9.25px),radial-gradient(circle_at_100%_calc(100%_-_60px),transparent_8.75px,#000_9.25px)] [mask-composite:intersect]"
              : inlineHeaderClose
                ? "relative px-9 pt-7 pb-7 mobile:px-5 mobile:pt-5"
                : "relative px-9 pt-14 pb-7 mobile:px-5 mobile:pt-12"
        }
      >
        {resultAppearance && <DesignPattern tone="paper" />}
        {!resultAppearance && !inlineHeaderClose && (
          <button
            type="button"
            onClick={close}
            aria-label="닫기"
            data-action="모달 닫기"
            className={`absolute z-10 flex size-10 items-center justify-center rounded-full border-0 ${loginAppearance || closeVariant === "login" ? "top-3 right-3 bg-transparent p-0 text-white hover:opacity-80" : "top-4 right-4 bg-pass-bg text-pass-muted hover:bg-pass-line"}`}
          >
            {loginAppearance || closeVariant === "login" ? (
              <img
                src="/images/design/login-close.svg"
                alt=""
                className="size-7"
              />
            ) : (
              <DemoIcon name="close" size={14} />
            )}
          </button>
        )}
        <div
          className={
            loginAppearance
              ? "border-0 border-b border-solid border-pass-line px-9 pt-8 pb-6 mobile:px-5"
              : resultAppearance
                ? "shrink-0"
                : inlineHeaderClose
                  ? "mb-4 flex items-center justify-between gap-3"
                  : ""
          }
        >
          <h2
            id={titleId}
            className={`m-0 font-display font-bold mobile:text-2xl ${resultAppearance ? "mb-5 text-center text-2xl/[1.5]" : loginAppearance ? "text-[32px]/[1.4]" : inlineHeaderClose ? "text-[30px]/[1.3]" : "mb-3 text-[30px]"} ${titleClassName}`}
          >
            {title}
          </h2>
          {inlineHeaderClose && (
            <button
              type="button"
              onClick={close}
              aria-label="닫기"
              data-action="모달 닫기"
              className={`flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 ${closeVariant === "login" ? "bg-transparent p-0 text-white hover:opacity-80" : "bg-pass-bg text-pass-muted hover:bg-pass-line"}`}
            >
              {closeVariant === "login" ? (
                <img
                  src="/images/design/login-close.svg"
                  alt=""
                  className="size-7"
                />
              ) : (
                <DemoIcon name="close" size={14} />
              )}
            </button>
          )}
          {description && (
            <p
              id={descriptionId}
              className="mt-1 mb-0 text-sm/[1.7] text-pass-secondary"
            >
              {description}
            </p>
          )}
        </div>
        {resultAppearance ? (
          <div
            data-modal-scroll
            className="min-h-0 overflow-y-auto overscroll-contain [scrollbar-width:thin]"
          >
            {typeof children === "function" ? children(close) : children}
          </div>
        ) : typeof children === "function" ? (
          children(close)
        ) : (
          children
        )}
        {footer && (
          <div className="shrink-0">
            {typeof footer === "function" ? footer(close) : footer}
          </div>
        )}
      </div>
    </dialog>
  );
}
