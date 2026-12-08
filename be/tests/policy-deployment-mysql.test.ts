import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import request from "supertest";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { loadPolicyRelease } from "../src/loaders/policy-release/load-policy-release.js";
import { createPolicyOperationsRepository } from "../src/repositories/policy-operations.js";
import { createPolicyReleaseStore } from "../src/repositories/policy-release.js";
import { createPrisma } from "../src/repositories/prisma.js";
import {
  commitPolicyFiles,
  composePolicyApp,
  loadRepositoryPolicy,
  testDatabaseUrl,
} from "./support/policy-mysql.js";

/**
 * 실제 BE 대상 수정안의 승인 → 정책 버전 적재·활성 전환 → 복구를 MySQL에서 재현한다(#295, E2E02·E2E03).
 *
 * 수정안은 `ai/tests/test_release_fixture.py`가 실제 BE 대상 운영 요청 유지보수 실행(검증 샌드박스 대역)으로
 * 만든 고정본(`fixtures/real-be-proposals.json`)이다. 졸피뎀 휴대 한도를 300 mg에서 150 mg으로 바꾸는
 * 시험용 가상 변경이고 실제 규정이 아니다. 반영 작업이 할 PR·CI·머지는 기록 함수로 흉내 내고, 머지 커밋은
 * 기준 커밋의 정책 원본에 수정안 파일을 덮어 임시 Git 저장소에 커밋해 만든다.
 *
 * 실행(로컬): `TEST_DATABASE_URL`에 마이그레이션한 MySQL 주소를 주고
 * `pnpm --filter @yakgwa/be exec vitest run tests/policy-deployment-mysql.test.ts`
 */

type FixtureProposal = {
  runResult: "VALIDATED" | "FAILED";
  approvable: boolean;
  proposalHash: string;
  validationAttempts: { kind: "SANDBOX" | "GROUND_TRUTH"; ok: boolean }[];
  regulationDeltas: { basePolicyCommit: string }[];
  sources: { id: string; url: string; sha256: string }[];
  files: Record<string, string>;
  patch: string;
};
type Fixture = {
  baseCommitPlaceholder: string;
  validated: FixtureProposal;
  failed: FixtureProposal;
};

const fixture = JSON.parse(
  await readFile(
    join(import.meta.dirname, "fixtures/real-be-proposals.json"),
    "utf8"
  )
) as Fixture;
const policyPrefix = "data/policies/";
const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");

// 졸피뎀 10 mg 정제(1일 최대 1정, 일본 처방약 범주). 20정은 200 mg, 10정은 100 mg이다.
const zolpidem = {
  medicationClass: "PRESCRIPTION" as const,
  maxDaily: { quantity: "1", unit: "tablet" },
  destinationClasses: { JP: "PRESCRIPTION_CATEGORY" },
  ingredients: [
    {
      whoInn: "zolpidem",
      amount: "10",
      amountUnit: "mg",
      basisQuantity: "1",
      basisUnit: "tablet",
    },
  ],
};

let policy: Awaited<ReturnType<typeof loadRepositoryPolicy>>;
let prisma: PrismaClient;
const apps: { close(): Promise<void> }[] = [];
const ownedLocks = new Set<string>();

beforeAll(async () => {
  if (!testDatabaseUrl) return;
  prisma = createPrisma(testDatabaseUrl);
  policy = await loadRepositoryPolicy(testDatabaseUrl, {
    medications: { zolpidem },
  });
}, 120_000);

// 실패한 시험이 운영 잠금(단일 행)을 쥔 채 남아 다른 시험 파일을 막지 않게 한다.
afterEach(async () => {
  if (!prisma || ownedLocks.size === 0) return;
  const ids = [...ownedLocks];
  await prisma.policyOperationLock.updateMany({
    where: { id: 1, maintenanceRunId: { in: ids } },
    data: { maintenanceRunId: null },
  });
  await prisma.policyOperationLock.updateMany({
    where: { id: 1, deploymentAttemptId: { in: ids } },
    data: { deploymentAttemptId: null },
  });
  ownedLocks.clear();
});

