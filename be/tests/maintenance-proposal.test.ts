import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import type { FakeRun } from "./support/maintenance.js";
import { maintenanceFixture } from "./support/maintenance.js";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

const diff =
  "diff --git a/data/policies/x.json b/data/policies/x.json\n+변경\n";
const report = "# 변경 보고서\n\n약품 한 건이 바뀐다.\n";
const rawPage = "<html>새 원문</html>";
const oldPage = "<html>이전 원문</html>";

const attempt = (kind: string, ok = true) => ({
  kind,
  started_at: "2026-12-08T01:00:00Z",
  finished_at: "2026-12-08T01:02:00Z",
  ok,
  log_path: `logs/01-${kind.toLowerCase()}.json`,
  log_sha256: sha(`log:${kind}`),
});

function proposalFor(
  runId: string,
  change: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    run_id: runId,
    status: "VALIDATED",
    base_commit: null,
    proposal_hash: sha(diff),
    approvable: true,
    snapshots: [
      {
        source_id: "src-a",
        source_url: "https://example.test/a",
        fetched_at: "2026-12-08T00:50:00Z",
        previous_hash: sha(oldPage),
        new_hash: sha(rawPage),
      },
    ],
    validation_attempts: [attempt("BASELINE"), attempt("SANDBOX")],
    ...change,
  };
}

/** 실행을 시작하고 AI가 끝냈다고 알린 상태로 만든다 */
async function finishedRun(
  finish: Partial<FakeRun> = {},
  artifacts: "proposal" | "report-only" = "proposal",
  proposalChange: Record<string, unknown> = {}
) {
  const fixture = await maintenanceFixture();
  await fixture.runs.start();
  const id = [...fixture.store.states.keys()][0]!;
  fixture.harness.snapshots.set(sha(rawPage), rawPage);
  fixture.harness.snapshots.set(sha(oldPage), oldPage);
  fixture.harness.artifacts.set(
    id,
    artifacts === "proposal"
      ? { proposal: proposalFor(id, proposalChange), diff, report }
      : { report }
  );
  fixture.harness.update(id, {
    status: "DONE",
    result: "VALIDATED",
    approvable: true,
    finished_at: "2026-12-08T01:05:00Z",
    ...finish,
  });
  return { ...fixture, id };
}

const paths = (requests: { method: string; url: string }[]) =>
  requests.filter(({ method }) => method === "GET").map(({ url }) => url);

test("검증 통과로 끝난 실행의 수정안·diff·보고서를 수정안 버전으로 저장한다", async () => {
  const { runs, store, harness, id } = await finishedRun();
  const synced = await runs.sync(id);
  expect(synced).toMatchObject({
    ok: true,
    value: { status: "DONE", result: "VALIDATED", outputsStored: true },
  });
  const proposal = store.proposals.get(id)!;
  expect(proposal).toMatchObject({
    patchText: diff,
    patchSha256: sha(diff),
    reportText: report,
    reportSha256: sha(report),
    approvable: true,
    baseCommit: null,
  });
  expect(proposal.proposalJson).toMatchObject({ run_id: id });
  expect(proposal.validationAttempts.map(({ kind }) => kind)).toEqual([
    "BASELINE",
    "SANDBOX",
  ]);
  expect(proposal.validationAttempts[1]).toMatchObject({
    ok: true,
    logSha256: sha("log:SANDBOX"),
    raw: { log_path: "logs/01-sandbox.json" },
  });
  expect(proposal.snapshots).toEqual([
    {
      sourceId: "src-a",
      fetchedAt: new Date("2026-12-08T00:50:00Z"),
      previousHash: sha(oldPage),
      newHash: sha(rawPage),
    },
  ]);
  // BE에 없던 원문 스냅샷 두 개를 해시로 받아 넣는다
  expect(paths(harness.requests)).toEqual(
    expect.arrayContaining([
      `/runs/${id}/proposal`,
      `/runs/${id}/diff`,
      `/runs/${id}/report`,
      `/snapshots/${sha(rawPage)}`,
      `/snapshots/${sha(oldPage)}`,
    ])
  );
  expect(store.snapshots).toEqual(
    new Set([`src-a:${sha(rawPage)}`, `src-a:${sha(oldPage)}`])
  );
});

