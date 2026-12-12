import { useEffect } from "react";
import type { RefObject } from "react";

const fieldSelector =
  'input:not([type]), input[type="text"], input[type="email"], input[type="password"], input[type="search"], input[type="number"], input[type="date"], textarea, select';

// 입력값과 이벤트 전파를 바꾸지 않고 장식만 추가한다.
export function useControlMotion(
  ref: RefObject<HTMLDivElement | null>,
  routeKey: string
) {
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const active = new Map<HTMLButtonElement, () => void>();

    function updateField(event: Event) {
      const field = event.target;
      if (!(
        field instanceof HTMLInputElement ||
        field instanceof HTMLTextAreaElement ||
        field instanceof HTMLSelectElement
      ))
        return;
      if (!field.matches(fieldSelector)) return;
      field.dataset.motionFilled = field.value.length > 0 ? "true" : "false";
    }
    root
      .querySelectorAll<
        HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
      >(fieldSelector)
      .forEach((field) => {
        field.dataset.motionFilled = field.value.length > 0 ? "true" : "false";
      });

    function activate(event: Event) {
      if (!(event instanceof MouseEvent) || !(event.target instanceof Element))
        return;
      const button = event.target.closest<HTMLButtonElement>("button");
      if (
        !button ||
        !root!.contains(button) ||
        button.disabled ||
        button.dataset.motion === "none"
      )
        return;
      active.get(button)?.();
      button.dataset.buttonActivated = "true";
      const originalPosition = button.style.position;
      let changedPosition = false;
      let overlay: HTMLSpanElement | null = null;
      let activationTimer: number | undefined;
      let cleanupTimer: number | undefined;
      const cleanup = () => {
        window.clearTimeout(activationTimer);
        window.clearTimeout(cleanupTimer);
        overlay?.remove();
        delete button.dataset.buttonActivated;
        if (changedPosition && button.style.position === "relative")
          button.style.position = originalPosition;
        active.delete(button);
      };
      active.set(button, cleanup);
      activationTimer = window.setTimeout(() => {
        delete button.dataset.buttonActivated;
      }, 180);
      cleanupTimer = window.setTimeout(cleanup, 550);

      if (reduced?.matches) return;
      const bounds = button.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;
      if (getComputedStyle(button).position === "static") {
        button.style.position = "relative";
        changedPosition = true;
      }
      const width = button.offsetWidth || bounds.width;
      const height = button.offsetHeight || bounds.height;
      const x =
        event.detail === 0
          ? width / 2
          : ((event.clientX - bounds.left) * width) / bounds.width;
      const y =
        event.detail === 0
          ? height / 2
          : ((event.clientY - bounds.top) * height) / bounds.height;
      const diameter =
        Math.hypot(Math.max(x, width - x), Math.max(y, height - y)) * 2;
      overlay = document.createElement("span");
      overlay.className = "pass-button-ripple-clip";
      overlay.setAttribute("aria-hidden", "true");
      const ripple = document.createElement("span");
      ripple.className = "pass-button-ripple";
      ripple.style.setProperty("--ripple-x", x + "px");
      ripple.style.setProperty("--ripple-y", y + "px");
      ripple.style.setProperty("--ripple-size", diameter + "px");
      overlay.append(ripple);
      button.append(overlay);
    }

    function clearEffects() {
      [...active.values()].forEach((cleanup) => cleanup());
    }
    function onPreferenceChange() {
      if (reduced?.matches) clearEffects();
    }
    function onVisibilityChange() {
      if (document.hidden) clearEffects();
    }
    root.addEventListener("click", activate);
    root.addEventListener("input", updateField);
    root.addEventListener("change", updateField);
    root.addEventListener("focusin", updateField);
    reduced?.addEventListener("change", onPreferenceChange);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      clearEffects();
      root.removeEventListener("click", activate);
      root.removeEventListener("input", updateField);
      root.removeEventListener("change", updateField);
      root.removeEventListener("focusin", updateField);
      reduced?.removeEventListener("change", onPreferenceChange);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [ref, routeKey]);
}