afterAll(async () => {
  await Promise.all(apps.map((app) => app.close()));
  await policy?.close();
  await prisma?.$disconnect();
});

function appFor(commitSha: string) {
  const app = composePolicyApp(testDatabaseUrl!, policy.environment, commitSha);
  apps.push(app);
  return app;
}

/** 대표 입력: 한도 경계 양쪽(200 mg, 100 mg). 본인 1일 복용량 1정으로 답해 끝난 판정을 받는다. */
const representativeInputs = () =>
  [20, 10].map((tablets) => ({
    destination: "JP",
    medications: [
      {
        medicationId: policy.medicationId("zolpidem"),
        quantity: tablets,
        unit: "tablet",
      },
    ],
    answers: [
      {
        questionId: `medication.dailyDose:${policy.medicationId("zolpidem")}`,
        value: { amount: 1 },
      },
    ],
  }));

/** 대표 입력의 판정(품목 상태와 휴대 한도 기준의 상태·이유) */
async function verdicts(app: ReturnType<typeof appFor>) {
  const results = [];
  for (const input of representativeInputs()) {
    const result = await app.assess(input);
    const [medication] = result.medications;
    results.push({
      policyVersion: result.policyVersion,
      status: medication.status,
      quantityLimit: medication.rules
        .filter(({ type }) => type === "quantity_limit")
        .map(({ status, reason }) => ({ status, reason })),
    });
  }
  return results;
}

/** 판정 세션을 연다(답하지 않아 추가 질문이 남는다). 그 세션을 이어 가는 판정 요청을 돌려준다. */
async function openSession(app: ReturnType<typeof appFor>) {
  const [input] = representativeInputs();
  const result = await app.assess({ ...input, answers: [] });
  expect(result.questions).not.toEqual([]);
  return { ...input, sessionId: result.sessionId };
}

/**
 * 유지보수 실행이 만든 수정안을 BE 기록으로 옮긴다: 유지보수 실행(운영 잠금), 비교한 원문 스냅샷,
 * 수정안 버전(기준 커밋·diff 해시), 검증 시도. BE가 AI 결과를 받는 경로(#26)를 대신한다.
 */
async function recordProposal(
  proposal: FixtureProposal,
  baselineCommitSha: string
) {
  const operations = createPolicyOperationsRepository(prisma);
  expect(sha256(proposal.patch)).toBe(proposal.proposalHash);
  for (const delta of proposal.regulationDeltas)
    expect(delta.basePolicyCommit).toBe(fixture.baseCommitPlaceholder);

  const run = await operations.startMaintenance(policy.release.id);
  expect(run).not.toBeNull();
  ownedLocks.add(run!.id);
  for (const source of proposal.sources) {
    await prisma.sourceDocument.upsert({
      where: { id: source.id },
      create: { id: source.id, authority: "시험용 출처", url: source.url },
      update: {},
    });
    const snapshot = await prisma.sourceSnapshot.create({
      data: {
        sourceDocumentId: source.id,
        sourceSha256: source.sha256,
        sourceLocation: `sha256:${source.sha256}`,
        capturedAt: new Date(),
      },
    });
    await prisma.runSnapshot.create({
      data: {
        maintenanceRunId: run!.id,
        sourceDocumentId: source.id,
        sourceSnapshotId: snapshot.id,
        role: "CURRENT",
      },
    });
  }
  const version = await prisma.changeProposalVersion.create({
    data: {
      maintenanceRunId: run!.id,
      version: 1,
      baselineCommitSha,
      proposalJson: { run_id: run!.id },
      patchText: `diff:${proposal.proposalHash}`,
      patchSha256: proposal.proposalHash,
      reportText: `report:${proposal.proposalHash}`,
      reportSha256: sha256(`report:${proposal.proposalHash}`),
      approvable: proposal.approvable,
    },
  });
  for (const attempt of proposal.validationAttempts) {
    await prisma.validationAttempt.create({
      data: {
        changeProposalVersionId: version.id,
        kind: attempt.kind,
        passed: attempt.ok,
        finishedAt: new Date(),
      },
    });
  }
  expect(
    await operations.finishMaintenance(run!.id, {
      status: "DONE",
      result: proposal.runResult,
    })
  ).toBe(true);
  ownedLocks.delete(run!.id);
  return version;
}

