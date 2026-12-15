import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { expect, test } from "vitest";
import { DemoProvider } from "../model/DemoProvider";
import { demoMedications } from "../model/fixtures";
import { useDemo } from "../model/useDemo";
import HistoryCounts from "./HistoryCounts";
import HistoryPage from "./HistoryPage";

function SavedResult() {
  const { result, histories } = useDemo();
  return <output>{JSON.stringify({ result, count: histories.length })}</output>;
}

function HistoryExample() {
  const { session, login } = useDemo();
  if (session !== "member")
    return <button onClick={() => login()}>기록 예시 열기</button>;
  return (
    <Routes>
      <Route path="/history" element={<HistoryPage />} />
      <Route path="/results" element={<SavedResult />} />
    </Routes>
  );
}

test("기록의 결과 다시 보기는 저장된 여정과 약 목록을 복원하며 새 기록이나 API 요청을 만들지 않는다", () => {
  render(
    <MemoryRouter initialEntries={["/history"]}>
      <DemoProvider>
        <HistoryExample />
      </DemoProvider>
    </MemoryRouter>
  );
  fireEvent.click(screen.getByRole("button", { name: "기록 예시 열기" }));
  expect(screen.getByRole("heading", { name: "이전 검색 기록" })).toBeTruthy();
  const records = within(
    screen.getByRole("region", { name: "조회 기록 목록" })
  ).getAllByRole("article");
  expect(records).toHaveLength(6);
  expect(screen.queryByRole("button", { name: /삭제/ })).toBeNull();
  const first = within(records[0]);
  expect(first.getByText("KOR")).toBeTruthy();
  expect(first.getByText("JPN")).toBeTruthy();
  fireEvent.click(first.getByRole("button", { name: /결과 다시 보기/ }));
  const saved = JSON.parse(screen.getByRole("status").textContent ?? "{}");
  expect(saved.count).toBe(6);
  expect(saved.result.id).toBe("demo-history-0");
  expect(saved.result.trip.origin).toBe("KR");
  expect(saved.result.trip.destination).toBe("JP");
  expect(saved.result.trip.items).toEqual([
    { medicationId: "sample-a", quantity: "10" },
    { medicationId: "sample-b", quantity: "24" },
    { medicationId: "sample-c", quantity: "10" },
  ]);
  expect(fetch).not.toHaveBeenCalled();
});

test("기록의 성분 주의 개수에는 승인 필요와 판단 보류를 함께 집계한다", () => {
  render(<HistoryCounts medications={demoMedications} />);
  const counts = within(
    screen.getByRole("list", { name: "판정 상태별 약품 수" })
  ).getAllByRole("listitem");
  expect(counts.map((item) => item.textContent)).toEqual([
    "반입 불가1개",
    "성분 주의2개",
    "반입 가능1개",
  ]);
});
