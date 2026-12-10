import type {
  CurrentPolicySnapshot,
  CurrentRegulation,
} from "../entity/current-policy.js";
import { canonicalJson, contentSha256 } from "../entity/canonical-json.js";
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";
import { readCurrentPolicy } from "./current-policy.js";

/**
 * 승인한 변경을 현재 정책에 쓰는 유일한 경로(#501, ADR-0018). 잠금, 재확인, 정책 갱신, 변경 기록을
 * 한 트랜잭션으로 한다. 판정은 요청마다 DB를 읽으므로 무효화할 캐시는 없다.
 */

interface Target {
  targetKind: "REGULATION" | "INGREDIENT_GROUP";
  targetId: string;
  evidence: { sourceId: string; snapshotSha256: string }[];
}

/** 변경 기록의 전후 문서 */
export interface ChangedDocument {
  targetKind: Target["targetKind"];
  targetId: string;
  document: unknown;
}

type Planned<Delta> = { deltas: Delta[]; confirm: string; held: unknown[] };

interface Options<Delta extends Target> {
  /** 승인할 수정안의 실행. `corrects`를 주면 쓰지 않는다. */
  runId?: string;
  /** 보정할 변경 기록 ID */
  corrects?: string;
  /** 미리보기에서 확인한 해시. 없으면 아무것도 쓰지 않는다. */
  confirm?: string;
  approvedBy: string;
  /** 승인 대상 선택과 적용(`loaders/policy-change.ts`) */
  plan: {
    target: (proposalJson: unknown, approvable: boolean) => Planned<Delta>;
    correction: (
      changeId: string,
      log: { before: ChangedDocument[]; after: ChangedDocument[] },
      originals: Delta[],
      current: CurrentPolicySnapshot
    ) => Planned<Delta>;
    apply: (
      current: CurrentPolicySnapshot,
      deltas: Delta[]
    ) => { next: CurrentPolicySnapshot; changed: unknown[] };
  };
}

const content = (policy: CurrentPolicySnapshot) =>
  canonicalJson([policy.regulations, policy.groups]);

const documentOf = (
  policy: CurrentPolicySnapshot,
  { targetKind, targetId }: Target
) =>
  (targetKind === "REGULATION"
    ? policy.regulations.find((r) => r.regulationId === targetId)
    : policy.groups.find((g) => g.name === targetId)) ?? null;

async function snapshotId(
  db: Prisma.TransactionClient,
  sourceDocumentId: string,
  sourceSha256: string
) {
  const found = await db.sourceSnapshot.findFirst({
    where: { sourceDocumentId, sourceSha256 },
    orderBy: { id: "asc" },
    select: { id: true },
  });
  if (!found) throw new Error(`근거 원문 스냅샷이 없음: ${sourceDocumentId}`);
  return found.id;
}

async function regulationRow(
  db: Prisma.TransactionClient,
  { targetIngredientIds, evidence, ...regulation }: CurrentRegulation
) {
  const stored = [];
  for (const { sourceSha256, ...item } of evidence) {
    stored.push({
      ...item,
      sourceSnapshotId: await snapshotId(db, item.sourceId, sourceSha256),
    });
  }
  return {
    ...regulation,
    parameters: regulation.parameters as Prisma.InputJsonValue,
    nextActions: regulation.nextActions ?? Prisma.DbNull,
    targetIngredientsJson: targetIngredientIds,
    evidenceJson: stored as Prisma.InputJsonValue,
  };
}

/** 바뀐 대상만 쓴다. 성분군은 규정이 가리키기 전에 만들고, 가리키는 규정이 없어진 뒤에 지운다. */
async function writeTargets(
  db: Prisma.TransactionClient,
  next: CurrentPolicySnapshot,
  targets: Target[]
) {
  const ids = (kind: Target["targetKind"]) => [
    ...new Set(
      targets.filter((t) => t.targetKind === kind).map((t) => t.targetId)
    ),
  ];
  const removedGroups: string[] = [];
  for (const name of ids("INGREDIENT_GROUP")) {
    const group = next.groups.find((g) => g.name === name);
    if (!group) {
      removedGroups.push(name);
      continue;
    }
    const ingredientsJson = group.ingredients;
    await db.currentIngredientGroup.upsert({
      where: { name },
      create: { name, ingredientsJson },
      update: { ingredientsJson },
    });
  }
  for (const regulationId of ids("REGULATION")) {
    const regulation = next.regulations.find(
      (r) => r.regulationId === regulationId
    );
    if (!regulation) {
      await db.currentRegulation.delete({ where: { regulationId } });
      continue;
    }
    const row = await regulationRow(db, regulation);
    await db.currentRegulation.upsert({
      where: { regulationId },
      create: row,
      update: row,
    });
  }
  await db.currentIngredientGroup.deleteMany({
    where: { name: { in: removedGroups } },
  });
}