test("BE에 이미 있는 원문 스냅샷은 AI에서 다시 받지 않는다", async () => {
  const { runs, store, harness, id } = await finishedRun();
  store.snapshots.add(`src-a:${sha(rawPage)}`);
  store.snapshots.add(`src-a:${sha(oldPage)}`);
  await runs.sync(id);
  expect(store.proposals.has(id)).toBe(true);
  expect(
    paths(harness.requests).some((url) => url.startsWith("/snapshots/"))
  ).toBe(false);
});

test("검증 실패로 끝난 실행도 수정안 버전으로 저장하고 approvable은 AI의 값 그대로다", async () => {
  const { runs, store, id } = await finishedRun(
    { result: "FAILED", approvable: false },
    "proposal",
    { status: "FAILED", approvable: false }
  );
  await runs.sync(id);
  expect(store.proposals.get(id)).toMatchObject({ approvable: false });
  expect(store.states.get(id)).toMatchObject({
    result: "FAILED",
    approvable: false,
  });
});

test.each([["NO_CHANGE"], ["ESCALATED"]] as const)(
  "%s로 끝난 실행은 변경 보고서만 남기고 수정안 버전을 만들지 않는다",
  async (result) => {
    const { runs, store, harness, id } = await finishedRun(
      { result, approvable: false },
      "report-only"
    );
    const synced = await runs.sync(id);
    expect(synced).toMatchObject({ ok: true, value: { outputsStored: true } });
    expect(store.reports.get(id)).toBe(report);
    expect(store.proposals.size).toBe(0);
    expect(paths(harness.requests)).not.toContain(`/runs/${id}/proposal`);
  }
);

test("받은 diff의 해시가 수정안 해시와 다르면 저장하지 않고 실행 오류로 남긴다", async () => {
  const { runs, store, harness, id } = await finishedRun();
  harness.artifacts.get(id)!.diff = diff + "끼어든 줄\n";
  const synced = await runs.sync(id);
  expect(synced).toMatchObject({
    ok: true,
    value: { status: "ERROR", approvable: false },
  });
  expect(synced.ok && synced.value.errorMessage).toContain("SHA-256");
  expect(store.proposals.size).toBe(0);
  expect(store.snapshots.size).toBe(0);
  // 오류로 닫힌 실행은 다시 받지 않는다
  const reads = harness.requests.length;
  await runs.sync(id);
  expect(harness.requests).toHaveLength(reads);
});

test("바뀐 파일이 없어 수정안 해시가 null이면 diff도 비어 있어야 한다", async () => {
  const empty = await finishedRun({}, "proposal", { proposal_hash: null });
  empty.harness.artifacts.get(empty.id)!.diff = "";
  await empty.runs.sync(empty.id);
  expect(empty.store.proposals.get(empty.id)).toMatchObject({
    patchText: "",
    patchSha256: sha(""),
  });

  const filled = await finishedRun({}, "proposal", { proposal_hash: null });
  await filled.runs.sync(filled.id);
  expect(filled.store.states.get(filled.id)).toMatchObject({ status: "ERROR" });
});

test("같은 실행의 수정안을 다시 받아도 수정안 버전이 늘지 않고 AI를 다시 부르지 않는다", async () => {
  const { runs, store, harness, id } = await finishedRun();
  await runs.sync(id);
  const requests = harness.requests.length;
  await runs.sync(id);
  await runs.sync(id);
  expect(store.proposals.size).toBe(1);
  expect(harness.requests).toHaveLength(requests);
  // 저장소가 먼저 저장한 수정안은 다시 받은 값으로 덮지 않는다
  const first = store.proposals.get(id);
  expect(
    await store.repository.storeProposal({ ...first!, patchText: "x" }, [])
  ).toBe("exists");
  expect(store.proposals.get(id)).toBe(first);
});

