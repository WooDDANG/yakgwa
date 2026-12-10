import { outcomeOf } from "../features/maintenance/format";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { pollIntervalMs } from "../features/maintenance/format";
import type {
  MaintenanceRunDetail,
  MaintenanceRunSummary,
} from "../features/maintenance/types";
import { fetchMock, jsonResponse, onApi, requestsTo } from "../test/apiMock";
import { renderApp } from "../test/render";

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => {
  vi.useRealTimers();
});

function summary(
  runId: string,
  change: Partial<MaintenanceRunSummary> = {}
): MaintenanceRunSummary {
  return {
    runId,
    title: null,
    status: "DONE",
    result: "NO_CHANGE",
    inputKind: "official_sources",
    target: "backend",
    errorMessage: null,
    startedAt: "2026-12-08T01:00:00.000Z",
    finishedAt: "2026-12-08T01:05:00.000Z",
    latestStage: "CHECKING_SOURCES",
    applyModes: [],
    ...change,
  };
}

function detail(
  runId: string,
  change: Partial<MaintenanceRunDetail> = {}
): MaintenanceRunDetail {
  return {
    ...summary(runId),
    events: [
      {
        seq: 0,
        at: "2026-12-08T01:00:00.000Z",
        stage: "CHECKING_SOURCES",
        message: "공식 출처 3곳을 점검했다",
      },
    ],
    report: null,
    reportText: null,
    proposals: [],
    sourceChecks: [],
    sourceChecksOverview: null,
    revalidates: null,
    ...change,
  };
}

test("목록은 실행마다 상태와 결과를 용어집 표기로 구분해 보여 주고 상세로 이어진다", async () => {
  onApi("GET /api/maintenance-runs", () =>
    jsonResponse({
      runs: [
        summary("run-no-change"),
        summary("run-escalated", { result: "ESCALATED" }),
        summary("run-validated", { result: "VALIDATED" }),
        summary("run-unvalidated", { result: "UNVALIDATED" }),
        summary("run-failed", { result: "FAILED" }),
        summary("run-error", {
          title: null,
          status: "ERROR",
          result: null,
          errorMessage: "제한 시간을 넘겼다",
        }),
        summary("run-demo", {
          target: "demo",
          inputKind: "scenario",
          result: "VALIDATED",
        }),
      ],
    })
  );
  onApi("GET /api/maintenance-runs/:runId", ({ params }) =>
    jsonResponse(detail(params.runId))
  );
  renderApp("/maintenance");

  const labelOf = async (runId: string) =>
    within(
      await screen.findByRole("article", { name: `유지보수 실행 ${runId}` })
    );
  expect((await labelOf("run-no-change")).getByText("변경 없음")).toBeTruthy();
  expect((await labelOf("run-escalated")).getByText("검토 필요")).toBeTruthy();
  expect((await labelOf("run-validated")).getByText("검증 통과")).toBeTruthy();
  const unvalidated = await labelOf("run-unvalidated");
  expect(unvalidated.getByText("수정 필요")).toBeTruthy();
  expect(unvalidated.queryByText("검증 통과")).toBeNull();
  expect((await labelOf("run-failed")).getByText("검증 실패")).toBeTruthy();
  expect((await labelOf("run-error")).getByText("실행 오류")).toBeTruthy();
  const demo = await labelOf("run-demo");
  expect(demo.getByText(/데모 대상/)).toBeTruthy();
  expect(demo.getByText(/시험 시나리오/)).toBeTruthy();

  fireEvent.click(
    screen.getByRole("link", { name: "실행 run-failed 상세 보기" })
  );
  expect(
    await screen.findByRole("heading", { name: "실행 run-failed" })
  ).toBeTruthy();
  expect(requestsTo("GET /api/maintenance-runs/:runId")).toHaveLength(1);
});

test("실행이 하나도 없으면 안내한다", async () => {
  onApi("GET /api/maintenance-runs", () => jsonResponse({ runs: [] }));
  renderApp("/maintenance");

  expect(
    await screen.findByText("아직 실행한 규정 변경 확인이 없습니다.")
  ).toBeTruthy();
});

test("목록 조회에 실패하면 안내하고 다시 시도하면 불러온다", async () => {
  let calls = 0;
  onApi("GET /api/maintenance-runs", () =>
    ++calls === 1
      ? jsonResponse({ code: "INTERNAL_ERROR" }, 500)
      : jsonResponse({ runs: [summary("run-1")] })
  );
  renderApp("/maintenance");

  expect(
    await screen.findByText(
      "유지보수 실행을 불러오지 못했어요. 잠시 후 다시 시도해 주세요."
    )
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "다시 시도" }));
  expect(
    await screen.findByRole("article", { name: "유지보수 실행 run-1" })
  ).toBeTruthy();
});

