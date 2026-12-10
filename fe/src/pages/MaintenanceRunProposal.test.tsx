import { screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import type {
  MaintenanceRunDetail,
  ProposalVersion,
} from "../features/maintenance/types";
import { jsonResponse, onApi } from "../test/apiMock";
import { renderApp } from "../test/render";

const hash = "a".repeat(64);

function proposal(change: Partial<ProposalVersion> = {}): ProposalVersion {
  return {
    version: 1,
    baselineCommitSha: "c".repeat(40),
    approvable: true,
    notApprovable: [],
    patchText: 'diff --git a/rule.json b/rule.json\n-  "max": 14\n+  "max": 30',
    report: null,
    reportText: "# 변경 보고서\n수정안 요약",
    changes: [
      {
        id: "D1",
        summaryKo: "반입 한도를 30일로 바꾼다",
      },
    ],
    evidence: [
      {
        changeId: "D1",
        sourceId: "mhlw-import",
        sourceUrl: "https://example.test/mhlw",
        excerpt: "up to one month's supply",
        locator: "line:12-13",
        snapshotSha256: hash,
      },
    ],
    impact: [
      {
        id: "x",
        label: "슈도에페드린 12%, 30일분",
        before: "PROHIBITED",
        after: "APPROVAL_REQUIRED",
        changed: true,
        looser: true,
      },
      {
        id: "y",
        label: "암페타민, 30일분",
        before: "PROHIBITED",
        after: "PROHIBITED",
        changed: false,
        looser: false,
      },
    ],
    humanChecks: [],
    groundTruth: {
      total: 2,
      failed: 0,
      under: 0,
      couldNotRun: false,
      cases: [
        {
          id: "c1",
          label: "오래된 진단서",
          expect: "APPROVAL_REQUIRED",
          got: "APPROVAL_REQUIRED",
          ok: true,
          under: false,
        },
      ],
    },
    validationAttempts: [
      {
        kind: "BASELINE",
        startedAt: "2026-12-08T01:01:00.000Z",
        passed: true,
        delta: null,
        attempt: null,
      },
      {
        kind: "CODE_PATCH",
        startedAt: "2026-12-08T01:02:00.000Z",
        passed: true,
        delta: "D1",
        attempt: 1,
      },
      {
        kind: "SANDBOX",
        startedAt: "2026-12-08T01:03:00.000Z",
        passed: true,
        delta: null,
        attempt: null,
      },
      {
        kind: "GROUND_TRUTH",
        startedAt: "2026-12-08T01:04:00.000Z",
        passed: true,
        delta: null,
        attempt: null,
      },
    ],
    revalidatedByRunIds: [],
    ...change,
  };
}

function detail(
  runId: string,
  change: Partial<MaintenanceRunDetail> = {}
): MaintenanceRunDetail {
  return {
    runId,
    title: null,
    status: "DONE",
    result: "VALIDATED",
    inputKind: "official_sources",
    target: "backend",
    errorMessage: null,
    startedAt: "2026-12-08T01:00:00.000Z",
    finishedAt: "2026-12-08T01:05:00.000Z",
    latestStage: null,
    applyModes: [],
    events: [],
    report: null,
    reportText: null,
    proposals: [],
    sourceChecks: [],
    sourceChecksOverview: null,
    revalidates: null,
    ...change,
  };
}

function open(run: MaintenanceRunDetail) {
  onApi("GET /api/maintenance-runs/:runId", () => jsonResponse(run));
  renderApp(`/maintenance/${run.runId}`);
}

test("검증 통과한 수정안은 근거 문장·위치, 정책 diff, 변경 전후 판정, 검증 시도를 보여 주고 승인 버튼이 없다", async () => {
  open(detail("run-ok", { proposals: [proposal()] }));

  const version = await screen.findByRole("region", {
    name: "수정안 버전 1",
  });
  const view = within(version);

  // 근거 문장과 위치, 공식 출처와 원문 스냅샷 링크
  const evidence = view.getByRole("list", {
    name: "수정안 버전 1 근거 문장",
  });
  expect(evidence.textContent).toContain("up to one month's supply");
  expect(evidence.textContent).toContain("위치 line:12-13");
  expect(evidence.textContent).toContain("반입 한도를 30일로 바꾼다");
  expect(
    view.getByRole("link", { name: "공식 출처 열기" }).getAttribute("href")
  ).toBe("https://example.test/mhlw");
  expect(
    view.getByRole("link", { name: "원문 스냅샷 보기" }).getAttribute("href")
  ).toBe(`/api/maintenance-runs/run-ok/snapshots/${hash}`);

  // 정책 diff
  expect(view.getByLabelText("수정안 버전 1 정책 diff").textContent).toContain(
    '+  "max": 30'
  );

  // 변경 전후 판정(용어집 표기)
  const rows = within(
    view.getByRole("table", { name: "수정안 버전 1 변경 전후 판정" })
  ).getAllByRole("row");
  expect(rows[1]!.textContent).toContain("반입 금지");
  expect(rows[1]!.textContent).toContain("사전 승인·서류 필요");
  expect(rows[1]!.textContent).toContain("판정이 완화됨");
  expect(rows[2]!.textContent).toContain("그대로");

  // 검증 시도 네 종류와 독립 정답 결과
  const attempts = within(
    view.getByRole("list", { name: "수정안 버전 1 검증 시도" })
  ).getAllByRole("listitem");
  expect(attempts.map((item) => item.textContent)).toEqual([
    expect.stringContaining("기준 검증"),
    expect.stringContaining("코드 수정 시도 · 변경 D1 · 1번째"),
    expect.stringContaining("샌드박스 전체 검증"),
    expect.stringContaining("독립 정답 평가"),
  ]);
  expect(
    view.getByRole("group", { name: "수정안 버전 1 독립 정답 결과" })
      .textContent
  ).toContain("2건 중 0건 실패");

  expect(
    view.getByText("AI가 이 수정안을 승인 가능으로 표시했어요.")
  ).toBeTruthy();
  expect(screen.queryByRole("button", { name: /승인|반려/ })).toBeNull();
});

test("검증 실패한 수정안은 실패한 시도와 승인할 수 없는 이유를 보여 준다", async () => {
  const base = proposal();
  open(
    detail("run-failed", {
      result: "FAILED",
      proposals: [
        proposal({
          approvable: false,
          notApprovable: ["VALIDATION_FAILED", "GROUND_TRUTH_FAILED"],
          validationAttempts: [
            { ...base.validationAttempts[0]! },
            { ...base.validationAttempts[3]!, passed: false },
          ],
          groundTruth: {
            total: 2,
            failed: 1,
            under: 1,
            couldNotRun: false,
            cases: [
              {
                id: "c1",
                label: "오래된 진단서",
                expect: "APPROVAL_REQUIRED",
                got: "NO_RESTRICTION_FOUND",
                ok: false,
                under: true,
              },
            ],
          },
        }),
      ],
    })
  );

  const approval = await screen.findByRole("group", {
    name: "수정안 버전 1 승인 가능 여부",
  });
  expect(approval.textContent).toContain("승인할 수 없는 수정안이에요.");
  expect(approval.textContent).toContain(
    "전체 검증이나 독립 정답 평가를 통과하지 못했어요."
  );
  expect(approval.textContent).toContain("기대 판정과 다른 결과");
  const attempts = screen.getByRole("list", {
    name: "수정안 버전 1 검증 시도",
  });
  expect(attempts.textContent).toContain("실패");
  const truth = screen.getByRole("group", {
    name: "수정안 버전 1 독립 정답 결과",
  });
  expect(truth.textContent).toContain("과소판정 1건");
  expect(truth.textContent).toContain("기대 사전 승인·서류 필요");
  expect(truth.textContent).toContain("결과 확인 범위 내 제한 미발견");
  expect(screen.queryByRole("button", { name: /승인|반려/ })).toBeNull();
});

test("가상 규칙과 사람이 답할 질문 때문에 승인할 수 없으면 그 이유와 사람 확인 필요 항목을 보여 준다", async () => {
  open(
    detail("run-hypothetical", {
      proposals: [
        proposal({
          approvable: false,
          notApprovable: ["HYPOTHETICAL_RULE", "UNRESOLVED_QUESTIONS"],
          humanChecks: [
            {
              changeId: "D1",
              text: "시행일을 확인해 주세요",
              retryable: null,
            },
            {
              changeId: "D2",
              text: "근거가 충돌한다",
              retryable: true,
            },
          ],
        }),
      ],
    })
  );

  const approval = await screen.findByRole("group", {
    name: "수정안 버전 1 승인 가능 여부",
  });
  expect(approval.textContent).toContain("만든 규칙(가상)");
  expect(approval.textContent).toContain(
    "사람이 답해야 할 질문이 남아 있어요."
  );
  const checks = screen.getByRole("list", {
    name: "수정안 버전 1 검토 필요 항목",
  });
  expect(checks.textContent).toContain("시행일을 확인해 주세요");
  expect(checks.textContent).toContain("근거가 충돌한다");
  expect(checks.textContent).toContain("다시 실행하면 풀릴 수 있어요");
});

test("정책 diff가 비어 있으면(바뀐 파일 없음) 안내한다", async () => {
  open(
    detail("run-empty", {
      proposals: [proposal({ patchText: "", evidence: [], impact: [] })],
    })
  );
  expect(await screen.findByText("바뀐 파일이 없어요.")).toBeTruthy();
  expect(screen.getByText("기록된 근거 문장이 없어요.")).toBeTruthy();
});

test("변경 없음과 사람 확인 필요 실행은 수정안 없이 변경 보고서만 보여 준다", async () => {
  open(
    detail("run-escalated", {
      result: "ESCALATED",
      report: null,
      reportText: "# 사람 확인 필요\n출처가 충돌한다",
    })
  );

  const report = await screen.findByRole("region", { name: "변경 보고서" });
  expect(report.textContent).toContain("수정안은 만들지 않았어요.");
  expect(report.textContent).toContain("출처가 충돌한다");
  expect(screen.queryByRole("region", { name: /수정안 버전/ })).toBeNull();
});

test("수정안도 보고서도 없는 실행에는 수정안 구역이 없다", async () => {
  open(detail("run-error", { status: "ERROR", result: null }));
  await screen.findByRole("heading", { name: "실행 run-error" });
  expect(screen.queryByRole("region", { name: "변경 보고서" })).toBeNull();
  expect(screen.queryByRole("region", { name: /수정안 버전/ })).toBeNull();
});

test("수정안 버전이 여러 개이면 모두 보여 주고, 재검증 실행은 원래 수정안과 이어진다", async () => {
  open(
    detail("run-again", {
      revalidates: { runId: "run-original", version: 1 },
      proposals: [
        proposal({ version: 1, revalidatedByRunIds: ["run-later"] }),
        proposal({ version: 2 }),
      ],
    })
  );

  expect(
    await screen.findByRole("region", { name: "수정안 버전 1" })
  ).toBeTruthy();
  expect(screen.getByRole("region", { name: "수정안 버전 2" })).toBeTruthy();
  const original = screen.getByRole("link", { name: "실행 run-original" });
  expect(original.getAttribute("href")).toBe("/maintenance/run-original");
  expect(original.parentElement?.textContent).toContain(
    "수정안 버전 1을 다시 검증"
  );
  const later = screen.getByRole("link", { name: "run-later" });
  expect(later.getAttribute("href")).toBe("/maintenance/run-later");
});

test("출처 주소가 http(s)가 아니면 링크로 열지 않고 글자로만 보여 준다", async () => {
  open(
    detail("run-url", {
      proposals: [
        proposal({
          evidence: [
            {
              changeId: "D1",
              sourceId: "s",
              sourceUrl: "javascript:alert(1)",
              excerpt: "x",
              locator: null,
              snapshotSha256: null,
            },
          ],
        }),
      ],
    })
  );
  await screen.findByRole("region", { name: "수정안 버전 1" });
  expect(screen.queryByRole("link", { name: "공식 출처 열기" })).toBeNull();
  expect(screen.queryByRole("link", { name: "원문 스냅샷 보기" })).toBeNull();
  expect(screen.getByText("javascript:alert(1)")).toBeTruthy();
  expect(screen.getByText(/위치 알 수 없음/)).toBeTruthy();
});

test("JSON 변경 보고서는 제목을 화면 제목으로 쓰고 항목별로 보여 주며 이미 보인 문장은 다시 적지 않는다", async () => {
  open(
    detail("run-json", {
      title: "반입 한도 변경",
      proposals: [
        proposal({
          reportText: null,
          report: {
            title: "반입 한도 변경",
            summary: "변경 1건: 수정 필요 1건",
            changes: [
              {
                id: "jp-rule",
                previous: "14",
                current: "up to one month's supply",
                status: "수정 필요",
                route: "데이터 수정",
                reason: null,
              },
            ],
            humanChecks: ["시행일을 확인한다"],
            nextStep: "사람이 확인해야 한다.",
          },
        }),
      ],
    })
  );

  await screen.findByRole("heading", { name: "반입 한도 변경" });
  const report = screen.getByRole("group", {
    name: "수정안 버전 1 변경 보고서",
  });
  expect(report.textContent).toContain("jp-rule · 수정 필요 · 데이터 수정");
  expect(report.textContent).toContain("이전: 14");
  expect(report.textContent).not.toContain("up to one month's supply");
  expect(report.textContent).toContain("시행일을 확인한다");
  expect(report.textContent).toContain("사람이 확인해야 한다.");
});

test("구조화 diff와 로직 유형이 있으면 필드별 표와 고른 까닭을 보여 준다", async () => {
  const report = {
    title: "반입 한도 변경",
    summary: "변경 1건",
    changes: [
      {
        id: "jp-rule",
        previous: "14",
        current: "30",
        status: "수정 필요",
        route: "데이터 수정",
        reason: null,
        logicType: {
          id: "V3",
          nameKo: "성분별 총량 상한",
          reason: null,
          chosenBy: "AI" as const,
          mapped: [{ id: "C1", nameKo: "목록 포함 여부" }],
          mismatch: true,
        },
      },
    ],
    policyDiff: [
      {
        file: "data/policies/regulations/JP/jp-rule.json",
        id: "jp-rule",
        kind: "MODIFIED" as const,
        fields: [{ path: "/parameters/maxDays", before: 14, after: 30 }],
      },
    ],
    humanChecks: [],
    nextStep: "확인",
  };
  open(
    detail("run-diff", {
      proposals: [proposal({ report, reportText: null })],
    })
  );

  const table = await screen.findByRole("table", {
    name: "jp-rule 정책 diff",
  });
  expect(table.textContent).toContain("/parameters/maxDays14 → 30");
  expect(screen.queryByLabelText("수정안 버전 1 정책 diff")).toBeNull();
  const changes = screen.getByRole("list", { name: "변경 목록" }).textContent;
  expect(changes).toContain("로직 유형: 성분별 총량 상한 (V3) · AI 선택");
  expect(changes).toContain("고른 까닭: 비어 있음");
  expect(changes).toContain("대응표와 다름: 목록 포함 여부 (C1)");
});