/** 기준 커밋의 정책 원본에 수정안 파일을 덮어 머지 커밋을 만든다. */
async function mergeCommit(proposal: FixtureProposal) {
  const files = new Map(policy.files);
  for (const [path, contents] of Object.entries(proposal.files)) {
    expect(path.startsWith(policyPrefix)).toBe(true);
    const relative = path.slice(policyPrefix.length);
    // 고정본이 지금 정책 원본에서 만든 것인지: 바꾼 값(휴대 한도) 말고는 기준 파일과 같다.
    const before = JSON.parse(files.get(relative) ?? "null");
    const after = JSON.parse(contents);
    expect({ ...after, parameters: before?.parameters }).toEqual(before);
    files.set(relative, contents);
  }
  return commitPolicyFiles(files, `merge ${randomUUID()}`);
}

async function reviewer() {
  return prisma.userAccount.create({ data: { accessGrant: { create: {} } } });
}

test.skipIf(!testDatabaseUrl)(
  "승인한 실제 BE 수정안을 정책 버전으로 적재하면 판정이 바뀌고, 복구하면 이전 판정으로 돌아간다(E2E03)",
  async () => {
    const operations = createPolicyOperationsRepository(prisma);
    const baselineApp = appFor(policy.commitSha);

    // 승인 전: 기준 정책 버전의 대표 입력 판정과, 기준 정책 버전을 고정한 판정 세션
    const before = await verdicts(baselineApp);
    expect(before).toEqual([
      {
        policyVersion: policy.release.id,
        status: "NO_RESTRICTION_FOUND",
        quantityLimit: [
          expect.objectContaining({ status: "NO_RESTRICTION_FOUND" }),
        ],
      },
      {
        policyVersion: policy.release.id,
        status: "NO_RESTRICTION_FOUND",
        quantityLimit: [
          expect.objectContaining({ status: "NO_RESTRICTION_FOUND" }),
        ],
      },
    ]);
    const baselineSession = await openSession(baselineApp);

    // 승인: 검증 통과한 운영 요청 수정안, 기준 커밋 = 활성 정책 버전의 커밋
    const proposal = await recordProposal(fixture.validated, policy.commitSha);
    const approver = await reviewer();
    const attempt = await operations.approve({
      reviewerId: approver.id,
      proposalId: proposal.id,
      environmentId: policy.environment,
      reason: "판정 변화표와 원문 확인",
    });
    expect(attempt).toMatchObject({
      previousReleaseId: policy.release.id,
      targetReleaseId: null,
    });
    ownedLocks.add(attempt!.id);

    // 반영 작업: PR → CI → 머지 → 머지 커밋을 수정안 정책 버전으로 적재(활성화하지 않음)
    const merged = await mergeCommit(fixture.validated);
    const head = "c".repeat(40);
    expect(await operations.recordPullRequest(attempt!.id, 1, head)).toBe(true);
    expect(await operations.recordCi(attempt!.id, head, true)).toBe(true);
    expect(
      await operations.recordMerge(attempt!.id, head, merged.commitSha)
    ).toBe(true);
    const release = await loadPolicyRelease(createPolicyReleaseStore(prisma), {
      commitSha: merged.commitSha,
      files: merged.files,
      changeProposalVersionId: proposal.id,
    });
    expect(
      await prisma.serviceEnvironment.findUniqueOrThrow({
        where: { id: policy.environment },
      })
    ).toMatchObject({ activeReleaseId: policy.release.id });
    expect(await operations.linkRelease(attempt!.id, release.id)).toBe(true);
    expect(await operations.activate(attempt!.id)).toBe(true);

    // 적재 후: 새 실행본은 새 정책 버전으로 판정하고, 예전 판정 세션은 409를 받는다
    const releasedApp = appFor(merged.commitSha);
    const after = await verdicts(releasedApp);
    expect(after).toEqual([
      {
        policyVersion: release.id,
        status: "APPROVAL_REQUIRED",
        quantityLimit: [
          expect.objectContaining({ status: "APPROVAL_REQUIRED" }),
        ],
      },
      // 한도(150 mg) 이내인 입력은 바뀌지 않는다
      { ...before[1], policyVersion: release.id },
    ]);
    await request(releasedApp.app)
      .post("/api/assessments")
      .send(baselineSession)
      .expect(409)
      .expect(({ body }) =>
        expect(body).toMatchObject({
          code: "POLICY_VERSION_CHANGED",
          activePolicyVersion: release.id,
        })
      );
    const releasedSession = await openSession(releasedApp);

    // 복구: 반영 작업이 이전 정책 버전을 다시 활성화한다(상태 검사 실패를 가정)
    expect(await operations.restore(attempt!.id)).toBe(true);
    const restoredApp = appFor(policy.commitSha);
    expect(await verdicts(restoredApp)).toEqual(before);
    await request(restoredApp.app)
      .post("/api/assessments")
      .send(releasedSession)
      .expect(409)
      .expect(({ body }) =>
        expect(body).toMatchObject({
          code: "POLICY_VERSION_CHANGED",
          activePolicyVersion: policy.release.id,
        })
      );
    expect(
      await operations.finishDeployment(
        attempt!.id,
        "FAILED",
        "상태 검사 실패를 가정한 복구"
      )
    ).toBe(true);
    ownedLocks.delete(attempt!.id);

    // 감사 기록: 원문 스냅샷, 수정안, 승인자, 검증 결과, 기준/새 커밋, 활성화·복구 시각
    const audit = await operations.readDeploymentAudit(attempt!.id);
    const decision = audit!.reviewDecision;
    const version = decision.changeProposalVersion;
    expect(audit).toMatchObject({
      status: "FAILED",
      recovery: "RESTORED",
      mergeCommitSha: merged.commitSha,
      previousRelease: { policyCommitSha: policy.commitSha },
      targetRelease: {
        policyCommitSha: merged.commitSha,
        creationPath: "CHANGE_PROPOSAL",
      },
    });
    expect(decision).toMatchObject({
      outcome: "APPROVED",
      reviewer: { id: approver.id },
      baselineCommitSha: policy.commitSha,
      patchSha256: fixture.validated.proposalHash,
    });
    expect(version).toMatchObject({
      patchSha256: fixture.validated.proposalHash,
      approvable: true,
      maintenanceRun: { status: "DONE", result: "VALIDATED" },
    });
    expect(
      version.validations.map(({ kind, passed }) => ({ kind, passed }))
    ).toEqual([{ kind: "SANDBOX", passed: true }]);
    expect(
      version.maintenanceRun.snapshots.map(({ sourceSnapshot }) => ({
        id: sourceSnapshot.sourceDocumentId,
        url: sourceSnapshot.sourceDocument.url,
        sha256: sourceSnapshot.sourceSha256,
      }))
    ).toEqual(fixture.validated.sources);
    expect(audit!.activatedAt).toBeInstanceOf(Date);
    expect(audit!.restoredAt!.getTime()).toBeGreaterThanOrEqual(
      audit!.activatedAt!.getTime()
    );
    expect(
      await prisma.policyRelease.findUniqueOrThrow({
        where: { id: release.id },
      })
    ).toMatchObject({ originChangeProposalVersionId: proposal.id });
  },
  120_000
);