test("실행 상세를 새로고침해도 주소의 실행 ID로 같은 실행을 보고, 단계별 시각과 메시지를 보여 준다", async () => {
  onApi("GET /api/maintenance-runs/:runId", ({ params }) =>
    jsonResponse(
      detail(params.runId, {
        result: "VALIDATED",
        events: [
          {
            seq: 0,
            at: "2026-12-08T01:00:00.000Z",
            stage: "CHECKING_SOURCES",
            message: "공식 출처 3곳을 점검했다",
          },
          {
            seq: 1,
            at: "2026-12-08T01:02:00.000Z",
            stage: "EVALUATING",
            message: "독립 정답 평가를 통과했다",
          },
        ],
      })
    )
  );
  renderApp("/maintenance/run-abc");

  expect(
    await screen.findByRole("heading", { name: "실행 run-abc" })
  ).toBeTruthy();
  expect(screen.getByText("검증 통과")).toBeTruthy();
  const log = within(screen.getByRole("list", { name: "진행 기록" }));
  const items = log.getAllByRole("listitem");
  expect(items).toHaveLength(2);
  expect(items[0]!.textContent).toContain("공식 출처 점검");
  expect(items[0]!.textContent).toContain("공식 출처 3곳을 점검했다");
  expect(items[1]!.textContent).toContain("독립 정답 평가");
  expect(items[1]!.querySelector("time")?.getAttribute("datetime")).toBe(
    "2026-12-08T01:02:00.000Z"
  );
  expect(requestsTo("GET /api/maintenance-runs/:runId")[0]!.params.runId).toBe(
    "run-abc"
  );
});

test("실행 오류는 검증 실패와 구분해 오류 사유를 보여 준다", async () => {
  onApi("GET /api/maintenance-runs/:runId", ({ params }) =>
    jsonResponse(
      detail(params.runId, {
        title: null,
        status: "ERROR",
        result: null,
        errorMessage: "기준 검증에서 수정 전 엔진이 이미 실패했다",
      })
    )
  );
  renderApp("/maintenance/run-err");

  const reason = await screen.findByRole("region", { name: "실행 오류 사유" });
  expect(reason.textContent).toContain(
    "기준 검증에서 수정 전 엔진이 이미 실패했다"
  );
  expect(screen.getAllByText("실행 오류").length).toBeGreaterThan(0);
  expect(screen.queryByText("검증 실패")).toBeNull();
});

test("진행 중인 실행은 다시 읽어 늘어난 단계와 끝난 결과로 갱신하고, 끝나면 더 읽지 않는다", async () => {
  let reads = 0;
  onApi("GET /api/maintenance-runs/:runId", ({ params }) => {
    reads += 1;
    if (reads === 1)
      return jsonResponse(
        detail(params.runId, {
          title: null,
          status: "RUNNING",
          result: null,
          finishedAt: null,
        })
      );
    return jsonResponse(
      detail(params.runId, {
        result: "ESCALATED",
        events: [
          ...detail(params.runId).events,
          {
            seq: 1,
            at: "2026-12-08T01:02:00.000Z",
            stage: "ROUTING",
            message: "변경을 분류했다",
          },
        ],
      })
    );
  });
  renderApp("/maintenance/run-live");

  expect(await screen.findByText(/진행 중이에요/)).toBeTruthy();
  expect(screen.getAllByRole("listitem")).toHaveLength(1);

  await act(() => vi.advanceTimersByTimeAsync(pollIntervalMs));

  expect(await screen.findByText("변경 분류")).toBeTruthy();
  expect(screen.getByText("검토 필요")).toBeTruthy();
  expect(screen.queryByText(/진행 중이에요/)).toBeNull();
  expect(reads).toBe(2);

  await act(() => vi.advanceTimersByTimeAsync(pollIntervalMs * 3));
  expect(reads).toBe(2);
});

test("진행 중에 갱신이 한 번 실패해도 마지막으로 읽은 내용을 지우지 않고 다시 시도한다", async () => {
  let reads = 0;
  onApi("GET /api/maintenance-runs/:runId", ({ params }) => {
    reads += 1;
    if (reads === 2) return jsonResponse({ code: "INTERNAL_ERROR" }, 500);
    return jsonResponse(
      detail(params.runId, {
        status: reads === 1 ? "RUNNING" : "DONE",
        result: reads === 1 ? null : "VALIDATED",
      })
    );
  });
  renderApp("/maintenance/run-flaky");

  expect(await screen.findByText(/진행 중이에요/)).toBeTruthy();
  await act(() => vi.advanceTimersByTimeAsync(pollIntervalMs));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByText(/진행 중이에요/)).toBeTruthy();
  await act(() => vi.advanceTimersByTimeAsync(pollIntervalMs));
  expect(await screen.findByText("검증 통과")).toBeTruthy();
});

