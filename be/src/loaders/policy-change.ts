import { z } from "zod";
import {
  regulationDeltaV3,
  type RegulationDeltaV3,
} from "../dto/regulation-delta-v3.dto.js";
import { canonicalJson, contentSha256 } from "../entity/canonical-json.js";
import type {
  CurrentPolicySnapshot,
  CurrentRegulation,
} from "../entity/current-policy.js";
import type { ChangedDocument } from "../repositories/policy-change.js";
import {
  applyPolicyDelta,
  changedAssessments,
} from "./current-policy-delta.js";

/**
 * 저장된 수정안(보정이면 변경 기록)에서 승인 대상을 고르고, 현재 정책에 적용한 결과를 만든다(#501). DB를 읽거나 쓰지 않는다.
 * 승인 대상은 `proposal.json`의 `delta_v3` 중 검증 통과 항목이다. Delta v2는 승인할 수 없다.
 */

const storedProposal = z.object({
  run_id: z.string(),
  purpose: z.literal("operation"),
  delta_v3: z.object({
    purpose: z.literal("operation"),
    items: z.array(
      z.object({
        id: z.string(),
        status: z.string().optional(),
        reasons: z.array(z.string()).default([]),
        delta: z.unknown().optional(),
      })
    ),
  }),
});

function reject(reason: string): never {
  throw new Error(reason);
}

/** 승인 대상과 그 해시. `approvable`은 BE가 저장한 수정안의 값이다. */
function approvalTarget(proposalJson: unknown, approvable: boolean) {
  const proposal = storedProposal.safeParse(proposalJson);
  if (!approvable || !proposal.success)
    reject(
      "승인할 수 없는 수정안입니다(시연 요청, 검증 실패 또는 Delta 3.0.0 없음)."
    );
  const { run_id: runId, delta_v3: record } = proposal.data;
  const items = record.items.filter((item) => item.status === "VALIDATED");
  if (!items.length)
    reject(
      `검증 통과한 Delta 3.0.0이 없습니다: ${record.items.flatMap((i) => i.reasons).join("; ")}`
    );
  const deltas = items.map((item) => {
    const delta = regulationDeltaV3.safeParse(item.delta);
    if (!delta.success)
      reject(`Delta 3.0.0 계약(엔진 계약)에 맞지 않음: ${item.id}`);
    if (delta.data.hypothetical) reject(`가상 변경: ${item.id}`);
    if (delta.data.unresolvedQuestions.length)
      reject(`미해결 질문이 남은 변경: ${item.id}`);
    return delta.data;
  });
  return {
    deltas,
    confirm: contentSha256({ runId, deltas }),
    held: record.items
      .filter((item) => item.status !== "VALIDATED")
      .map(({ id, reasons }) => ({ id, reasons })),
  };
}

type StoredDocument = Partial<CurrentRegulation> & Record<string, unknown>;

/**
 * 변경 기록의 전후 값을 뒤집은 보정 Delta(#502). 변경 전 값은 현재가 아니라 기록의 `after`라서,
 * 그 뒤에 같은 값이 바뀌었으면 적용에서 거절된다.
 */
function correctionTarget(
  changeId: string,
  log: { before: ChangedDocument[]; after: ChangedDocument[] },
  originals: RegulationDeltaV3[],
  current: CurrentPolicySnapshot
) {
  const key = (item: { targetKind: string; targetId: string }) =>
    `${item.targetKind}:${item.targetId}`;
  // 성분군 문서의 `name`은 Delta 문서에 없다.
  const documentIn = (documents: ChangedDocument[], id: string) => {
    const found = documents.find((item) => key(item) === id)?.document;
    if (!found) return null;
    const document = { ...(found as StoredDocument) };
    delete document.name;
    return document;
  };
  const originalOf = new Map(originals.map((d) => [key(d), d]));
  // 기록의 역순으로 되돌린다(새 성분군을 쓰는 규정을 성분군보다 먼저 없앤다). 보정의 보정은 다시 뒤집힌다.
  const targets = new Set([...log.before].reverse().map(key));
  const deltas = [...targets].map((id) => {
    const original = originalOf.get(id)!;
    const before = documentIn(log.before, id);
    const after = documentIn(log.after, id);
    const { targetKind, targetId, jurisdiction, regulatoryArea } = original;
    // 되살리는 근거가 대조되도록 원래 수정안의 근거에 되돌릴 문서의 근거를 더한다.
    const restored = (before?.evidence ?? []).map((item) => ({
      sourceId: item.sourceId,
      snapshotSha256: item.sourceSha256,
      locator: item.locator,
      excerpt: item.quote || item.locator,
    }));
    const change =
      before === null
        ? {
            op: "REMOVE",
            removal: { basis: "REPEALED" },
            proposedChanges: [{ path: "", before: after, after: null }],
          }
        : after === null
          ? {
              op: "ADD",
              proposedChanges: [{ path: "", before: null, after: before }],
            }
          : {
              op: "UPDATE",
              proposedChanges: Object.keys(before)
                .filter(
                  (field) =>
                    canonicalJson(before[field]) !==
                      canonicalJson(after[field]) &&
                    // 성분군을 쓰는 규정의 대상 성분은 성분군에서 따라온다.
                    !(
                      field === "targetIngredientIds" &&
                      before.ingredientGroupName
                    )
                )
                .map((field) => ({
                  path: `/${field}`,
                  before: after[field],
                  after: before[field],
                })),
            };
    return regulationDeltaV3.parse({
      contractVersion: "3.0.0",
      id: `correct-${original.id}`,
      jurisdiction,
      regulatoryArea,
      targetKind,
      targetId,
      baseStateHash: current.stateHash,
      evidence: [...original.evidence, ...restored],
      unresolvedQuestions: [],
      hypothetical: false,
      ...change,
    });
  });
  return {
    deltas,
    confirm: contentSha256({ corrects: changeId, deltas }),
    held: [],
  };
}

/** 모든 Delta를 차례로 적용한다. 하나라도 맞지 않으면 던진다. */
function applyDeltas(
  current: CurrentPolicySnapshot,
  deltas: ReturnType<typeof approvalTarget>["deltas"]
) {
  let next = current;
  for (const delta of deltas) {
    if (delta.baseStateHash !== current.stateHash)
      reject("상태 해시가 현재 정책과 다름. 수정안을 다시 만드세요.");
    const applied = applyPolicyDelta(next, {
      ...delta,
      baseStateHash: next.stateHash,
    });
    if (!applied.ok) reject(applied.errors.join("; "));
    next = applied.policy;
  }
  return { next, changed: changedAssessments(current, next) };
}

export const planPolicyChange = {
  target: approvalTarget,
  correction: correctionTarget,
  apply: applyDeltas,
};
