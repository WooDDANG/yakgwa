import { useEffect, useRef, useState } from "react";

export function useCardPaging(count: number) {
  const listRef = useRef<HTMLElement>(null);
  const indexRef = useRef(0);
  const [index, setIndex] = useState(0);
  const [mobile, setMobile] = useState(false);
  const current = Math.min(index, Math.max(0, count - 1));

  function resetPage() {
    indexRef.current = 0;
    setIndex(0);
    if (listRef.current) listRef.current.scrollLeft = 0;
  }

  useEffect(() => {
    const list = listRef.current;
    const media = window.matchMedia?.("(max-width: 600px)");
    if (!list || !media) return;

    function align() {
      if (!list || !media) return;
      setMobile(media.matches);
      const next = Math.min(indexRef.current, Math.max(0, count - 1));
      indexRef.current = next;
      setIndex(next);
      list.scrollLeft = media.matches ? next * list.clientWidth : 0;
    }

    align();
    media.addEventListener("change", align);
    window.addEventListener("resize", align);
    return () => {
      media.removeEventListener("change", align);
      window.removeEventListener("resize", align);
    };
  }, [count]);

  function updatePage() {
    const list = listRef.current;
    if (!mobile || !list?.clientWidth) return;
    const next = Math.max(
      0,
      Math.min(count - 1, Math.round(list.scrollLeft / list.clientWidth))
    );
    indexRef.current = next;
    setIndex(next);
  }

  function goToPage(target: number) {
    const list = listRef.current;
    if (!mobile || !list) return;
    const next = Math.max(0, Math.min(count - 1, target));
    indexRef.current = next;
    setIndex(next);
    list.scrollTo({
      left: next * list.clientWidth,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
  }

  function movePage(direction: number) {
    goToPage(current + direction);
  }

  return {
    listRef,
    current,
    mobile,
    updatePage,
    movePage,
    goToPage,
    resetPage,
  };
}
