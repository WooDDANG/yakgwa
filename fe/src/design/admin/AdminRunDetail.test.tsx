import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { expect, test } from "vitest";
import type { MaintenanceRunDetail } from "../../features/maintenance/types";
import { jsonResponse, onApi } from "../../test/apiMock";
import AdminLayout from "./AdminLayout";
import PolicyDetailPage from "./PolicyDetailPage";

const run: MaintenanceRunDetail = {
  runId: "run-1",
  title: "일본 고시 개정",
  status: "DONE",
  result: "ESCALATED",
  inputKind: "official_sources",
  target: "backend",
  errorMessage: null,
  startedAt: "2026-12-08T01:00:00.000Z",
  finishedAt: "2026-12-08T01:05:00.000Z",
  latestStage: "CHECKING_SOURCES",
  applyModes: [],
  events: [
    {
      seq: 1,
      at: "2026-12-08T01:00:00.000Z",
      stage: "CHECKING_SOURCES",
      message: "공식 출처 1곳을 수집한다",
    },
  ],
  report: null,
  reportText: "텍스트 보고서",
  proposals: [],
  sourceChecks: [
    {
      sourceId: "jp-src",
      authority: "후생노동성",
      status: "changed",
      statusLabel: "바뀜",
      versionLabel: "v2 → v3",
      summary: null,
      findings: [
        {
          meaningChanged: true,
          locator: "line:29",
          previousText: "up to 2 month supply",
          currentText: "up to 1 month supply",
          currentTextKo: null,
          reason: null,
          applyMode: "DATA",
          applyModeLabel: "데이터 수정",
        },
      ],
    },
  ],
  sourceChecksOverview: "공식 출처 1곳을 점검했어요.",
  revalidates: null,
};

function open(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin" element={<AdminLayout />}>
          <Route path="policies/:id" element={<PolicyDetailPage />} />
        </Route>
      </Routes>
    </MemoryRouter>
  );
}

test("실제 실행 ID로 열면 기존 상세 구성에 실행 내용을 채운다", async () => {
  onApi("GET /api/maintenance-runs/:runId", () => jsonResponse(run));
  open("/admin/policies/run-1");
  expect(
    await screen.findByRole("heading", { name: "일본 고시 개정" })
  ).toBeTruthy();
  for (const title of ["로그 정보", "진행 기록", "변경 내용", "변경 보고서"]) {
    expect(screen.getByRole("heading", { name: title })).toBeTruthy();
  }
  expect(screen.getByText("공식 출처 1곳을 수집한다")).toBeTruthy();
  expect(screen.getByText("텍스트 보고서")).toBeTruthy();
});

test("없는 실행이면 찾을 수 없다고 안내한다", async () => {
  onApi("GET /api/maintenance-runs/:runId", () =>
    jsonResponse({ error: "not found" }, 404)
  );
  open("/admin/policies/nope");
  expect(
    await screen.findByRole("heading", {
      name: "정책 기록을 찾을 수 없습니다.",
    })
  ).toBeTruthy();
});

test("변경 내용은 삭제 빨강·추가 초록 줄로 보이고 위치는 변경 줄에 붙는다", async () => {
  onApi("GET /api/maintenance-runs/:runId", () => jsonResponse(run));
  open("/admin/policies/run-1");
  const del = await screen.findByText("up to 2 month supply");
  expect(del.closest("del")).toBeTruthy();
  expect(screen.getByText("up to 1 month supply").closest("ins")).toBeTruthy();
  expect(screen.getByText("변경 (line:29)")).toBeTruthy();
  expect(screen.queryByText("이전")).toBeNull();
});
