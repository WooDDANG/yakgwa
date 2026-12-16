import { useEffect, useRef } from "react";

/** 안내문과 결과 사이에서만 한 번의 세로 입력으로 다음 영역을 보여 준다. */
export function useResultScroll(mobile: boolean) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const panel = ref.current;
    if (!mobile || !panel) return;

    let touch: Touch | undefined;
    let touchStartY = 0;
    let touchHandled = false;
    let moving = false;
    let timer: number | undefined;
    let lastWheel = 0;
    let previousY = window.scrollY;
    let boundary: "notice" | "results" | null = null;

    // 기록 복귀 버튼이 올라올 때도 고정된 카드가 아닌 원래 시작점을 기준으로 한다.
    const anchor = panel.closest("[data-result-start]") ?? panel;
    const positions = () => {
      const results = window.scrollY + anchor.getBoundingClientRect().top;
      return { notice: Math.max(0, results - window.innerHeight), results };
    };

    function releaseAfterScroll() {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        moving = false;
      }, 140);
    }

    function go(top: number, smooth: boolean) {
      moving = smooth;
      if (smooth) releaseAfterScroll();
      else previousY = top;
      const reduced = window.matchMedia(
        "(prefers-reduced-motion: reduce)"
      ).matches;
      window.scrollTo({
        top,
        behavior: smooth && !reduced ? "smooth" : "instant",
      });
    }

    function onScroll() {
      const y = window.scrollY;
      const from = previousY;
      previousY = y;
      if (moving) return releaseAfterScroll();
      if (document.querySelector("dialog[open]")) return;
      const { notice, results } = positions();
      // 손을 뗀 뒤 남은 관성도 같은 제스처에 속한다.
      if (from < notice - 1 && y >= notice - 1) boundary = "notice";
      else if (from > results + 1 && y <= results + 1) boundary = "results";
      if (boundary === "notice" && y > notice + 1) go(notice, false);
      if (boundary === "results" && y < results - 1) go(results, false);
    }

    function handle(event: WheelEvent | TouchEvent, delta: number, y: number) {
      if (!event.cancelable || document.querySelector("dialog[open]")) return;
      const { notice, results } = positions();
      if (
        moving ||
        (boundary === "notice" && delta > 0 && window.scrollY >= notice - 1) ||
        (boundary === "results" && delta < 0 && window.scrollY <= results + 1)
      ) {
        event.preventDefault();
        return;
      }
      if (y < notice - 1 || y > results + 1) {
        // 경계를 넘는 입력은 브라우저가 다음 화면을 그리기 전에 멈춘다.
        const next = y + delta;
        if (y < notice && next >= notice) boundary = "notice";
        else if (y > results && next <= results) boundary = "results";
        else return;
        event.preventDefault();
        go(boundary === "notice" ? notice : results, false);
        return;
      }
      if (delta > 0 ? y >= results - 1 : y <= notice + 1) return;
      event.preventDefault();
      boundary = null;
      go(delta > 0 ? results : notice, true);
    }

    function wheel(event: WheelEvent) {
      if (event.ctrlKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX))
        return;
      if (event.timeStamp - lastWheel >= 140) boundary = null;
      else if (moving) releaseAfterScroll();
      lastWheel = event.timeStamp;
      const unit =
        event.deltaMode === 2
          ? window.innerHeight
          : event.deltaMode === 1
            ? 16
            : 1;
      handle(event, event.deltaY * unit, window.scrollY);
    }

    function start(event: TouchEvent) {
      touch = event.touches.length === 1 ? event.touches[0] : undefined;
      touchStartY = window.scrollY;
      touchHandled = false;
      boundary = null;
    }

    function resetBoundary() {
      boundary = null;
      previousY = window.scrollY;
    }

    function move(event: TouchEvent) {
      if (!touch || event.touches.length !== 1) return;
      if (touchHandled) {
        if (event.cancelable) event.preventDefault();
        return;
      }
      const dx = touch.clientX - event.touches[0].clientX;
      const dy = touch.clientY - event.touches[0].clientY;
      if (Math.abs(dx) >= Math.abs(dy)) {
        touch = undefined;
        return;
      }
      handle(event, dy, touchStartY);
      touchHandled = event.defaultPrevented;
    }

    window.addEventListener("resize", resetBoundary);
    window.addEventListener("keydown", resetBoundary);
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("wheel", wheel, { passive: false });
    window.addEventListener("touchstart", start, { passive: true });
    window.addEventListener("touchmove", move, { passive: false });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("resize", resetBoundary);
      window.removeEventListener("keydown", resetBoundary);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("wheel", wheel);
      window.removeEventListener("touchstart", start);
      window.removeEventListener("touchmove", move);
    };
  }, [mobile]);

  return ref;
}
