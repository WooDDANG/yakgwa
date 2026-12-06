import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import type { Country } from "../../features/countries/useCountries";

export function useCountrySelect(
  value: string,
  options: Country[],
  onChange: (value: string) => void
) {
  const listId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(value);
  const [position, setPosition] = useState({
    top: 0,
    left: 0,
    width: 192,
    maxHeight: 240,
  });

  function show() {
    setActive(value);
    setOpen(true);
  }

  function select(code: string) {
    onChange(code);
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const index = options.findIndex((country) => country.code === active);

    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp": {
        event.preventDefault();
        if (!open) {
          show();
          return;
        }
        const direction = event.key === "ArrowDown" ? 1 : -1;
        setActive(
          options[(index + direction + options.length) % options.length].code
        );
        break;
      }
      case "Home":
      case "End":
        event.preventDefault();
        setOpen(true);
        setActive(options[event.key === "Home" ? 0 : options.length - 1].code);
        break;
      case "Enter":
      case " ":
        event.preventDefault();
        if (open) select(active);
        else show();
        break;
      case "Escape":
        if (open) {
          event.preventDefault();
          setOpen(false);
        }
        break;
      case "Tab":
        setOpen(false);
        break;
      default: {
        if (
          event.ctrlKey ||
          event.metaKey ||
          event.altKey ||
          event.key.length !== 1
        )
          return;
        // 현재 가리키는 국가 다음부터 순환하며 찾아, 같은 글자를 반복하면 다음 일치 국가로 넘어간다.
        const match = options
          .map((_, offset) => options[(index + 1 + offset) % options.length])
          .find(
            (country) =>
              country.name.startsWith(event.key) ||
              country.code3.toLowerCase().startsWith(event.key.toLowerCase())
          );
        if (match) {
          event.preventDefault();
          setOpen(true);
          setActive(match.code);
        }
      }
    }
  }

  useLayoutEffect(() => {
    if (!open || !triggerRef.current || !listRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const viewportWidth = document.documentElement.clientWidth;
    const width = Math.min(192, viewportWidth - 16);
    const height = listRef.current.scrollHeight + 2;
    const below = window.innerHeight - rect.bottom - 20;
    const above = rect.top - 20;
    const placeAbove = height > below && above > below;
    const maxHeight = Math.max(0, placeAbove ? above : below);

    setPosition({
      width,
      maxHeight,
      left: Math.max(
        8,
        Math.min(
          rect.left + rect.width / 2 - width / 2,
          viewportWidth - width - 8
        )
      ),
      top: placeAbove
        ? Math.max(8, rect.top - Math.min(height, maxHeight) - 12)
        : rect.bottom + 12,
    });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    document
      .getElementById(`${listId}-${active}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [open, active, listId]);

  useEffect(() => {
    if (!open) return;

    function onOutsidePointer(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !triggerRef.current?.contains(event.target) &&
        !listRef.current?.contains(event.target)
      )
        setOpen(false);
    }

    function onViewportChange(event: Event) {
      if (
        event.target instanceof Node &&
        listRef.current?.contains(event.target)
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
    listId,
    triggerRef,
    listRef,
    open,
    active,
    position,
    setActive,
    select,
    onKeyDown,
    close: () => setOpen(false),
    toggle: () => (open ? setOpen(false) : show()),
  };
}
