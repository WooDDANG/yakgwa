import { afterEach, expect, test, vi } from "vitest";
import { createModalMotion } from "./modal-motion";

afterEach(() => {
  vi.useRealTimers();
});

test.each(["300ms", ".3s"])(
  "CSS 시간이 %s여도 닫기 전환 300ms가 끝날 때까지 모달을 유지한다",
  async (cssTime) => {
    vi.useFakeTimers();
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    const dialog = document.createElement("dialog");
    const onClosed = vi.fn();
    vi.spyOn(window, "getComputedStyle").mockReturnValue({
      opacity: "1",
      transform: "none",
      getPropertyValue: (name: string) =>
        name.includes("duration") ? cssTime : "",
    } as CSSStyleDeclaration);
    dialog.animate = vi.fn((_frames, options) => {
      const duration = (options as KeyframeAnimationOptions).duration as number;
      let finish = () => {};
      const finished = new Promise<Animation>((resolve) => {
        finish = () => resolve(animation);
      });
      const timer = setTimeout(() => finish(), duration);
      const animation = {
        finished,
        cancel: () => clearTimeout(timer),
        finish: () => {
          clearTimeout(timer);
          finish();
        },
      } as Animation;
      return animation;
    });
    const motion = createModalMotion(dialog, onClosed);
    try {
      motion.open();
      await vi.advanceTimersByTimeAsync(300);
      motion.close();
      await vi.advanceTimersByTimeAsync(299);
      expect(dialog.open).toBe(true);
      expect(onClosed).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(dialog.open).toBe(false);
      expect(onClosed).toHaveBeenCalledTimes(1);
    } finally {
      motion.dispose();
    }
  }
);