test("approvable은 AI가 준 값만 쓰고, 수정안과 실행이 다르면 더 낮은 쪽을 따른다", async () => {
  const runFalse = await finishedRun({ approvable: false });
  await runFalse.runs.sync(runFalse.id);
  expect(runFalse.store.proposals.get(runFalse.id)!.approvable).toBe(false);

  const failedButTrue = await finishedRun(
    { result: "FAILED", approvable: true },
    "proposal",
    { status: "FAILED", approvable: true }
  );
  await failedButTrue.runs.sync(failedButTrue.id);
  expect(failedButTrue.store.proposals.get(failedButTrue.id)!.approvable).toBe(
    false
  );

  const proposalFalse = await finishedRun({}, "proposal", {
    approvable: false,
  });
  await proposalFalse.runs.sync(proposalFalse.id);
  expect(proposalFalse.store.proposals.get(proposalFalse.id)!.approvable).toBe(
    false
  );
});

test("산출물을 받지 못하면 저장하지 않고 503으로 알리며, 복구된 뒤 이어서 저장한다", async () => {
  const { runs, store, harness, id } = await finishedRun();
  harness.breakArtifacts(true);
  expect(await runs.sync(id)).toMatchObject({
    ok: false,
    failure: "maintenance_harness_unavailable",
  });
  expect(store.states.get(id)).toMatchObject({
    status: "DONE",
    outputsStored: false,
  });
  harness.breakArtifacts(false);
  expect(await runs.sync(id)).toMatchObject({
    ok: true,
    value: { outputsStored: true },
  });
  expect(store.proposals.size).toBe(1);
});

test.each([
  [
    "수정안이 없으면",
    (h: Awaited<ReturnType<typeof finishedRun>>) => {
      delete h.harness.artifacts.get(h.id)!.proposal;
    },
  ],
  [
    "수정안이 계약에 맞지 않으면",
    (h: Awaited<ReturnType<typeof finishedRun>>) => {
      h.harness.artifacts.get(h.id)!.proposal = { run_id: h.id };
    },
  ],
  [
    "수정안이 다른 실행의 것이면",
    (h: Awaited<ReturnType<typeof finishedRun>>) => {
      h.harness.artifacts.get(h.id)!.proposal = proposalFor("other");
    },
  ],
  [
    "수정안의 결과가 실행 결과와 다르면",
    (h: Awaited<ReturnType<typeof finishedRun>>) => {
      h.harness.artifacts.get(h.id)!.proposal = proposalFor(h.id, {
        status: "FAILED",
      });
    },
  ],
  [
    "보고서가 없으면",
    (h: Awaited<ReturnType<typeof finishedRun>>) => {
      delete h.harness.artifacts.get(h.id)!.report;
    },
  ],
  [
    "출처가 BE에 없으면",
    (h: Awaited<ReturnType<typeof finishedRun>>) => {
      h.harness.artifacts.get(h.id)!.proposal = proposalFor(h.id, {
        snapshots: [
          {
            source_id: "unknown-source",
            source_url: "https://example.test/u",
            fetched_at: "2026-12-08T00:50:00Z",
            previous_hash: null,
            new_hash: sha(rawPage),
          },
        ],
      });
    },
  ],
  [
    "원문 스냅샷을 AI가 내주지 않으면",
    (h: Awaited<ReturnType<typeof finishedRun>>) => {
      h.harness.snapshots.delete(sha(rawPage));
    },
  ],
  [
    "받은 원문의 해시가 다르면",
    (h: Awaited<ReturnType<typeof finishedRun>>) => {
      h.harness.snapshots.set(sha(rawPage), "다른 원문");
    },
  ],
])("%s 아무것도 저장하지 않고 실행 오류로 남긴다", async (_name, break_) => {
  const fixture = await finishedRun();
  break_(fixture);
  const synced = await fixture.runs.sync(fixture.id);
  expect(synced).toMatchObject({ ok: true, value: { status: "ERROR" } });
  expect(fixture.store.proposals.size).toBe(0);
  expect(fixture.store.snapshots.size).toBe(0);
});

