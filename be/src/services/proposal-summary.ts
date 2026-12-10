import { z } from "zod";
import {
  decisionLabels,
  type DecisionStatus,
} from "../entity/decision-status.js";
import type {
  NotApprovableCode,
  ProposalChange,
  ProposalEvidence,
  ProposalGroundTruth,
  ProposalHumanCheck,
  ProposalImpact,
  ProposalSummary,
  RunSnapshotView,
} from "../entity/maintenance-run-view.js";

// AI `proposal.json`(contracts/change-proposal.schema.json) 중 화면에 보여 주는 부분.
// 저장된 원문은 AI가 계약대로 만든 것이지만 BE가 믿고 모양을 가정하지 않는다. 구역마다 따로 읽어,
// 한 구역이 모양에 맞지 않아도 나머지는 보여 준다.
const text = z.string();
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);

const legacyDelta = z.object({
  id: text,
  op: text.nullish(),
  rule_id: text.nullish(),
  summary_ko: text.nullish(),
  effect: text.nullish(),
  source_id: text.nullish(),
  source_url: text.nullish(),
  quote: text.nullish(),
});

const v2Delta = z.object({
  id: text,
  op: text.nullish(),
  targetRuleId: text.nullish(),
  hypothetical: z.boolean().nullish(),
  unresolvedQuestions: z.array(text).nullish(),
  evidence: z
    .array(
      z.object({
        sourceId: text,
        snapshotSha256: sha256,
        locator: text,
        excerpt: text,
      })
    )
    .nullish(),
});

const impactRow = z.object({
  id: text,
  label_ko: text,
  before: text.nullable(),
  after: text.nullable(),
  changed: z.boolean(),
  looser: z.boolean(),
  rules_after: z.array(text),
});

/** 판정 상태 코드를 표시 문구로. AI가 준 값이라 모르는 코드는 그대로 쓴다. */
function decisionText(code: string | null) {
  if (code === null) return "판정 없음";
  return Object.hasOwn(decisionLabels, code)
    ? decisionLabels[code as DecisionStatus]
    : code;
}

/** 받침이 있으면(ㄹ 제외) `으로`, 아니면 `로`. 한글이 아닌 글자로 끝나면 `로`를 쓴다. */
function toParticle(word: string) {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  if (code < 0 || code > 11171) return "로";
  const final = code % 28;
  return final === 0 || final === 8 ? "로" : "으로";
}

/** 대표 입력의 변경 전후 판정을 고정 문구로 풀어 쓴다. 예: `… 판정이 '반입 금지'에서 '판단 보류'로 바뀌어요.` */
function describeImpact(row: z.infer<typeof impactRow>) {
  const before = decisionText(row.before);
  const after = decisionText(row.after);
  if (!row.changed) return `${row.label_ko}: 판정이 '${after}' 그대로예요.`;
  const sentence = `${row.label_ko}: 판정이 '${before}'에서 '${after}'${toParticle(after)} 바뀌어요.`;
  return row.looser
    ? `${sentence} 이전보다 느슨해지니 승인 전에 꼭 확인하세요.`
    : sentence;
}

const groundTruth = z.object({
  source: text,
  total: z.number().int(),
  failed: z.number().int(),
  under: z.number().int().nullish(),
  error: text.nullish(),
  cases: z
    .array(
      z.object({
        id: text,
        label_ko: text,
        expect: text,
        got: text.nullable(),
        ok: z.boolean(),
        under: z.boolean(),
      })
    )
    .nullish(),
});

const route = z.object({
  kind: text,
  reason: text.nullish(),
  risk: text.nullish(),
});

const escalation = z.object({
  delta: text,
  reason: text,
  retryable: z.boolean(),
});

const snapshotRef = z.object({ source_id: text, new_hash: sha256 });

const proposalFields = z.object({
  status: text.nullish(),
  deltas: z.unknown().optional(),
  regulation_deltas: z.unknown().optional(),
  impact: z.unknown().optional(),
  routes: z.unknown().optional(),
  escalations: z.unknown().optional(),
  ground_truth: z.unknown().optional(),
  snapshots: z.unknown().optional(),
  target_kind: text.nullish(),
  purpose: text.nullish(),
});

