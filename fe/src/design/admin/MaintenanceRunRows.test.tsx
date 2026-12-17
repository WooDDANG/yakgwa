import { render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { expect, test } from "vitest";
import { policyRecordOf } from "../../features/maintenance/adminPolicy";
import type { MaintenanceRunSummary } from "../../features/maintenance/types";
import { jsonResponse, onApi } from "../../test/apiMock";
import AdminLayout from "./AdminLayout";
import PoliciesPage from "./PoliciesPage";

function run(
  runId: string,
  change: Partial<MaintenanceRunSummary> = {}
): MaintenanceRunSummary {
  return {
    runId,
    title: null,
    status: "DONE",
    result: "NO_CHANGE",
    inputKind: null,
    target: null,
    errorMessage: null,
    startedAt: "2026-12-08T01:00:00.000Z",
    finishedAt: null,
    latestStage: null,
    applyModes: [],
    ...change,
  };
}

test("실행 결과를 관리자 목록 행으로 옮기고 진행 중인 실행은 뺀다", () => {
  expect(policyRecordOf(run("a"))?.status).toBe("unchanged");
  expect(policyRecordOf(run("b", { result: "VALIDATED" }))?.status).toBe(
    "review"
  );
  expect(policyRecordOf(run("c", { result: "FAILED" }))?.status).toBe("review");
  expect(
    policyRecordOf(run("d", { status: "ERROR", result: null }))?.status
  ).toBe("review");
  expect(
    policyRecordOf(run("e", { status: "RUNNING", result: null }))
  ).toBeNull();
});

test("기존 정책 표에 실제 실행이 같은 화살표 링크로 들어간다", async () => {
  onApi("GET /api/maintenance-runs", () =>
    jsonResponse({
      runs: [run("run-1", { title: "일본 고시 개정", result: "ESCALATED" })],
    })
  );
  render(
    <MemoryRouter initialEntries={["/admin/policies"]}>
      <Routes>
        <Route path="/admin" element={<AdminLayout />}>
          <Route path="policies" element={<PoliciesPage />} />
        </Route>
      </Routes>
    </MemoryRouter>
  );
  const row = (await screen.findByText("일본 고시 개정")).closest("tr")!;
  expect(within(row).getByText("검토 필요")).toBeTruthy();
  expect(
    within(row)
      .getByRole("link", { name: "— 정책 상세 보기" })
      .getAttribute("href")
  ).toBe("/admin/policies/run-1");
});
