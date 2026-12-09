import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";

export type CountryOption = { code: string; code3: string; name: string };

export function useCountrySelect(
  value: string,
  options: CountryOption[],
  onChange: (value: string) => void
) {
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [activeCode, setActiveCode] = useState(value);
  const [placement, setPlacement] = useState({ above: false, maxHeight: 288 });
  const codes = ["", ...options.map(({ code }) => code)];
  const optionId = (code: string) => `${listId}-${code || "empty"}`;

  function close(restoreFocus = false) {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus({ preventScroll: true });
  }

  function show() {
    setActiveCode(codes.includes(value) ? value : "");
    setOpen(true);
    triggerRef.current?.focus({ preventScroll: true });
  }

  function select(code: string) {
    onChange(code);
    close(true);
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const index = Math.max(0, codes.indexOf(activeCode));
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp":
        event.preventDefault();
        if (!open) show();
        else {
          const direction = event.key === "ArrowDown" ? 1 : -1;
          setActiveCode(
            codes[(index + direction + codes.length) % codes.length]
          );
        }
        break;
      case "Home":
      case "End":
        event.preventDefault();
        setOpen(true);
        setActiveCode(event.key === "Home" ? "" : codes[codes.length - 1]);
        break;
      case "Enter":
      case " ":
        event.preventDefault();
        if (open) select(activeCode);
        else show();
        break;
      case "Escape":
        if (open) {
          event.preventDefault();
          close(true);
        }
        break;
      case "Tab":
        close();
        break;
    }
  }

  useLayoutEffect(() => {
    if (!open || !triggerRef.current || !listRef.current) return;
    const bounds = triggerRef.current.getBoundingClientRect();
    const below = window.innerHeight - bounds.bottom - 12;
    const above = bounds.top - 12;
    const desiredHeight = Math.min(288, listRef.current.scrollHeight);
    const placeAbove = below < desiredHeight && above > below;
    setPlacement({
      above: placeAbove,
      maxHeight: Math.max(44, Math.min(288, placeAbove ? above : below)),
    });
  }, [open, options.length]);

  useEffect(() => {
    if (open)
      document
        .getElementById(`${listId}-${activeCode || "empty"}`)
        ?.scrollIntoView({ block: "nearest" });
  }, [open, activeCode, listId]);

  useEffect(() => {
    if (!open) return;

    function onOutsidePointer(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !rootRef.current?.contains(event.target)
      )
        setOpen(false);
    }

    function onViewportChange(event: Event) {
      // 목록 내부 스크롤은 유지하고 페이지 이동·크기 변경 때만 닫는다.
      if (
        event.target instanceof Node &&
        rootRef.current?.contains(event.target)
      )
        return;
      setOpen(false);
    }

    document.addEventListener("pointerdown", onOutsidePointer);
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("scroll", onViewportChange, true);
    return () => {
      document.removeEventListener("pointerdown", onOutsidePointer);
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("scroll", onViewportChange, true);
    };
  }, [open]);

  return {
    rootRef,
    triggerRef,
    listRef,
    listId,
    open,
    activeCode,
    placement,
    optionId,
    onKeyDown,
    setActiveCode,
    select,
    close,
    toggle: () => (open ? close() : show()),
  };
}
