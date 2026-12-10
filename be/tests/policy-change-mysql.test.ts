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

/** 관리자 승인 → 현재 정책 반영(#501), 중복·동시 승인과 보정(#502) */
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

/** 앞 시험이 반영한 변경 기록 ID */
let appliedId = "";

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
    appliedId = preview.confirm;
    expect((await apply(runId, preview.confirm)).status).toBe(
      "ALREADY_APPLIED"
    );
  }
);

const correct = (corrects: string, confirm?: string) =>
  withTestPrisma((prisma) =>
    applyPolicyChange(prisma, {
      corrects,
      confirm,
      approvedBy: "시험 관리자",
      plan: planPolicyChange,
    })
  );

/** 성분군에서 구성원 하나를 빼는 Delta의 수정안 */
async function removal(ingredient: string) {
  const delta = await groupDelta();
  const [change] = delta.proposedChanges as {
    before: string[];
    after: string[];
  }[];
  change!.after = change!.before.filter((item) => item !== ingredient);
  return proposal([delta]);
}

const members = async () =>
  (await current())!.groups.find((g) => g.name === "jp-prohibited")!
    .ingredients;

test.skipIf(!testDatabaseUrl)(
  "보정은 변경 기록으로 만들어 같은 확인·승인을 거치고, 이후의 다른 변경은 남긴다",
  async () => {
    expect(await status()).not.toBe("PROHIBITED");

    const preview = await correct(appliedId);
    expect(preview.status).toBe("PREVIEW");
    expect(preview.changed).not.toHaveLength(0);
    expect(await status()).not.toBe("PROHIBITED");

    expect((await correct(appliedId, preview.confirm)).status).toBe("APPLIED");
    expect(await status()).toBe("PROHIBITED");
    expect(await logCount(preview.confirm)).toBe(1);
    expect((await correct(appliedId, preview.confirm)).status).toBe(
      "ALREADY_APPLIED"
    );
    // 이미 되돌린 변경은 보정 기록이 뒤에 있다
    await expect(correct(appliedId)).rejects.toThrow(/나중에 바꾼 기록/);
    // 다른 기록 ID를 확인 해시로 넣어도 반영했다고 답하지 않는다
    await expect(correct(appliedId, appliedId)).rejects.toThrow(/나중에/);
    // 같은 대상이 그 뒤에 또 바뀌었으면 덮어쓰지 않는다
    const other = await removal(
      (await members()).find((item) => item !== "metamfetamine")!
    );
    await apply(other, (await apply(other)).confirm);
    await expect(correct(preview.confirm)).rejects.toThrow(/나중에 바꾼 기록/);
    await expect(correct("0".repeat(64))).rejects.toThrow(/변경 기록/);
  }
);

test.skipIf(!testDatabaseUrl)(
  "동시에 승인해도 한 번만 반영하고, 그 사이 정책이 바뀐 수정안은 다시 검증받게 한다",
  async () => {
    const [first, second] = (await members()).filter(
      (item) => item !== "metamfetamine"
    );
    const same = await removal(first!);
    const stale = await removal(second!);
    const { confirm } = await apply(same);
    const staleConfirm = (await apply(stale)).confirm;

    const results = await Promise.all([
      apply(same, confirm),
      apply(same, confirm),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([
      "ALREADY_APPLIED",
      "APPLIED",
    ]);
    await expect(apply(stale, staleConfirm)).rejects.toThrow(/상태 해시/);
    expect(await members()).toContain(second);
    expect(await logCount(staleConfirm)).toBe(0);
  }
);

test.skipIf(!testDatabaseUrl)(
  "새 성분군과 그 규정의 추가는 보정하고, 보정을 다시 보정할 수 있다",
  async () => {
    const snapshot = (await current())!;
    const base = await groupDelta();
    const source = snapshot.regulations.find(
      (r) => r.ingredientGroupName === "jp-prohibited"
    )!;
    const name = `tmp-group-${randomUUID().slice(0, 8)}`;
    const add = (targetKind: string, targetId: string, after: unknown) => ({
      ...base,
      id: targetId,
      targetKind,
      targetId,
      op: "ADD",
      evidence: source.evidence.map((item) => ({
        sourceId: item.sourceId,
        snapshotSha256: item.sourceSha256,
        locator: item.locator,
        excerpt: item.quote,
      })),
      proposedChanges: [{ path: "", before: null, after }],
    });
    const group = add("INGREDIENT_GROUP", name, { ingredients: ["tmp"] });
    const regulation = add("REGULATION", name, {
      ...source,
      regulationId: name,
      ingredientGroupName: name,
      targetIngredientIds: ["tmp"],
    });
    // 두 번째 Delta의 기준 해시는 승인할 때 차례로 맞춘다
    const runId = await proposal([group, regulation]);
    let id = (await apply(runId)).confirm;
    await apply(runId, id);
    const exists = async () =>
      (await current())!.regulations.some((r) => r.regulationId === name);

    // 보정을 확인한 뒤 다른 대상이 바뀌면 다시 확인해야 하고, 그 변경은 남는다
    const stale = await correct(id);
    const other = await removal(
      (await members()).find((item) => item !== "metamfetamine")!
    );
    await apply(other, (await apply(other)).confirm);
    const kept = await members();
    await expect(correct(id, stale.confirm)).rejects.toThrow(/확인한/);

    for (const expected of [false, true, false]) {
      id = (await correct(id, (await correct(id)).confirm)).confirm;
      expect(await exists()).toBe(expected);
    }
    expect(await members()).toEqual(kept);
  }
);
