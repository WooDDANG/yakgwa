import { readFileSync } from "node:fs";
import request from "supertest";
import { expect, test } from "vitest";
import type {
  StoredMaintenanceRun,
  StoredProposalVersion,
} from "../src/entity/maintenance-run-view.js";
import {
  createMaintenanceRunViews,
  recentRunLimit,
  type MaintenanceRunViewRepository,
  type SnapshotReader,
} from "../src/services/maintenance-run-view.js";
import { createTestApp } from "./support/test-app.js";

const runId = "run-validated-1";

function detail(
  id: string,
  change: Partial<StoredMaintenanceRun> = {}
): StoredMaintenanceRun {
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
    reportText: null,
    proposals: [],
    snapshots: [],
    revalidates: null,
    ...change,
    events,
  };
}

/** 저장된 실행을 그대로 돌려주는 읽기 저장소. 시험이 `runs`를 바꿔 진행을 흉내 낸다. */
function viewApp(runs: StoredMaintenanceRun[], readSnapshot?: SnapshotReader) {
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
    maintenanceRunViews: createMaintenanceRunViews(repository, readSnapshot),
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

// ---- 수정안·근거·검증 결과(#401) ----

/** AI가 만든 실제 수정안 예시(contracts/examples/S3, 데모 대상). 시험이 값을 바꿔 쓴다. */
const exampleProposal = JSON.parse(
  readFileSync(
    new URL("../../contracts/examples/S3/proposal.json", import.meta.url),
    "utf8"
  )
) as Record<string, unknown> & { snapshots: unknown[] };
const examplePatch = readFileSync(
  new URL("../../contracts/examples/S3/patch.diff", import.meta.url),
  "utf8"
);
const exampleReport = readFileSync(
  new URL("../../contracts/examples/S3/report.md", import.meta.url),
  "utf8"
);

const at = (minute: number) => new Date(Date.UTC(2026, 11, 8, 1, minute));
const hashA = "a".repeat(64);
const hashB = "b".repeat(64);

function proposal(
  change: Partial<StoredProposalVersion> = {}
): StoredProposalVersion {
  return {
    version: 1,
    baselineCommitSha: "c".repeat(40),
    approvable: false,
    proposalJson: exampleProposal,
    patchText: examplePatch,
    reportText: exampleReport,
    validationAttempts: [
      {
        kind: "BASELINE",
        startedAt: at(1),
        finishedAt: at(2),
        passed: true,
        delta: null,
        attempt: null,
      },
      {
        kind: "SANDBOX",
        startedAt: at(3),
        finishedAt: at(4),
        passed: true,
        delta: null,
        attempt: null,
      },
    ],
    revalidatedByRunIds: [],
    ...change,
  };
}

test("검증 통과한 수정안은 근거 문장·정책 diff·변경 전후 판정·검증 시도·변경 보고서를 돌려준다", async () => {
  const { app } = viewApp([
    detail(runId, {
      snapshots: [
        {
          sourceId: "ncd-application-en",
          sourceUrl: "https://www.ncd.mhlw.go.jp/en/application2.html",
          role: "CURRENT",
          sha256: hashA,
          capturedAt: at(0),
        },
      ],
      proposals: [
        proposal({
          approvable: true,
          proposalJson: {
            ...exampleProposal,
            status: "VALIDATED",
            target_kind: "backend",
            purpose: "operation",
            approvable: true,
            snapshots: [
              {
                source_id: "ncd-application-en",
                source_url: "https://www.ncd.mhlw.go.jp/en/application2.html",
                fetched_at: "2026-12-08T00:00:00Z",
                previous_hash: null,
                new_hash: hashA,
              },
            ],
          },
        }),
      ],
    }),
  ]);

  const { body } = await request(app)
    .get(`/api/maintenance-runs/${runId}`)
    .expect(200);

  expect(body.reportText).toBeNull();
  expect(body.proposals).toHaveLength(1);
  const [version] = body.proposals;
  expect(version).toMatchObject({
    version: 1,
    approvable: true,
    notApprovable: [],
    patchText: examplePatch,
    reportText: exampleReport,
    revalidatedByRunIds: [],
  });
  // 근거 문장과 위치, 원문 스냅샷 해시(옛 Delta는 위치를 알 수 없다)
  expect(version.evidence).toEqual([
    {
      changeId: "D1",
      sourceId: "ncd-application-en",
      sourceUrl: "https://www.ncd.mhlw.go.jp/en/application2.html",
      excerpt:
        "The date of issue of medical certificate (Issued date within 3 months)",
      locator: null,
      snapshotSha256: hashA,
    },
  ]);
  expect(version.changes[0]).toMatchObject({ id: "D1", op: "ADD" });
  // 대표 입력의 변경 전후 판정
  expect(version.impact[0]).toEqual({
    id: "amphetamine",
    label: "암페타민(별칭), 30일분",
    before: "PROHIBITED",
    after: "PROHIBITED",
    changed: false,
    looser: false,
    rulesAfter: ["JP-IMPORT-amfetamine-prohibited"],
  });
  expect(version.groundTruth).toMatchObject({
    source: "S3.json",
    total: 6,
    failed: 0,
    under: 0,
    couldNotRun: false,
  });
  expect(version.groundTruth.cases).toHaveLength(6);
  expect(
    version.validationAttempts.map((a: { kind: string }) => a.kind)
  ).toEqual(["BASELINE", "SANDBOX"]);
  expect(version.validationAttempts[0]).toEqual({
    kind: "BASELINE",
    startedAt: "2026-12-08T01:01:00.000Z",
    finishedAt: "2026-12-08T01:02:00.000Z",
    passed: true,
    delta: null,
    attempt: null,
  });
  // 승인·반려 동작이나 로그 본문, 모델 호출 내역은 싣지 않는다.
  expect(Object.keys(version)).not.toContain("proposalJson");
  expect(JSON.stringify(body)).not.toContain("llm_usage");
});

test("Delta v2 근거는 위치와 원문 스냅샷 해시로 원문을 열 수 있게 하고, 사람이 답할 질문과 가상 규칙을 승인할 수 없는 까닭으로 돌려준다", async () => {
  const { app } = viewApp([
    detail(runId, {
      proposals: [
        proposal({
          proposalJson: {
            status: "VALIDATED",
            target_kind: "backend",
            purpose: "operation",
            deltas: [],
            regulation_deltas: [
              {
                id: "R1",
                op: "UPDATE",
                targetRuleId: "jp-import-limit",
                hypothetical: true,
                unresolvedQuestions: ["시행일을 확인해 주세요"],
                evidence: [
                  {
                    sourceId: "mhlw-import",
                    snapshotSha256: hashB,
                    locator: "line:12-13",
                    excerpt: "up to one month's supply",
                  },
                ],
              },
            ],
            routes: {
              R1: { kind: "DATA", reason: "값 변경", risk: "판정이 완화된다" },
            },
            impact: [
              {
                id: "x",
                label_ko: "입력 x",
                before: "PROHIBITED",
                after: "APPROVAL_REQUIRED",
                changed: true,
                looser: true,
                rules_after: [],
              },
            ],
          },
        }),
      ],
    }),
  ]);

  const { body } = await request(app)
    .get(`/api/maintenance-runs/${runId}`)
    .expect(200);
  const [version] = body.proposals;
  expect(version.evidence).toEqual([
    {
      changeId: "R1",
      sourceId: "mhlw-import",
      sourceUrl: null,
      excerpt: "up to one month's supply",
      locator: "line:12-13",
      snapshotSha256: hashB,
    },
  ]);
  expect(version.impact[0]).toMatchObject({ changed: true, looser: true });
  expect(version.humanChecks).toEqual([
    {
      kind: "UNRESOLVED_QUESTION",
      changeId: "R1",
      text: "시행일을 확인해 주세요",
      retryable: null,
    },
    {
      kind: "RISK",
      changeId: "R1",
      text: "판정이 완화된다",
      retryable: null,
    },
  ]);
  expect(version.notApprovable).toEqual([
    "HYPOTHETICAL_RULE",
    "UNRESOLVED_QUESTIONS",
  ]);
});

test("검증 실패한 수정안은 실패한 검증 시도와 독립 정답 실패를 승인할 수 없는 까닭으로 돌려준다", async () => {
  const failedTruth = {
    source: "S3.json",
    total: 2,
    failed: 1,
    under: 1,
    cases: [
      {
        id: "c1",
        label_ko: "오래된 진단서",
        expect: "APPROVAL_REQUIRED",
        got: "NO_RESTRICTION_FOUND",
        ok: false,
        under: true,
      },
    ],
  };
  const { app } = viewApp([
    detail(runId, {
      result: "FAILED",
      proposals: [
        proposal({
          validationAttempts: [
            // 저장 순서가 뒤섞여도 시작 시각, 종류, 시도 순번대로 보인다
            {
              kind: "CODE_PATCH",
              startedAt: at(2),
              finishedAt: at(3),
              passed: false,
              delta: "D1",
              attempt: 2,
            },
            {
              kind: "CODE_PATCH",
              startedAt: at(2),
              finishedAt: at(3),
              passed: false,
              delta: "D1",
              attempt: 1,
            },
            {
              kind: "BASELINE",
              startedAt: at(1),
              finishedAt: at(2),
              passed: true,
              delta: null,
              attempt: null,
            },
            {
              kind: "GROUND_TRUTH",
              startedAt: at(5),
              finishedAt: null,
              passed: null,
              delta: null,
              attempt: null,
            },
          ],
          proposalJson: {
            ...exampleProposal,
            status: "FAILED",
            target_kind: "backend",
            purpose: "operation",
            ground_truth: failedTruth,
          },
        }),
      ],
    }),
  ]);

  const { body } = await request(app)
    .get(`/api/maintenance-runs/${runId}`)
    .expect(200);
  const [version] = body.proposals;
  expect(version.notApprovable).toEqual([
    "VALIDATION_FAILED",
    "GROUND_TRUTH_FAILED",
  ]);
  expect(
    version.validationAttempts.map(
      (a: { kind: string; attempt: number | null; passed: boolean | null }) => [
        a.kind,
        a.attempt,
        a.passed,
      ]
    )
  ).toEqual([
    ["BASELINE", null, true],
    ["CODE_PATCH", 1, false],
    ["CODE_PATCH", 2, false],
    ["GROUND_TRUTH", null, null],
  ]);
  expect(version.groundTruth.cases[0]).toMatchObject({
    expect: "APPROVAL_REQUIRED",
    got: "NO_RESTRICTION_FOUND",
    under: true,
  });
});

test("데모 대상의 검증 통과 수정안은 승인 가능이 아니고 그 까닭이 데모 대상이다", async () => {
  const { app } = viewApp([
    detail(runId, { proposals: [proposal({ approvable: false })] }),
  ]);
  const { body } = await request(app)
    .get(`/api/maintenance-runs/${runId}`)
    .expect(200);
  expect(body.proposals[0].notApprovable).toEqual(["DEMO_TARGET"]);
});

test("모양이 맞지 않는 proposal.json이어도 상세는 열리고 보여 줄 수 없는 구역만 비는다", async () => {
  const { app } = viewApp([
    detail(runId, {
      proposals: [
        proposal({
          proposalJson: { status: "VALIDATED", impact: "없음", deltas: 3 },
        }),
      ],
    }),
  ]);
  const { body } = await request(app)
    .get(`/api/maintenance-runs/${runId}`)
    .expect(200);
  expect(body.proposals[0]).toMatchObject({
    evidence: [],
    impact: [],
    groundTruth: null,
    patchText: examplePatch,
  });
});

test("변경 없음과 사람 확인 필요 실행은 수정안 없이 변경 보고서만 돌려준다", async () => {
  const { app } = viewApp([
    detail("no-change", { result: "NO_CHANGE", reportText: "# 변경 없음\n" }),
    detail("escalated", {
      result: "ESCALATED",
      reportText: "# 사람 확인 필요\n근거가 충돌한다",
    }),
  ]);
  for (const [id, text] of [
    ["no-change", "# 변경 없음\n"],
    ["escalated", "# 사람 확인 필요\n근거가 충돌한다"],
  ]) {
    const { body } = await request(app)
      .get(`/api/maintenance-runs/${id}`)
      .expect(200);
    expect(body).toMatchObject({ reportText: text, proposals: [] });
  }
});

test("수정안도 보고서도 없는 실행(진행 중·실행 오류)은 보고서가 null이고 수정안이 비어 있다", async () => {
  const { app } = viewApp([
    detail(runId, { status: "ERROR", result: null, errorMessage: "끊김" }),
  ]);
  const { body } = await request(app)
    .get(`/api/maintenance-runs/${runId}`)
    .expect(200);
  expect(body).toMatchObject({
    reportText: null,
    proposals: [],
    snapshots: [],
    revalidates: null,
  });
});

test("재검증 실행은 원래 수정안과, 원래 수정안은 재검증 실행과 이어서 돌려준다", async () => {
  const { app } = viewApp([
    detail("original", {
      proposals: [proposal({ revalidatedByRunIds: ["again-1", "again-2"] })],
    }),
    detail("again-1", {
      inputKind: "revalidation",
      revalidates: { runId: "original", version: 1 },
      proposals: [proposal({ version: 1 })],
    }),
  ]);
  const original = await request(app).get("/api/maintenance-runs/original");
  expect(original.body.proposals[0].revalidatedByRunIds).toEqual([
    "again-1",
    "again-2",
  ]);
  const again = await request(app).get("/api/maintenance-runs/again-1");
  expect(again.body.revalidates).toEqual({ runId: "original", version: 1 });
});

test("수정안 버전이 여러 개이면 버전 순서대로 모두 돌려준다", async () => {
  const { app } = viewApp([
    detail(runId, {
      proposals: [proposal({ version: 1 }), proposal({ version: 2 })],
    }),
  ]);
  const { body } = await request(app).get(`/api/maintenance-runs/${runId}`);
  expect(body.proposals.map((p: { version: number }) => p.version)).toEqual([
    1, 2,
  ]);
});

const snapshotRun = () =>
  detail(runId, {
    snapshots: [
      {
        sourceId: "s1",
        sourceUrl: "https://example.test/s1",
        role: "CURRENT",
        sha256: hashA,
        capturedAt: at(0),
      },
    ],
    proposals: [
      proposal({
        proposalJson: {
          regulation_deltas: [
            {
              id: "R1",
              evidence: [
                {
                  sourceId: "s2",
                  snapshotSha256: hashB,
                  locator: "line:1",
                  excerpt: "x",
                },
              ],
            },
          ],
        },
      }),
    ],
  });

test("근거의 원문 스냅샷은 AI에서 읽기 전용으로 받아 글자로만 보여 준다", async () => {
  const reads: string[] = [];
  const { app } = viewApp([snapshotRun()], async (hash) => {
    reads.push(hash);
    return {
      ok: true,
      bytes: new TextEncoder().encode("<script>alert(1)</script><p>원문</p>"),
    };
  });

  for (const hash of [hashA, hashB]) {
    const response = await request(app)
      .get(`/api/maintenance-runs/${runId}/snapshots/${hash}`)
      .expect(200);
    expect(response.headers["content-type"]).toBe("text/plain; charset=utf-8");
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.headers["content-security-policy"]).toBe("sandbox");
    expect(response.text).toContain("<p>원문</p>");
  }
  expect(reads).toEqual([hashA, hashB]);
});

