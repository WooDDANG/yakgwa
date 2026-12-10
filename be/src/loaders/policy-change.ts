import { z } from "zod";
import { regulationDeltaV3 } from "../dto/regulation-delta-v3.dto.js";
import { contentSha256 } from "../entity/canonical-json.js";
import type { CurrentPolicySnapshot } from "../entity/current-policy.js";
import {
  applyPolicyDelta,
  changedAssessments,
} from "./current-policy-delta.js";

/**
 * 저장된 수정안에서 승인 대상을 고르고, 현재 정책에 적용한 결과를 만든다(#501). DB를 읽거나 쓰지 않는다.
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

export const planPolicyChange = { target: approvalTarget, apply: applyDeltas };
