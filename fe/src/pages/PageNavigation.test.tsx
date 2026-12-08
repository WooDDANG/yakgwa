import { fireEvent, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { jsonResponse, onApi } from "../test/apiMock";
import { renderApp } from "../test/render";

test("하단 이동 막대의 점검 탭으로 규정 유지보수 실행 화면에 들어간다", async () => {
  onApi("GET /api/maintenance-runs", () => jsonResponse({ runs: [] }));
  renderApp("/guide");

  const nav = screen.getByRole("navigation", { name: "페이지 이동" });
  fireEvent.click(nav.querySelector('a[href="/maintenance"]')!);

  expect(
    await screen.findByText("아직 실행한 규정 변경 확인이 없습니다.")
  ).toBeTruthy();
});