test("PDF 원문은 PDF로 내려 준다", async () => {
  const { app } = viewApp([snapshotRun()], async () => ({
    ok: true,
    bytes: new TextEncoder().encode("%PDF-1.7 ..."),
  }));
  const response = await request(app)
    .get(`/api/maintenance-runs/${runId}/snapshots/${hashA}`)
    .expect(200);
  expect(response.headers["content-type"]).toBe("application/pdf");
  expect(response.headers["content-security-policy"]).not.toBe("sandbox");
});

test("그 실행의 근거에 없는 해시, 형식이 틀린 해시, 없는 실행은 AI를 부르지 않고 404다", async () => {
  let calls = 0;
  const { app } = viewApp([snapshotRun()], async () => {
    calls += 1;
    return { ok: true, bytes: new Uint8Array() };
  });
  await request(app)
    .get(`/api/maintenance-runs/${runId}/snapshots/${"d".repeat(64)}`)
    .expect(404, { code: "MAINTENANCE_SNAPSHOT_NOT_FOUND" });
  await request(app)
    .get(`/api/maintenance-runs/${runId}/snapshots/not-a-hash`)
    .expect(404, { code: "MAINTENANCE_SNAPSHOT_NOT_FOUND" });
  await request(app)
    .get(`/api/maintenance-runs/missing/snapshots/${hashA}`)
    .expect(404, { code: "MAINTENANCE_RUN_NOT_FOUND" });
  expect(calls).toBe(0);
});

test("AI에 원문이 없으면 404, AI에 닿지 못하면 503이다", async () => {
  const missing = viewApp([snapshotRun()], async () => ({
    ok: false,
    failure: "not_found",
  }));
  await request(missing.app)
    .get(`/api/maintenance-runs/${runId}/snapshots/${hashA}`)
    .expect(404, { code: "MAINTENANCE_SNAPSHOT_NOT_FOUND" });
  const down = viewApp([snapshotRun()]);
  await request(down.app)
    .get(`/api/maintenance-runs/${runId}/snapshots/${hashA}`)
    .expect(503, { code: "MAINTENANCE_HARNESS_UNAVAILABLE" });
});
