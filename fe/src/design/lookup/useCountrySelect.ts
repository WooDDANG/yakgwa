import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";

export type CountryOption = { code: string; code3: string; name: string };

function visibleScrollBounds(trigger: HTMLButtonElement) {
  const region = trigger.closest<HTMLElement>("[data-lookup-scroll]");
  const bounds = region?.getBoundingClientRect();
  return {
    top: Math.max(0, bounds?.top ?? 0),
    bottom: Math.min(window.innerHeight, bounds?.bottom ?? window.innerHeight),
  };
}

function calculatePlacement(
  bounds: Pick<DOMRect, "top" | "bottom">,
  scrollHeight: number,
  visibleBounds: { top: number; bottom: number }
) {
  const below = visibleBounds.bottom - bounds.bottom - 12;
  const above = bounds.top - visibleBounds.top - 12;
  const placeAbove = below < Math.min(288, scrollHeight) && above > below;
  return {
    above: placeAbove,
    maxHeight: Math.max(44, Math.min(288, placeAbove ? above : below)),
  };
}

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
    setPlacement(
      calculatePlacement(
        bounds,
        listRef.current.scrollHeight,
        visibleScrollBounds(triggerRef.current)
      )
    );
  }, [open, options.length]);

  useEffect(() => {
    if (!open) return;
    const list = listRef.current;
    const option = document.getElementById(
      `${listId}-${activeCode || "empty"}`
    );
    if (!list || !option) return;
    // 페이지 위치를 유지하면서 활성 항목이 보이도록 목록 내부만 스크롤한다.
    const listBounds = list.getBoundingClientRect();
    const optionBounds = option.getBoundingClientRect();
    if (optionBounds.top < listBounds.top)
      list.scrollTop -= listBounds.top - optionBounds.top;
    else if (optionBounds.bottom > listBounds.bottom)
      list.scrollTop += optionBounds.bottom - listBounds.bottom;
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
      if (
        event.target instanceof Node &&
        listRef.current?.contains(event.target)
      )
        return;
      const trigger = triggerRef.current;
      const list = listRef.current;
      if (!trigger || !list) return;
      const bounds = trigger.getBoundingClientRect();
      const visibleBounds = visibleScrollBounds(trigger);
      if (
        bounds.bottom < visibleBounds.top ||
        bounds.top > visibleBounds.bottom
      ) {
        setOpen(false);
        return;
      }
      // 페이지가 움직여도 선택을 취소하지 않고 보이는 공간에 목록을 맞춘다.
      setPlacement(
        calculatePlacement(bounds, list.scrollHeight, visibleBounds)
      );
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
