import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { expect, test } from "vitest";
import { policyStatusOf } from "../../features/maintenance/adminPolicy";
import type { MaintenanceRunSummary } from "../../features/maintenance/types";
import { jsonResponse, onApi } from "../../test/apiMock";
import MaintenanceRunLog from "./MaintenanceRunLog";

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

test("실행 결과를 관리자 목록 상태로 옮기고 진행 중인 실행은 뺀다", () => {
  expect(policyStatusOf(run("a"))).toBe("unchanged");
  expect(policyStatusOf(run("b", { result: "VALIDATED" }))).toBe("review");
  expect(policyStatusOf(run("c", { result: "FAILED" }))).toBe("review");
  expect(policyStatusOf(run("d", { status: "ERROR", result: null }))).toBe(
    "review"
  );
  expect(policyStatusOf(run("e", { status: "RUNNING", result: null }))).toBe(
    null
  );
});

test("완료된 실행만 상태와 상세 링크로 보여 준다", async () => {
  onApi("GET /api/maintenance-runs", () =>
    jsonResponse({
      runs: [
        run("run-1", { title: "일본 고시 개정", result: "ESCALATED" }),
        run("run-2", { status: "RUNNING", result: null }),
      ],
    })
  );
  render(
    <MemoryRouter>
      <MaintenanceRunLog />
    </MemoryRouter>
  );
  const row = (await screen.findByText("일본 고시 개정")).closest("tr")!;
  expect(within(row).getAllByText("검토 필요")).toHaveLength(2);
  expect(
    within(row)
      .getByRole("link", { name: "실행 run-1 상세 보기" })
      .getAttribute("href")
  ).toBe("/admin/policies/run-1");
  expect(screen.queryByText("run-2")).toBeNull();
});
