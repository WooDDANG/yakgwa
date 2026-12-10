import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import { planPolicyChange } from "../src/loaders/policy-change.js";
import { readCurrentPolicy } from "../src/repositories/current-policy.js";
import { applyPolicyChange } from "../src/repositories/policy-change.js";
import { withTestPrisma } from "./support/mysql.js";
import {
  loadRepositoryPolicy,
  testDatabaseUrl,
} from "./support/policy-mysql.js";

/** 관리자 승인 → 현재 정책 반영(#501) */
let policy: Awaited<ReturnType<typeof loadRepositoryPolicy>>;

beforeAll(async () => {
  if (!testDatabaseUrl) return;
  policy = await loadRepositoryPolicy(testDatabaseUrl, {
    medications: {
      meth: {
        medicationClass: "PRESCRIPTION",
        ingredients: [
          {
            whoInn: "metamfetamine",
            amount: "5",
            amountUnit: "mg",
            basisQuantity: "1",
            basisUnit: "tablet",
          },
        ],
      },
    },
  });
}, 120_000);

afterAll(async () => {
  await policy?.close();
});

const status = async () =>
  (
    await policy.assess({
      destination: "JP",
      medications: [{ medicationId: policy.medicationId("meth") }],
    })
  ).medications[0]!.status;

const current = () =>
  withTestPrisma((prisma) => prisma.$transaction(readCurrentPolicy));

/** 반입 금지 성분군에서 metamfetamine을 빼는 Delta */
async function groupDelta(change: Record<string, unknown> = {}) {
  const snapshot = (await current())!;
  const group = snapshot.groups.find((g) => g.name === "jp-prohibited")!;
  const evidence = snapshot.regulations.find(
    (r) => r.ingredientGroupName === group.name
  )!.evidence[0]!;
  return {
    contractVersion: "3.0.0",
    id: "remove-meth",
    jurisdiction: "JP",
    regulatoryArea: "CONTROLLED_SUBSTANCE",
    baseStateHash: snapshot.stateHash,
    evidence: [
      {
        sourceId: evidence.sourceId,
        snapshotSha256: evidence.sourceSha256,
        locator: evidence.locator,
        excerpt: "시험용 가상 원문",
      },
    ],
    unresolvedQuestions: [],
    hypothetical: false,
    targetKind: "INGREDIENT_GROUP",
    targetId: group.name,
    op: "UPDATE",
    proposedChanges: [
      {
        path: "/ingredients",
        before: group.ingredients,
        after: group.ingredients.filter((i) => i !== "metamfetamine"),
      },
    ],
    ...change,
  };
}

/** 끝난 실행과 그 수정안 */
async function proposal(
  deltas: unknown[],
  { approvable = true, purpose = "operation" } = {}
) {
  return withTestPrisma(async (prisma) => {
    const run = await prisma.maintenanceRun.create({
      data: {
        id: randomUUID(),
        baselineReleaseId: policy.release.id,
        status: "DONE",
        eventsJson: [],
        snapshotsJson: [],
      },
    });
    await prisma.changeProposalVersion.create({
      data: {
        maintenanceRunId: run.id,
        version: 1,
        baselineCommitSha: policy.commitSha,
        approvable,
        proposalJson: {
          run_id: run.id,
          purpose,
          delta_v3: {
            purpose,
            items: deltas.map((delta, index) => ({
              id: `item-${index}`,
              status: "VALIDATED",
              reasons: [],
              delta: delta as object,
            })),
          },
        },
        patchText: "",
        patchSha256: "0".repeat(64),
        reportText: "",
        reportSha256: "0".repeat(64),
        validationsJson: [],
      },
    });
    return run.id;
  });
}

const apply = (runId: string, confirm?: string, approvedBy = "시험 관리자") =>
  withTestPrisma((prisma) =>
    applyPolicyChange(prisma, {
      runId,
      confirm,
      approvedBy,
      plan: planPolicyChange,
    })
  );

const logCount = (id: string) =>
  withTestPrisma((prisma) => prisma.policyChangeLog.count({ where: { id } }));

test.skipIf(!testDatabaseUrl)(
  "승인할 수 없는 수정안과 낡은·틀린 변경은 아무것도 바꾸지 않는다",
  async () => {
    const before = (await current())!.stateHash;
    const rejected = [
      [
        await proposal([await groupDelta()], { approvable: false }),
        /승인할 수 없는/,
      ],
      [
        await proposal([await groupDelta()], { purpose: "demo" }),
        /승인할 수 없는/,
      ],
      [
        await proposal([
          await groupDelta({ unresolvedQuestions: ["시행 전"] }),
        ]),
        /미해결/,
      ],
      [
        await proposal([await groupDelta({ baseStateHash: "a".repeat(64) })]),
        /상태 해시/,
      ],
      // 두 번째 변경의 변경 전 값은 첫 번째를 반영한 뒤와 맞지 않는다
      [await proposal([await groupDelta(), await groupDelta()]), /변경 전 값/],
    ] as const;
    for (const [runId, reason] of rejected) {
      await expect(apply(runId)).rejects.toThrow(reason);
    }
    expect((await current())!.stateHash).toBe(before);
    expect(await status()).toBe("PROHIBITED");
  }
);

test.skipIf(!testDatabaseUrl)(
  "승인하면 다음 판정부터 적용하고, 쓰다가 실패하면 전부 되돌리며, 한 번만 반영한다",
  async () => {
    const runId = await proposal([await groupDelta()]);
    const preview = await apply(runId);
    expect(preview.status).toBe("PREVIEW");
    expect(preview.changed).not.toHaveLength(0);
    expect(await status()).toBe("PROHIBITED");

    await expect(apply(runId, "0".repeat(64))).rejects.toThrow(/확인한/);
    // 정책을 쓴 뒤 변경 기록 저장이 실패한다(승인자 이름이 열보다 길다)
    await expect(
      apply(runId, preview.confirm, "가".repeat(500))
    ).rejects.toThrow();
    expect(await status()).toBe("PROHIBITED");
    expect(await logCount(preview.confirm)).toBe(0);

    expect((await apply(runId, preview.confirm)).status).toBe("APPLIED");
    expect(await status()).not.toBe("PROHIBITED");
    expect(await logCount(preview.confirm)).toBe(1);
    expect((await apply(runId, preview.confirm)).status).toBe(
      "ALREADY_APPLIED"
    );
  }
);