/** 모양이 맞는 항목만 남긴다. 목록이 아니면 빈 목록이다. */
function items<T>(schema: z.ZodType<T>, value: unknown): T[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const parsed = schema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

/**
 * 수정안의 `proposal.json`에서 근거·변경 전후 판정·사람 확인 항목과 승인할 수 없는 까닭을 꺼낸다.
 * `approvable`은 BE에 저장된 수정안 단위의 값이며(AI가 준 값), 거짓일 때만 까닭을 계산한다.
 * 까닭의 문장은 화면이 코드로 정하고, 여기서는 분류 코드만 만든다.
 */
export function summarizeProposal(
  proposalJson: unknown,
  approvable: boolean,
  runSnapshots: RunSnapshotView[]
): ProposalSummary {
  const parsed = proposalFields.safeParse(proposalJson);
  const fields = parsed.success ? parsed.data : {};
  const legacy = items(legacyDelta, fields.deltas);
  const v2 = items(v2Delta, fields.regulation_deltas);
  const sourceUrls = new Map(
    runSnapshots.map((snapshot) => [snapshot.sourceId, snapshot.sourceUrl])
  );
  const currentHashes = new Map<string, string>();
  for (const { source_id, new_hash } of items(snapshotRef, fields.snapshots)) {
    currentHashes.set(source_id, new_hash);
  }

  const changes: ProposalChange[] = [
    ...v2.map((delta) => ({
      id: delta.id,
      op: delta.op ?? null,
      targetRuleId: delta.targetRuleId ?? null,
      summaryKo: null,
      effect: null,
    })),
    ...legacy.map((delta) => ({
      id: delta.id,
      op: delta.op ?? null,
      targetRuleId: delta.rule_id ?? null,
      summaryKo: delta.summary_ko ?? null,
      effect: delta.effect ?? null,
    })),
  ];

  const evidence: ProposalEvidence[] = [
    ...v2.flatMap((delta) =>
      (delta.evidence ?? []).map((item) => ({
        changeId: delta.id,
        sourceId: item.sourceId,
        sourceUrl: sourceUrls.get(item.sourceId) ?? null,
        excerpt: item.excerpt,
        locator: item.locator,
        snapshotSha256: item.snapshotSha256,
      }))
    ),
    ...legacy.flatMap((delta) =>
      delta.quote && delta.source_id
        ? [
            {
              changeId: delta.id,
              sourceId: delta.source_id,
              sourceUrl:
                sourceUrls.get(delta.source_id) ?? delta.source_url ?? null,
              excerpt: delta.quote,
              locator: null,
              snapshotSha256: currentHashes.get(delta.source_id) ?? null,
            },
          ]
        : []
    ),
  ];

  const impact: ProposalImpact[] = items(impactRow, fields.impact).map(
    (row) => ({
      id: row.id,
      label: row.label_ko,
      before: row.before,
      after: row.after,
      changed: row.changed,
      looser: row.looser,
      rulesAfter: row.rules_after,
      description: describeImpact(row),
    })
  );

  const humanChecks: ProposalHumanCheck[] = [
    ...items(escalation, fields.escalations).map((item) => ({
      kind: "ESCALATION" as const,
      changeId: item.delta,
      text: item.reason,
      retryable: item.retryable,
    })),
    ...v2.flatMap((delta) =>
      (delta.unresolvedQuestions ?? []).map((question) => ({
        kind: "UNRESOLVED_QUESTION" as const,
        changeId: delta.id,
        text: question,
        retryable: null,
      }))
    ),
    ...Object.entries(
      fields.routes && typeof fields.routes === "object"
        ? (fields.routes as Record<string, unknown>)
        : {}
    ).flatMap(([changeId, value]) => {
      const parsedRoute = route.safeParse(value);
      return parsedRoute.success && parsedRoute.data.risk
        ? [
            {
              kind: "RISK" as const,
              changeId,
              text: parsedRoute.data.risk,
              retryable: null,
            },
          ]
        : [];
    }),
  ];

  const truth = groundTruth.safeParse(fields.ground_truth);
  const groundTruthView: ProposalGroundTruth | null = truth.success
    ? {
        source: truth.data.source,
        total: truth.data.total,
        failed: truth.data.failed,
        under: truth.data.under ?? 0,
        couldNotRun: Boolean(truth.data.error),
        cases: (truth.data.cases ?? []).map((item) => ({
          id: item.id,
          label: item.label_ko,
          expect: item.expect,
          got: item.got,
          ok: item.ok,
          under: item.under,
        })),
      }
    : null;

  const notApprovable: NotApprovableCode[] = [];
  if (!approvable) {
    if (fields.status === "FAILED") notApprovable.push("VALIDATION_FAILED");
    if (fields.status === "UNVALIDATED") notApprovable.push("NOT_VALIDATED");
    if (
      groundTruthView &&
      (groundTruthView.failed > 0 ||
        groundTruthView.under > 0 ||
        groundTruthView.couldNotRun)
    ) {
      notApprovable.push("GROUND_TRUTH_FAILED");
    }
    if (v2.some((delta) => delta.hypothetical)) {
      notApprovable.push("HYPOTHETICAL_RULE");
    }
    // 계약상 target_kind가 없으면 데모 대상이다
    if (parsed.success && (fields.target_kind ?? "demo") === "demo") {
      notApprovable.push("DEMO_TARGET");
    }
    if (fields.purpose === "demo") notApprovable.push("DEMO_REQUEST");
    if (humanChecks.some((check) => check.kind === "UNRESOLVED_QUESTION")) {
      notApprovable.push("UNRESOLVED_QUESTIONS");
    }
    if (notApprovable.length === 0) notApprovable.push("NOT_MARKED_APPROVABLE");
  }

  return {
    changes,
    evidence,
    impact,
    humanChecks,
    groundTruth: groundTruthView,
    notApprovable,
  };
}