test("진행 중인 실행이 목록에 있으면 목록도 갱신한다", async () => {
  let reads = 0;
  onApi("GET /api/maintenance-runs", () => {
    reads += 1;
    return jsonResponse({
      runs: [
        reads === 1
          ? summary("run-live", { status: "RUNNING", result: null })
          : summary("run-live", { result: "VALIDATED" }),
      ],
    });
  });
  renderApp("/maintenance");

  const card = await screen.findByRole("article", {
    name: "유지보수 실행 run-live",
  });
  expect(within(card).getByText("실행 중")).toBeTruthy();
  await act(() => vi.advanceTimersByTimeAsync(pollIntervalMs));
  expect(await screen.findByText("검증 통과")).toBeTruthy();
});

test("없는 실행을 열면 찾을 수 없다고 안내하고 목록으로 돌아갈 수 있다", async () => {
  onApi("GET /api/maintenance-runs/:runId", () =>
    jsonResponse({ code: "MAINTENANCE_RUN_NOT_FOUND" }, 404)
  );
  onApi("GET /api/maintenance-runs", () => jsonResponse({ runs: [] }));
  renderApp("/maintenance/missing");

  expect(
    await screen.findByText("이 유지보수 실행을 찾을 수 없어요.")
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("link", { name: "← 유지보수 실행 목록" }));
  expect(
    await screen.findByText("아직 실행한 규정 변경 확인이 없습니다.")
  ).toBeTruthy();
});

test("시연 화면에는 실행 시작·승인·반려 동작이 없다", async () => {
  onApi("GET /api/maintenance-runs", () =>
    jsonResponse({ runs: [summary("run-1", { result: "VALIDATED" })] })
  );
  onApi("GET /api/maintenance-runs/:runId", ({ params }) =>
    jsonResponse(detail(params.runId, { result: "VALIDATED" }))
  );
  const noWrite = /규정 변경 확인|승인|반려|시작$/;
  renderApp("/maintenance");
  await screen.findByRole("article", { name: "유지보수 실행 run-1" });
  expect(screen.queryByRole("button", { name: noWrite })).toBeNull();

  fireEvent.click(screen.getByRole("link", { name: "실행 run-1 상세 보기" }));
  await screen.findByRole("heading", { name: "실행 run-1" });
  expect(screen.queryByRole("button", { name: noWrite })).toBeNull();
  expect(
    fetchMock.mock.calls
      .map(([, init]) => init?.method ?? "GET")
      .filter((method) => method !== "GET")
  ).toEqual([]);
});

test("진행 중에 실행이 사라지면(404) 낡은 내용을 두지 않고 찾을 수 없다고 안내한다", async () => {
  let reads = 0;
  onApi("GET /api/maintenance-runs/:runId", ({ params }) => {
    reads += 1;
    return reads === 1
      ? jsonResponse(
          detail(params.runId, {
            title: null,
            status: "RUNNING",
            result: null,
            finishedAt: null,
          })
        )
      : jsonResponse({ code: "MAINTENANCE_RUN_NOT_FOUND" }, 404);
  });
  renderApp("/maintenance/run-gone");

  expect(await screen.findByText(/진행 중이에요/)).toBeTruthy();
  await act(() => vi.advanceTimersByTimeAsync(pollIntervalMs));
  expect(
    await screen.findByText("이 유지보수 실행을 찾을 수 없어요.")
  ).toBeTruthy();
  expect(screen.queryByText(/진행 중이에요/)).toBeNull();
});

test("실행 목록 카드에 반영 방식 태그를 달아 데이터 수정과 코드 수정 필요를 구분하고, 점검 내역이 없으면 달지 않는다", async () => {
  onApi("GET /api/maintenance-runs", () =>
    jsonResponse({
      runs: [
        summary("run-data", { applyModes: ["DATA"] }),
        summary("run-both", { applyModes: ["DATA", "CODE_REQUIRED"] }),
        summary("run-patch", { applyModes: ["CODE_PATCH"] }),
        summary("run-plain"),
      ],
    })
  );
  renderApp("/maintenance");

  const tags = async (runId: string) =>
    (
      await screen.findByRole("article", { name: `유지보수 실행 ${runId}` })
    ).querySelector('[aria-label="반영 방식"]');
  expect((await tags("run-data"))?.textContent).toBe("데이터 수정");
  expect((await tags("run-both"))?.textContent).toBe(
    "데이터 수정코드 수정 필요"
  );
  expect((await tags("run-patch"))?.textContent).toBe("코드 수정안");
  expect(await tags("run-plain")).toBeNull();
});

test("배지는 변경 목록을 따라 검토가 섞이면 검토 필요, 코드 수정만이면 수정 필요다", () => {
  const done = { status: "DONE" as const };
  expect(
    outcomeOf({ ...done, result: "UNVALIDATED", reviewState: "REVIEW" })
  ).toBe("ESCALATED");
  expect(outcomeOf({ ...done, result: "ESCALATED", reviewState: "FIX" })).toBe(
    "UNVALIDATED"
  );
  expect(outcomeOf({ ...done, result: "FAILED", reviewState: "REVIEW" })).toBe(
    "FAILED"
  );
});
