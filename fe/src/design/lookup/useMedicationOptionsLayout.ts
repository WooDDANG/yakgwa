import { useEffect, useLayoutEffect, useRef, useState } from "react";

export function useMedicationOptionsLayout(
  open: boolean,
  resultCount: number,
  active: number,
  setOpen: (open: boolean) => void
) {
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [placement, setPlacement] = useState({ above: false, maxHeight: 240 });

  useLayoutEffect(() => {
    const input = inputRef.current;
    const list = listRef.current;
    if (!open || !input || !list) return;
    const region = input.closest<HTMLElement>("[data-lookup-scroll]");

    function updatePlacement() {
      const trigger = input!.getBoundingClientRect();
      const bounds = region?.getBoundingClientRect();
      const top = Math.max(0, bounds?.top ?? 0);
      const bottom = Math.min(
        window.innerHeight,
        bounds?.bottom ?? window.innerHeight
      );
      if (!trigger.height || bottom <= top) return;
      if (trigger.bottom <= top || trigger.top >= bottom) {
        setOpen(false);
        return;
      }
      // 입력과 목록 사이, 목록과 티켓 경계에 각각 8px 여백을 둔다.
      const above = Math.max(0, trigger.top - top - 16);
      const below = Math.max(0, bottom - trigger.bottom - 16);
      const desiredHeight = Math.min(240, list!.scrollHeight + 2);
      const placeAbove = below < desiredHeight && above > below;
      const maxHeight = Math.min(240, placeAbove ? above : below);
      setPlacement((previous) =>
        previous.above === placeAbove && previous.maxHeight === maxHeight
          ? previous
          : { above: placeAbove, maxHeight }
      );
    }

    function onScroll(event: Event) {
      if (event.target instanceof Node && list!.contains(event.target)) return;
      updatePlacement();
    }

    updatePlacement();
    window.addEventListener("resize", updatePlacement);
    window.addEventListener("scroll", onScroll, true);
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(updatePlacement);
    observer?.observe(input);
    if (region) observer?.observe(region);
    const step = input.closest(".pass-lookup-item");
    if (step) observer?.observe(step);
    return () => {
      window.removeEventListener("resize", updatePlacement);
      window.removeEventListener("scroll", onScroll, true);
      observer?.disconnect();
    };
  }, [open, resultCount, setOpen]);

  useEffect(() => {
    if (!open) return;
    const list = listRef.current;
    const option = list?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!list || !option) return;
    const listBounds = list.getBoundingClientRect();
    const optionBounds = option.getBoundingClientRect();
    // 방향키로 이동한 항목만 목록 안에서 스크롤하고 티켓 위치는 유지한다.
    if (optionBounds.top < listBounds.top)
      list.scrollTop -= listBounds.top - optionBounds.top;
    else if (optionBounds.bottom > listBounds.bottom)
      list.scrollTop += optionBounds.bottom - listBounds.bottom;
  }, [open, active, placement.above, placement.maxHeight]);

  return { inputRef, listRef, placement };
}
