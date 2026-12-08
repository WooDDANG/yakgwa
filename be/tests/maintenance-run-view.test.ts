import request from "supertest";
import { expect, test } from "vitest";
import type { MaintenanceRunDetail } from "../src/entity/maintenance-run-view.js";
import {
  createMaintenanceRunViews,
  recentRunLimit,
  type MaintenanceRunViewRepository,
} from "../src/services/maintenance-run-view.js";
import { createTestApp } from "./support/test-app.js";

const runId = "run-validated-1";

function detail(
  id: string,
  change: Partial<MaintenanceRunDetail> = {}
): MaintenanceRunDetail {
  const events = change.events ?? [
    {
      seq: 0,
      at: new Date("2026-12-08T01:00:00Z"),
      stage: "CHECKING_SOURCES" as const,
      message: "공식 출처를 점검한다",
    },
    {
      seq: 1,
      at: new Date("2026-12-08T01:01:00Z"),
      stage: "BASELINE" as const,
      message: "수정 전 엔진을 검증한다",
    },
  ];
  return {
    id,
    status: "DONE",
    result: "VALIDATED",
    inputKind: "official_sources",
    target: "backend",
    errorMessage: null,
    startedAt: new Date("2026-12-08T00:59:00Z"),
    finishedAt: new Date("2026-12-08T01:05:00Z"),
    eventCount: events.length,
    latestStage: events.at(-1)?.stage ?? null,
    ...change,
    events,
  };
}

/** 저장된 실행을 그대로 돌려주는 읽기 저장소. 시험이 `runs`를 바꿔 진행을 흉내 낸다. */
function viewApp(runs: MaintenanceRunDetail[]) {
  const store = { runs };
  const repository: MaintenanceRunViewRepository = {
    async listRecent(limit) {
      return store.runs
        .toSorted((a, b) => b.startedAt.getTime() - a.startedAt.getTime())
        .slice(0, limit);
    },
    async find(id) {
      return store.runs.find((run) => run.id === id) ?? null;
    },
  };
  const app = createTestApp({
    maintenanceRunViews: createMaintenanceRunViews(repository),
  });
  return { app, store };
}

test("인증 없이 실행 목록을 최근 순서로 읽고, 실행 상태·결과·입력 종류·대상·시각을 돌려준다", async () => {
  const { app } = viewApp([
    detail("old", { startedAt: new Date("2026-12-07T00:00:00Z") }),
    detail("new", {
      status: "ERROR",
      result: null,
      target: "demo",
      inputKind: "scenario",
      errorMessage: "제한 시간을 넘겼다",
      finishedAt: new Date("2026-12-08T02:00:00Z"),
      startedAt: new Date("2026-12-08T01:00:00Z"),
    }),
  ]);

  const { body } = await request(app)
    .get("/api/maintenance-runs")
    .expect(200)
    .expect("Cache-Control", "no-store");

  expect(body.runs.map((run: { runId: string }) => run.runId)).toEqual([
    "new",
    "old",
  ]);
  expect(body.runs[0]).toEqual({
    runId: "new",
    status: "ERROR",
    result: null,
    inputKind: "scenario",
    target: "demo",
    errorMessage: "제한 시간을 넘겼다",
    startedAt: "2026-12-08T01:00:00.000Z",
    finishedAt: "2026-12-08T02:00:00.000Z",
    eventCount: 2,
    latestStage: "BASELINE",
  });
  // 시작한 관리자나 승인 가능 표시처럼 관리자 화면의 값은 싣지 않는다.
  expect(Object.keys(body.runs[0])).not.toContain("startedById");
  expect(Object.keys(body.runs[0])).not.toContain("approvable");
});

test("목록은 최근 실행 일정 수까지만 돌려준다", async () => {
  const runs = Array.from({ length: recentRunLimit + 5 }, (_, index) =>
    detail(`run-${index}`, {
      startedAt: new Date(Date.UTC(2026, 11, 1, 0, index)),
    })
  );
  const { body } = await request(viewApp(runs).app)
    .get("/api/maintenance-runs")
    .expect(200);
  expect(body.runs).toHaveLength(recentRunLimit);
  expect(body.runs[0].runId).toBe(`run-${recentRunLimit + 4}`);
});

test("실행이 하나도 없으면 빈 목록을 돌려준다", async () => {
  await request(viewApp([]).app)
    .get("/api/maintenance-runs")
    .expect(200, { runs: [] });
});

test("실행 상세는 단계별 시각과 메시지를 오래된 순서로 돌려준다", async () => {
  const { app } = viewApp([detail(runId)]);

  const { body } = await request(app)
    .get(`/api/maintenance-runs/${runId}`)
    .expect(200);

  expect(body).toMatchObject({
    runId,
    status: "DONE",
    result: "VALIDATED",
    inputKind: "official_sources",
    target: "backend",
    finishedAt: "2026-12-08T01:05:00.000Z",
    events: [
      {
        seq: 0,
        at: "2026-12-08T01:00:00.000Z",
        stage: "CHECKING_SOURCES",
        message: "공식 출처를 점검한다",
      },
      {
        seq: 1,
        at: "2026-12-08T01:01:00.000Z",
        stage: "BASELINE",
        message: "수정 전 엔진을 검증한다",
      },
    ],
  });
});

test("진행 중인 실행을 다시 읽으면 늘어난 단계와 끝난 결과가 보인다", async () => {
  const running = detail(runId, {
    status: "RUNNING",
    result: null,
    finishedAt: null,
    events: [
      {
        seq: 0,
        at: new Date("2026-12-08T01:00:00Z"),
        stage: "CHECKING_SOURCES",
        message: "공식 출처를 점검한다",
      },
    ],
  });
  const { app, store } = viewApp([running]);

  const first = await request(app).get(`/api/maintenance-runs/${runId}`);
  expect(first.body).toMatchObject({ status: "RUNNING", finishedAt: null });
  expect(first.body.events).toHaveLength(1);

  store.runs = [detail(runId, { result: "NO_CHANGE" })];
  const second = await request(app).get(`/api/maintenance-runs/${runId}`);
  expect(second.body).toMatchObject({ status: "DONE", result: "NO_CHANGE" });
  expect(second.body.events).toHaveLength(2);
});

test("없는 실행과 형식이 틀린 실행 ID는 404 MAINTENANCE_RUN_NOT_FOUND다", async () => {
  const { app } = viewApp([detail(runId)]);
  for (const id of ["missing", "-bad", "a".repeat(101)]) {
    await request(app)
      .get(`/api/maintenance-runs/${id}`)
      .expect(404, { code: "MAINTENANCE_RUN_NOT_FOUND" });
  }
});

test.each(["post", "put", "patch", "delete"] as const)(
  "이 경로에는 쓰기 동작(%s)이 없다",
  async (method) => {
    const { app } = viewApp([detail(runId)]);
    for (const path of [
      "/api/maintenance-runs",
      `/api/maintenance-runs/${runId}`,
      `/api/maintenance-runs/${runId}/approve`,
      `/api/maintenance-runs/${runId}/reject`,
    ]) {
      await request(app)[method](path).expect(404, { code: "NOT_FOUND" });
    }
  }
);

test("내부 알림 경로와 섞이지 않는다. 알림 경로는 여전히 토큰이 필요하고 읽기 경로는 /internal에 없다", async () => {
  const { app } = viewApp([detail(runId)]);
  await request(app)
    .post("/internal/maintenance-runs/notifications")
    .send({ run_id: runId })
    .expect(401);
  await request(app).get("/internal/maintenance-runs").expect(404);
});