export function applyPolicyChange<Delta extends Target>(
  prisma: PrismaClient,
  { runId, corrects, confirm, approvedBy, plan }: Options<Delta>
) {
  return prisma.$transaction(
    async (db) => {
      // 잠금을 첫 읽기로 해야 뒤의 읽기가 앞선 승인의 커밋을 본다.
      await db.$queryRaw`SELECT id FROM current_policy_state WHERE id = 1 FOR UPDATE`;
      const findChange = (id: string) =>
        db.policyChangeLog.findUnique({ where: { id } });
      let source = { runId, version: undefined as number | undefined };
      let log;
      if (corrects !== undefined) {
        // 반영한 보정은 전후 값이 더는 맞지 않아 다시 만들 수 없으므로 먼저 본다.
        const done = confirm === undefined ? null : await findChange(confirm);
        if (
          confirm !== undefined &&
          (done?.validationJson as { corrects?: string } | undefined)
            ?.corrects === corrects
        )
          return {
            status: "ALREADY_APPLIED" as const,
            confirm,
            deltas: [],
            held: [],
            changed: [],
          };
        log = await findChange(corrects);
        if (!log) throw new Error(`없는 변경 기록: ${corrects}`);
        // 같은 대상을 나중에 바꾼 기록이 있으면, 값이 우연히 같아도 덮어쓰지 않는다.
        const targetsOf = (documents: unknown) =>
          (documents as ChangedDocument[]).map(
            (d) => `${d.targetKind}:${d.targetId}`
          );
        const own = new Set(targetsOf(log.beforeJson));
        const later = await db.policyChangeLog.findMany({
          where: { id: { not: log.id }, approvedAt: { gte: log.approvedAt } },
          select: { id: true, beforeJson: true },
        });
        const newer = later.find((item) =>
          targetsOf(item.beforeJson).some((target) => own.has(target))
        );
        if (newer)
          throw new Error(
            `같은 대상을 나중에 바꾼 기록이 있음. 그 기록부터 보정하세요: ${newer.id}`
          );
        // 규제 영역·근거는 원래 수정안의 것을 쓴다. 보정 기록도 원래 수정안을 가리킨다.
        const record = log.validationJson as {
          runId: string;
          proposalVersion: number;
        };
        source = { runId: record.runId, version: record.proposalVersion };
      }
      if (source.runId === undefined)
        throw new Error("실행 ID나 변경 ID가 필요함");
      const proposal = await db.changeProposalVersion.findFirst({
        where: { maintenanceRunId: source.runId, version: source.version },
        orderBy: { version: "desc" },
      });
      if (!proposal) throw new Error(`수정안이 없는 실행: ${source.runId}`);
      let target = plan.target(proposal.proposalJson, proposal.approvable);
      const current = await readCurrentPolicy(db);
      if (!current) throw new Error("현재 정책을 적재하지 않았습니다.");
      if (log)
        target = plan.correction(
          log.id,
          {
            before: log.beforeJson as unknown as ChangedDocument[],
            after: log.afterJson as unknown as ChangedDocument[],
          },
          target.deltas,
          current
        );
      if (confirm !== undefined && confirm !== target.confirm)
        throw new Error(
          "확인한 해시가 승인 대상과 다름. 해시 없이 다시 확인하세요."
        );
      const { deltas, held } = target;
      const base = { confirm: target.confirm, deltas, held };
      if (await findChange(target.confirm))
        return { status: "ALREADY_APPLIED" as const, ...base, changed: [] };

      const { next, changed } = plan.apply(current, deltas);
      for (const { evidence } of deltas) {
        for (const item of evidence) {
          await snapshotId(db, item.sourceId, item.snapshotSha256);
        }
      }
      if (confirm === undefined)
        return { status: "PREVIEW" as const, ...base, changed };

      await writeTargets(db, next, deltas);
      // 저장한 것을 다시 읽어 검증한 결과와 같은지 본다.
      const written = (await readCurrentPolicy(db))!;
      if (content(written) !== content(next))
        throw new Error("저장한 정책이 검증한 결과와 다름");
      const documents = (policy: CurrentPolicySnapshot) =>
        deltas.map((delta) => ({
          targetKind: delta.targetKind,
          targetId: delta.targetId,
          document: documentOf(policy, delta),
        })) as unknown as Prisma.InputJsonValue;
      await db.policyChangeLog.create({
        data: {
          id: target.confirm,
          approvedBy,
          beforeJson: documents(current),
          afterJson: documents(written),
          evidenceSha256: contentSha256(deltas.map((d) => d.evidence)),
          validationJson: {
            runId: source.runId,
            corrects,
            proposalVersion: proposal.version,
            // 보정은 원래 수정안의 샌드박스 검증을 받은 것이 아니다.
            validations: log ? [] : proposal.validationsJson,
            beforeStateHash: current.stateHash,
            afterStateHash: written.stateHash,
            changed,
          } as unknown as Prisma.InputJsonValue,
        },
      });
      return { status: "APPLIED" as const, ...base, changed };
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      timeout: 120_000,
    }
  );
}
