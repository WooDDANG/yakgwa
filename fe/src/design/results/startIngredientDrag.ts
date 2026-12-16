import type { PointerEvent as ReactPointerEvent } from "react";

/** 터치는 브라우저에 맡기고, 마우스로 주성분 목록을 끌 때 모달 본문을 이동한다. */
export function startIngredientDrag(event: ReactPointerEvent<HTMLDivElement>) {
  if (
    event.pointerType !== "mouse" ||
    event.button !== 0 ||
    !window.matchMedia("(max-width: 600px)").matches
  )
    return;

  const list = event.currentTarget;
  const body = list.closest<HTMLElement>("[data-modal-scroll]");
  if (!body || body.scrollHeight <= body.clientHeight) return;

  const startY = event.clientY;
  const startTop = body.scrollTop;
  list.setPointerCapture(event.pointerId);
  const move = (next: PointerEvent) => {
    if (next.pointerId === event.pointerId) {
      body.scrollTop = startTop + startY - next.clientY;
    }
  };
  list.addEventListener("pointermove", move);
  list.addEventListener(
    "lostpointercapture",
    () => {
      list.removeEventListener("pointermove", move);
    },
    { once: true }
  );
}
