import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { expect, test, vi } from "vitest";
import AdminLayout from "./AdminLayout";
import UsagePage from "./UsagePage";
import PoliciesPage from "./PoliciesPage";
import PolicyDetailPage from "./PolicyDetailPage";
import MetricsPage from "./MetricsPage";
import OverviewPage from "./OverviewPage";
import {
  dailyViews,
  periodTotals,
  policyRecords,
  queryRecords,
  systemMetrics,
  weeklyPolicyCounts,
} from "./adminData";

function openAdmin(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin" element={<AdminLayout />}>
          <Route index element={<OverviewPage />} />
          <Route path="usage" element={<UsagePage />} />
          <Route path="policies" element={<PoliciesPage />} />
          <Route path="policies/:id" element={<PolicyDetailPage />} />
          <Route path="metrics" element={<MetricsPage />} />
        </Route>
      </Routes>
    </MemoryRouter>
  );
}
test("검색 로그를 판정별로 필터링하고 선택한 기록 상세를 표시한다", () => {
  openAdmin("/admin/usage");
  fireEvent.click(screen.getByRole("button", { name: "반입 금지 85" }));
  const table = screen.getByRole("table");
  expect(within(table).getAllByText("반입 금지")).toHaveLength(5);
  expect(within(table).queryByText("반입 가능")).toBeNull();
  fireEvent.click(
    within(table).getAllByRole("button", { name: /검색 상세 보기/ })[0]!
  );
  const dialog = screen.getByRole("dialog", { name: "검색 기록 상세" });
  expect(within(dialog).getByText("이브 A정 (EVE A)")).toBeTruthy();
  expect(within(dialog).getByText("JPN → KOR")).toBeTruthy();
  expect(fetch).not.toHaveBeenCalled();
});
test("조회 기간과 페이지 이동은 표시 데이터에 반영된다", () => {
  openAdmin("/admin/usage");
  expect(screen.getByText("18.4k")).toBeTruthy();
  fireEvent.change(
    screen.getByRole("combobox", { name: "조회 결과 판정 비율 기간" }),
    { target: { value: "week" } }
  );
  expect(screen.getByText("101.2k")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "다음 페이지" }));
  expect(screen.getByText("2 / 155")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "확인 필요 193" }));
  expect(screen.getByText("1 / 39")).toBeTruthy();
});
test("검증되지 않은 수정안에는 승인과 거절을 허용하지 않는다", () => {
  openAdmin("/admin/policies/policy-1");
  expect(
    (screen.getByRole("button", { name: "승인" }) as HTMLButtonElement).disabled
  ).toBe(true);
  expect(
    (screen.getByRole("button", { name: "거절" }) as HTMLButtonElement).disabled
  ).toBe(true);
  expect(screen.getByText("승인할 수 없는 수정안입니다.")).toBeTruthy();
  expect(fetch).not.toHaveBeenCalled();
});
test("검증된 예시 수정안은 확인 후 승인되며 목록과 필터에 유지된다", () => {
  openAdmin("/admin/policies/policy-6");
  fireEvent.click(screen.getByRole("button", { name: "승인" }));
  expect(screen.getByRole("dialog", { name: "수정안 승인" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "승인 확인" }));
  expect(
    screen.getByRole("heading", { name: "AI 정책 유지보수 판단 기록" })
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "승인 완료 1" }));
  const table = screen.getByRole("table");
  expect(within(table).getAllByRole("row")).toHaveLength(2);
  expect(within(table).getByText("승인 완료")).toBeTruthy();
  // 승인은 예시 상태만 바꾼다. 서버 호출은 유지보수 실행 목록 조회뿐이다.
  for (const [url, init] of vi.mocked(fetch).mock.calls) {
    expect(String(url)).toContain("/maintenance-runs");
    expect(init?.method ?? "GET").toBe("GET");
  }
});
test("출처 재시도 상태는 관리자 화면 사이를 이동해도 유지된다", () => {
  openAdmin("/admin/metrics");
  fireEvent.click(screen.getByRole("button", { name: "재시도" }));
  expect(
    (screen.getByRole("button", { name: "재시도 중" }) as HTMLButtonElement)
      .disabled
  ).toBe(true);
  fireEvent.click(screen.getByRole("link", { name: "운영 현황 종합" }));
  expect(screen.getByText("호주 TGA 재시도 중")).toBeTruthy();
  fireEvent.click(screen.getByRole("link", { name: "시스템 운영 척도" }));
  expect(
    (screen.getByRole("button", { name: "재시도 중" }) as HTMLButtonElement)
      .disabled
  ).toBe(true);
  expect(fetch).not.toHaveBeenCalled();
});
test("시안의 요약 수치와 원본 예시 데이터 합계가 일치한다", () => {
  expect(systemMetrics.errors.reduce((sum, value) => sum + value, 0)).toBe(
    systemMetrics.errorCount
  );
  expect(
    systemMetrics.response.reduce((sum, value) => sum + value, 0) /
      systemMetrics.response.length
  ).toBe(182);
  expect(
    systemMetrics.confidence.reduce((sum, value) => sum + value, 0) /
      systemMetrics.confidence.length
  ).toBe(87);
  expect(systemMetrics.errorRate + systemMetrics.successRate).toBe(100);
  expect(periodTotals.week).toBe(
    dailyViews.slice(-7).reduce((sum, value) => sum + value, 0)
  );
  expect(
    weeklyPolicyCounts.reduce(
      (sum, item) => sum + item.applied + item.review + item.unchanged,
      0
    )
  ).toBe(
    policyRecords.filter((record) => Number(record.timestamp.slice(6, 8)) >= 8)
      .length
  );
  expect(
    policyRecords
      .filter((record) => record.confidence < 80)
      .every((record) => record.status === "review")
  ).toBe(true);
  expect(
    queryRecords.filter((record) => record.status === "allowed")
  ).toHaveLength(495);
  expect(
    queryRecords.filter((record) => record.status === "caution")
  ).toHaveLength(193);
  expect(
    queryRecords.filter((record) => record.status === "prohibited")
  ).toHaveLength(85);
});