test.skipIf(!testDatabaseUrl)(
  "검증 실패하거나 기준 커밋이 활성 정책 버전과 다른 수정안은 승인·반영되지 않는다(E2E02)",
  async () => {
    const operations = createPolicyOperationsRepository(prisma);
    const approver = await reviewer();
    const approve = (proposalId: string) =>
      operations.approve({
        reviewerId: approver.id,
        proposalId,
        environmentId: policy.environment,
        reason: "승인 시도",
      });
    const active = await prisma.serviceEnvironment.findUniqueOrThrow({
      where: { id: policy.environment },
    });
    const decisions = async (id: string) =>
      prisma.reviewDecision.count({ where: { changeProposalVersionId: id } });

    // 검증 실패 수정안(승인 가능 아님, 전체 검증 실패)
    const failed = await recordProposal(fixture.failed, policy.commitSha);
    expect(await approve(failed.id)).toBeNull();
    expect(await decisions(failed.id)).toBe(0);

    // 기준 커밋이 활성 정책 버전과 다른 수정안: 재검증해 새 기준의 수정안으로 다시 승인받아야 한다
    const stale = await recordProposal(fixture.validated, "0".repeat(40));
    expect(await approve(stale.id)).toBeNull();
    expect(await decisions(stale.id)).toBe(0);

    // 독립 정답 평가가 있는 수정안은 마지막 독립 정답 평가가 틀리면 승인되지 않는다(ADR-0007)
    const wrong = await recordProposal(fixture.validated, policy.commitSha);
    await prisma.validationAttempt.create({
      data: {
        changeProposalVersionId: wrong.id,
        kind: "GROUND_TRUTH",
        passed: false,
        finishedAt: new Date(),
      },
    });
    expect(await approve(wrong.id)).toBeNull();
    expect(await decisions(wrong.id)).toBe(0);

    // 승인 뒤 반영 전에 활성 정책 버전이 바뀌면 활성 전환하지 않고, 복구 대상도 아니다(STALE)
    const proposal = await recordProposal(fixture.validated, policy.commitSha);
    const attempt = await approve(proposal.id);
    expect(attempt).not.toBeNull();
    ownedLocks.add(attempt!.id);
    const merged = await mergeCommit(fixture.validated);
    const head = "d".repeat(40);
    await operations.recordPullRequest(attempt!.id, 2, head);
    await operations.recordCi(attempt!.id, head, true);
    await operations.recordMerge(attempt!.id, head, merged.commitSha);
    const release = await loadPolicyRelease(createPolicyReleaseStore(prisma), {
      commitSha: merged.commitSha,
      files: merged.files,
      changeProposalVersionId: proposal.id,
    });
    expect(await operations.linkRelease(attempt!.id, release.id)).toBe(true);
    const other = await commitPolicyFiles(
      policy.files,
      `other ${randomUUID()}`
    );
    const moved = await loadPolicyRelease(createPolicyReleaseStore(prisma), {
      ...other,
      environment: policy.environment,
    });
    expect(await operations.activate(attempt!.id)).toBe(false);
    expect(await operations.restore(attempt!.id)).toBe(false);
    expect(
      await operations.finishDeployment(attempt!.id, "FAILED", "기준 변경")
    ).toBe(true);
    ownedLocks.delete(attempt!.id);
    expect(
      await prisma.serviceEnvironment.findUniqueOrThrow({
        where: { id: policy.environment },
      })
    ).toMatchObject({
      activeReleaseId: moved.id,
      activationGeneration: active.activationGeneration + 1,
    });
    expect(await operations.readDeploymentAudit(attempt!.id)).toMatchObject({
      recovery: "STALE",
      activatedAt: null,
      restoredAt: null,
    });
  },
  120_000
);