const sourceChecks = {
  run_id: "ignored",
  sources: [
    {
      source_id: "src-a",
      status: "changed",
      previous_hash: sha(oldPage),
      current_hash: sha(rawPage),
      findings: [],
    },
  ],
};

test("AI가 준 출처 점검 내역은 수정안과 함께 저장한다", async () => {
  const { runs, store, harness, id } = await finishedRun();
  harness.artifacts.get(id)!.sourceChecks = sourceChecks;

  await runs.sync(id);

  expect(store.proposals.get(id)!.sourceChecksJson).toEqual(sourceChecks);
});

test("수정안이 없는 실행 결과도 출처 점검 내역을 변경 보고서와 함께 저장한다", async () => {
  const { runs, store, harness, id } = await finishedRun(
    { result: "NO_CHANGE", approvable: false },
    "report-only"
  );
  harness.artifacts.get(id)!.sourceChecks = sourceChecks;

  await runs.sync(id);

  expect(store.reports.get(id)).toBe(report);
  expect(store.reportSourceChecks.get(id)).toEqual(sourceChecks);
});

test("AI에 출처 점검 내역이 없거나 JSON이 아니어도 산출물은 저장하고 내역만 비워 둔다", async () => {
  const missing = await finishedRun();
  await missing.runs.sync(missing.id);
  expect(missing.store.states.get(missing.id)).toMatchObject({
    outputsStored: true,
  });
  expect(missing.store.proposals.get(missing.id)!.sourceChecksJson).toBeNull();

  const broken = await finishedRun();
  broken.harness.artifacts.get(broken.id)!.sourceChecks = "{ 깨진 JSON";
  await broken.runs.sync(broken.id);
  expect(broken.store.proposals.get(broken.id)).toBeDefined();
  expect(broken.store.proposals.get(broken.id)!.sourceChecksJson).toBeNull();

  const scalar = await finishedRun(
    { result: "NO_CHANGE", approvable: false },
    "report-only"
  );
  scalar.harness.artifacts.get(scalar.id)!.sourceChecks = "42";
  await scalar.runs.sync(scalar.id);
  expect(scalar.store.reports.has(scalar.id)).toBe(true);
  expect(scalar.store.reportSourceChecks.get(scalar.id)).toBeNull();
});

test("AI에 닿지 못하면 출처 점검 내역도 빼놓지 않도록 저장하지 않고 다음 동기화로 미룬다", async () => {
  const { runs, store, harness, id } = await finishedRun();
  harness.artifacts.get(id)!.sourceChecks = sourceChecks;
  harness.breakArtifacts(true);
  expect(await runs.sync(id)).toMatchObject({
    ok: false,
    failure: "maintenance_harness_unavailable",
  });
  expect(store.proposals.size).toBe(0);

  harness.breakArtifacts(false);
  await runs.sync(id);
  expect(store.proposals.get(id)!.sourceChecksJson).toEqual(sourceChecks);
});

test("출처 점검 내역 경로가 서버 오류여도 수정안 저장은 막히지 않고, 한 번 다시 읽은 뒤 내역만 비워 둔다", async () => {
  const { runs, store, harness, id } = await finishedRun();
  harness.artifacts.get(id)!.sourceChecks = sourceChecks;
  harness.breakSourceChecks(true);

  expect(await runs.sync(id)).toMatchObject({
    ok: true,
    value: { outputsStored: true },
  });

  expect(store.proposals.get(id)!.sourceChecksJson).toBeNull();
  expect(
    paths(harness.requests).filter((url) => url.endsWith("/source-checks"))
  ).toHaveLength(2);
});

test("검증을 실행하지 않은 실행(UNVALIDATED)의 수정안도 저장하고 승인 가능이 아니다", async () => {
  const { runs, store, id } = await finishedRun(
    { result: "UNVALIDATED", approvable: false },
    "proposal",
    { status: "UNVALIDATED", approvable: false }
  );
  expect(await runs.sync(id)).toMatchObject({
    ok: true,
    value: { result: "UNVALIDATED", outputsStored: true },
  });
  expect(store.proposals.get(id)).toMatchObject({ approvable: false });
});
