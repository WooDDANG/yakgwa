import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import type { DemoMedication, DemoPass } from "../model/types";
import HistoryCard from "./HistoryCard";

function medication(
  id: string,
  status: DemoMedication["status"]
): DemoMedication {
  return {
    id,
    name: `약품 ${id}`,
    status,
    ingredient: "",
    unit: "",
    displayLabel: "",
    reason: "",
    nextAction: "",
    evidence: [],
  };
}

function showCard(medications: DemoMedication[]) {
  const pass: DemoPass = {
    id: "history-card",
    createdAt: "2026-12-15T00:00:00.000Z",
    trip: {
      mode: "detailed",
      origin: "KR",
      destination: "JP",
      purpose: "",
      stayDays: 0,
      startDate: "",
      items: medications.map(({ id }) => ({ medicationId: id, quantity: "" })),
    },
    medications,
  };
  const onOpen = vi.fn(() => pass);
  render(<HistoryCard pass={pass} index={0} onOpen={onOpen} />);
  const list = within(screen.getByRole("list", { name: "검색한 의약품 목록" }));
  return { pass, onOpen, list };
}

test.each([
  [1, ["약품 A반입 가능"]],
  [2, ["약품 B성분 주의", "약품 A반입 가능"]],
  [3, ["약품 C반입 불가", "약품 B성분 주의", "약품 A반입 가능"]],
])("약품이 %s개여도 금지·주의·가능 순으로 모두 표시한다", (count, expected) => {
  const medications = [
    medication("A", "NO_RESTRICTION_FOUND"),
    medication("B", "APPROVAL_REQUIRED"),
    medication("C", "PROHIBITED"),
  ].slice(0, count);
  const { list } = showCard(medications);
  expect(list.getAllByRole("listitem").map((item) => item.textContent)).toEqual(
    expected
  );
  expect(screen.getByText(`총 ${count}종`)).toBeTruthy();
});

test("4개부터 금지와 주의 약품을 우선 정렬해 전체 표시하고 판단 보류도 성분 주의로 표시한다", () => {
  const { list, pass, onOpen } = showCard([
    medication("A", "NO_RESTRICTION_FOUND"),
    medication("B", "UNKNOWN"),
    medication("C", "PROHIBITED"),
    medication("D", "APPROVAL_REQUIRED"),
  ]);
  expect(list.getAllByRole("listitem").map((item) => item.textContent)).toEqual(
    ["약품 C반입 불가", "약품 B성분 주의", "약품 D성분 주의", "약품 A반입 가능"]
  );
  expect(screen.getByText("총 4종")).toBeTruthy();
  expect(
    within(screen.getByRole("list", { name: "판정 상태별 약품 수" }))
      .getAllByRole("listitem")
      .map((item) => item.textContent)
  ).toEqual(["반입 불가1개", "성분 주의2개", "반입 가능1개"]);
  fireEvent.click(screen.getByRole("button", { name: /결과 다시 보기/ }));
  expect(onOpen).toHaveBeenCalledOnce();
  expect(pass.medications.map(({ id }) => id)).toEqual(["A", "B", "C", "D"]);
  expect(pass.trip.items).toHaveLength(4);
});

test("주의보다 우선순위가 낮은 반입 가능 약품도 같은 상태끼리는 기존 순서를 유지한다", () => {
  const { list } = showCard([
    medication("A", "NO_RESTRICTION_FOUND"),
    medication("B", "NO_RESTRICTION_FOUND"),
    medication("C", "APPROVAL_REQUIRED"),
    medication("D", "PROHIBITED"),
    medication("E", "NO_RESTRICTION_FOUND"),
  ]);
  expect(list.getAllByRole("listitem").map((item) => item.textContent)).toEqual(
    [
      "약품 D반입 불가",
      "약품 C성분 주의",
      "약품 A반입 가능",
      "약품 B반입 가능",
      "약품 E반입 가능",
    ]
  );
  expect(screen.getByText("총 5종")).toBeTruthy();
});
