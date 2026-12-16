import { fireEvent, render } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { useResultScroll } from "./useResultScroll";

function Panel() {
  return <div ref={useResultScroll(true)} data-testid="results" />;
}

afterEach(() => vi.unstubAllGlobals());

test("빠른 휠 입력도 화면을 그리기 전에 안내문 끝으로 제한한다", () => {
  const scrollTo = vi.fn();
  vi.stubGlobal("scrollTo", scrollTo);
  vi.stubGlobal("scrollY", 0);
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  const panel = render(<Panel />).getByTestId("results");
  panel.getBoundingClientRect = () =>
    new DOMRect(0, window.innerHeight + 70, 375, 670);
  expect(fireEvent.wheel(panel, { deltaY: 30 })).toBe(true);
  expect(fireEvent.wheel(panel, { deltaY: 600 })).toBe(false);
  expect(scrollTo).toHaveBeenCalledWith({ top: 70, behavior: "instant" });
});

test("안내문 끝에 닿은 동작과 관성을 막고 다음 세로 동작에만 이동한다", () => {
  const scrollTo = vi.fn();
  vi.stubGlobal("scrollTo", scrollTo);
  vi.stubGlobal("scrollY", 0);
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  const panel = render(<Panel />).getByTestId("results");
  const top = window.innerHeight + 150;
  panel.getBoundingClientRect = () =>
    new DOMRect(0, top - window.scrollY, 375, 670);
  const start = () =>
    fireEvent.touchStart(panel, { touches: [{ clientX: 180, clientY: 400 }] });
  start();
  for (const y of [320, 250, 150]) {
    vi.stubGlobal("scrollY", y);
    fireEvent.scroll(window);
  }
  fireEvent.touchMove(panel, { touches: [{ clientX: 180, clientY: 150 }] });
  expect(scrollTo).toHaveBeenCalledTimes(2);
  expect(scrollTo).toHaveBeenLastCalledWith({ top: 150, behavior: "instant" });
  fireEvent.touchEnd(panel);
  start();
  fireEvent.touchMove(panel, { touches: [{ clientX: 80, clientY: 395 }] });
  expect(scrollTo).toHaveBeenCalledTimes(2);
  fireEvent.touchEnd(panel);
  start();
  fireEvent.touchMove(panel, { touches: [{ clientX: 180, clientY: 300 }] });
  expect(scrollTo).toHaveBeenLastCalledWith({ top, behavior: "smooth" });
});
