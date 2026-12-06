import { screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { renderApp } from "./test/render";

test("메인 화면에서 출입국 의약품 반입 조회를 시작할 수 있다", async () => {
  renderApp();

  expect(
    screen.getByRole("heading", { level: 1, name: "출입국 의약품 반입 조회" })
  ).toBeTruthy();
  expect(
    await screen.findByRole("combobox", { name: "도착 국가" })
  ).toBeTruthy();
  expect(
    screen.getByRole("searchbox", { name: "약 이름 또는 성분 검색" })
  ).toBeTruthy();
  expect(screen.getByRole("button", { name: "조회" })).toBeTruthy();
});
