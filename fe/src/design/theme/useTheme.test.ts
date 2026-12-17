import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { useTheme } from "./useTheme";

afterEach(() => {
  vi.unstubAllGlobals();
});

test("선택한 테마를 복원하고 관리자·유지보수 화면에서는 해제한다", () => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: values.get.bind(values),
    setItem: values.set.bind(values),
  });
  const root = document.documentElement;
  const first = renderHook(() => useTheme("/lookup"));
  expect(root.dataset.theme).toBe("light");
  act(() => first.result.current.toggle());
  expect(root.dataset.theme).toBe("dark");
  first.unmount();
  expect(root.dataset.theme).toBeUndefined();
  const page = renderHook((path: string) => useTheme(path), {
    initialProps: "/history",
  });
  expect(root.dataset.theme).toBe("dark");
  for (const path of ["/admin", "/maintenance", "/maintenance/123"]) {
    page.rerender(path);
    expect(page.result.current.enabled).toBe(false);
    expect(root.dataset.theme).toBeUndefined();
    page.rerender("/results/123");
    expect(root.dataset.theme).toBe("dark");
  }
  act(() => page.result.current.toggle());
  expect(values.get("yakgwa.theme")).toBe("light");
});

test("브라우저 저장소가 차단돼도 테마를 바꿀 수 있다", () => {
  const denied = () => {
    throw new Error("저장소 접근 차단");
  };
  vi.stubGlobal("localStorage", { getItem: denied, setItem: denied });
  const page = renderHook(() => useTheme("/"));
  expect(page.result.current.dark).toBe(false);
  act(() => page.result.current.toggle());
  expect(page.result.current.dark).toBe(true);
});
