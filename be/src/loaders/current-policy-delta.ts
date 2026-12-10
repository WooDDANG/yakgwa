import {
  currentRegulation,
  type RegulationDeltaV3,
} from "../dto/regulation-delta-v3.dto.js";
import { toAssessmentRule, type RuleView } from "../entity/assessment-input.js";
import { canonicalJson } from "../entity/canonical-json.js";
import {
  toCurrentPolicySnapshot,
  type CurrentPolicySnapshot,
  type CurrentRegulation,
} from "../entity/current-policy.js";
import { destinationClassFor } from "../entity/destination-class.js";
import { assessSelection } from "../policies/assessment.js";
import { normalizeQuote } from "./policy-release/policy-file-errors.js";
import { ruleHandlerFor } from "../policies/rule-handlers.js";

/**
 * 현재 정책 사본에 Delta 3.0.0을 적용하고 판정한다(#500). DB를 읽거나 쓰지 않는다.
 * 격리 검증 샌드박스가 쓴다.
 */

const same = (a: unknown, b: unknown) => canonicalJson(a) === canonicalJson(b);

function reject(reason: string): never {
  throw new Error(reason);
}

type Change = { path: string; before: unknown; after: unknown };

/** 변경 전 값이 모두 맞을 때만 사본에 새 값을 쓴다. 없는 위치의 변경 전 값은 null이다. */
function patched<T>(document: T, changes: readonly Change[]): T {
  const result = structuredClone(document);
  for (const [index, { path, before, after }] of changes.entries()) {
    if (
      changes.some(
        (other, i) =>
          i !== index &&
          (other.path === path || other.path.startsWith(`${path}/`))
      )
    )
      reject(`변경 경로가 겹침: ${path}`);
    const tokens = path
      .slice(1)
      .split("/")
      .map((token) => token.replaceAll("~1", "/").replaceAll("~0", "~"));
    const last = tokens.pop()!;
    let node = result as Record<string, unknown>;
    for (const token of tokens) {
      const next = Object.hasOwn(node, token) ? node[token] : null;
      if (!next || typeof next !== "object") reject(`없는 위치: ${path}`);
      node = next as Record<string, unknown>;
    }
    if (last === "__proto__") reject(`쓸 수 없는 위치: ${path}`);
    const value = Object.hasOwn(node, last) ? node[last] : null;
    if (!same(value, before)) reject(`변경 전 값이 현재 정책과 다름: ${path}`);
    node[last] = structuredClone(after);
  }
  return result;
}

/** 대상 항목 하나를 ADD·UPDATE·REMOVE한 목록 */
function changedItems<T>(
  items: readonly T[],
  delta: RegulationDeltaV3,
  idOf: (item: T) => string,
  documentOf: (item: T) => unknown,
  itemOf: (document: unknown) => T
): T[] {
  const current = items.find((item) => idOf(item) === delta.targetId);
  const rest = items.filter((item) => item !== current);
  if (delta.op === "ADD") {
    if (current) reject(`이미 있는 ID: ${delta.targetId}`);
    const added = itemOf(delta.proposedChanges[0].after);
    if (idOf(added) !== delta.targetId) reject("추가할 ID가 targetId와 다름");
    return [...rest, added];
  }
  if (!current) reject(`현재 정책에 없는 ID: ${delta.targetId}`);
  if (delta.op === "UPDATE")
    return [
      ...rest,
      itemOf(patched(documentOf(current), delta.proposedChanges)),
    ];
  if (!same(documentOf(current), delta.proposedChanges[0].before))
    reject("변경 전 값이 현재 정책과 다름");
  const { removal } = delta;
  if (
    removal.basis === "REPLACED" &&
    !rest.some((item) => idOf(item) === removal.replacedBy)
  )
    reject(`대체 대상이 현재 정책에 없음: ${removal.replacedBy}`);
  return rest;
}

/** 바뀐 규정이 판정 엔진과 근거 조건을 지키는지 본다. */
function checkRegulation(
  regulation: CurrentRegulation,
  previous: CurrentRegulation | undefined,
  delta: RegulationDeltaV3,
  policy: CurrentPolicySnapshot
) {
  const parsed = currentRegulation.safeParse(regulation);
  if (!parsed.success)
    reject(
      `규정 형식 오류: ${parsed.error.issues.map((i) => i.path.join(".")).join(", ")}`
    );
  const { targetType, ingredientGroupName: group } = regulation;
  if (
    regulation.regulationId !== delta.targetId ||
    regulation.countryCode !== delta.jurisdiction ||
    !policy.countries.some((c) => c.countryCode === regulation.countryCode)
  )
    reject("규정 ID나 관할 나라가 수정안과 다름");
  if (
    (targetType === "INGREDIENTS") !==
      (group !== null || regulation.targetIngredientIds.length > 0) ||
    (targetType === "MEDICATION_CLASS") !==
      (regulation.targetMedicationClass !== null) ||
    (targetType === "DESTINATION_CLASS") !==
      (regulation.targetDestinationClass !== null)
  )
    reject("적용 대상 유형과 대상 값이 맞지 않음");
  const handler = ruleHandlerFor(regulation.ruleType);
  if (
    !handler?.acceptedTargets.includes(targetType) ||
    !handler.parameterSchema.safeParse(regulation.parameters).success
  )
    reject(
      `판정 엔진이 지원하지 않는 규칙 유형·대상·파라미터: ${regulation.ruleType}`
    );
  const cited = [...(previous?.evidence ?? []), ...regulation.evidence];
  if (!delta.evidence.some((e) => cited.some((c) => c.sourceId === e.sourceId)))
    reject("수정안의 근거가 대상 규정의 출처가 아님");
  for (const evidence of regulation.evidence) {
    if (!policy.sources.some((source) => source.id === evidence.sourceId))
      reject(`현재 정책에 없는 출처: ${evidence.sourceId}`);
    if (previous?.evidence.some((item) => same(item, evidence))) continue;
    const quote = normalizeQuote(evidence.quote ?? "");
    const backed = delta.evidence.some(
      (item) =>
        item.sourceId === evidence.sourceId &&
        item.snapshotSha256 === evidence.sourceSha256 &&
        // 새 근거는 인용문이 있어야 발췌와 대조할 수 있다.
        quote !== "" &&
        normalizeQuote(item.excerpt).includes(quote)
    );
    if (!backed)
      reject(`수정안의 근거와 맞지 않는 규정 근거: ${evidence.sourceId}`);
  }
}

function apply(
  policy: CurrentPolicySnapshot,
  delta: RegulationDeltaV3
): CurrentPolicySnapshot {
  const base = toCurrentPolicySnapshot(policy);
  if (delta.baseStateHash !== base.stateHash)
    reject("상태 해시가 현재 정책과 다름");
  let { regulations, groups } = base;
  if (delta.targetKind === "REGULATION") {
    const previous = regulations.find((r) => r.regulationId === delta.targetId);
    if (previous && previous.countryCode !== delta.jurisdiction)
      reject("규정의 관할 나라가 수정안과 다름");
    regulations = changedItems(
      regulations,
      delta,
      (r) => r.regulationId,
      (r) => r,
      (document) => document as CurrentRegulation
    );
    const next = regulations.find((r) => r.regulationId === delta.targetId);
    if (next) {
      if (
        next.ingredientGroupName !== null &&
        delta.op === "UPDATE" &&
        delta.proposedChanges.some((c) => c.path === "/targetIngredientIds")
      )
        reject("성분군을 쓰는 규정의 대상 성분은 성분군에서 바꿈");
      checkRegulation(next, previous, delta, base);
    } else if (previous) {
      // 삭제도 대상 규정의 출처를 근거로 해야 한다.
      if (
        !delta.evidence.some((e) =>
          previous.evidence.some((c) => c.sourceId === e.sourceId)
        )
      )
        reject("수정안의 근거가 대상 규정의 출처가 아님");
      const replacedBy =
        delta.op === "REMOVE" && delta.removal.basis === "REPLACED"
          ? delta.removal.replacedBy
          : null;
      if (
        replacedBy !== null &&
        !regulations.some(
          (r) =>
            r.regulationId === replacedBy &&
            r.countryCode === delta.jurisdiction
        )
      )
        reject("대체 규정이 같은 나라의 규정이 아님");
    }
  } else {
    // 성분군은 나라에 속하지 않으므로, 쓰는 규정이 있으면 그 나라 중 하나여야 한다.
    const users = regulations.filter(
      (r) => r.ingredientGroupName === delta.targetId
    );
    if (
      !(users.length ? users : base.countries).some(
        (item) => item.countryCode === delta.jurisdiction
      )
    )
      reject("성분군의 관할 나라가 수정안과 다름");
    groups = changedItems(
      groups,
      delta,
      (g) => g.name,
      ({ ingredients }) => ({ ingredients }),
      (document) => ({
        name: delta.targetId,
        ...(document as { ingredients: string[] }),
      })
    );
    const members = groups.find((g) => g.name === delta.targetId)?.ingredients;
    if (
      members &&
      (members.length === 0 ||
        members.some((m) => typeof m !== "string" || !m.trim()) ||
        new Set(members).size !== members.length)
    )
      reject("성분군 구성원이 비었거나 중복됨");
  }
  // 없는 성분군을 가리키는 규정은 여기서 거절된다.
  const next = toCurrentPolicySnapshot({ ...base, regulations, groups });
  if (next.stateHash === base.stateHash) reject("바뀌는 것이 없음");
  return next;
}

export function applyPolicyDelta(
  policy: CurrentPolicySnapshot,
  delta: RegulationDeltaV3
):
  | { ok: true; policy: CurrentPolicySnapshot }
  | { ok: false; errors: string[] } {
  try {
    return { ok: true, policy: apply(policy, delta) };
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return { ok: false, errors: [error.message] };
  }
}

/**
 * 검토 품목 하나하나를 그 나라 목적지로 판정한다. 판정 API와 같은 `assessSelection`이다.
 * shortcut: 반입 수량과 추가 질문의 답 없이 판정한다. 수량 기준의 차이까지 보려면 대표 입력을 받는다.
 */
export function assessCurrentPolicy(
  policy: CurrentPolicySnapshot,
  destination: string
) {
  const country = policy.countries.find((c) => c.countryCode === destination);
  const sources = new Map(policy.sources.map((source) => [source.id, source]));
  const rules = policy.regulations
    .filter((r) => r.countryCode === destination && r.direction === "IMPORT")
    .map(({ regulationId, evidence, ...regulation }) => {
      const view: RuleView = {
        ...regulation,
        id: regulationId,
        evidence: evidence.map((item) => ({
          ...item,
          url: sources.get(item.sourceId)!.url,
          authority: sources.get(item.sourceId)!.authority,
        })),
      };
      return toAssessmentRule(view, policy.reviewedOn);
    });
  return policy.medications.map(({ medicationId, data }) => {
    const [medication] = assessSelection([
      {
        input: { medicationId },
        data: {
          ...data,
          destinationClass: destinationClassFor(
            data.destinationClasses,
            destination
          ),
          policyVersion: policy.stateHash,
          policyCommitSha: policy.stateHash,
          reviewedOn: policy.reviewedOn,
          rules,
          coverage: country?.coverage ?? {},
          ingredientClassificationList: country?.classifications ?? null,
        },
      },
    ]).medications;
    return {
      medicationId,
      status: medication!.status,
      rules: Object.fromEntries(
        medication!.rules.map(({ id, status }) => [id, status])
      ),
    };
  });
}

/** 판정이 달라지는 품목. 성분군은 여러 나라의 규정이 함께 쓰므로 모든 나라를 비교한다. */
export function changedAssessments(
  before: CurrentPolicySnapshot,
  after: CurrentPolicySnapshot
) {
  // 정책 갱신은 품목을 바꾸지 않으므로 전후의 품목 순서가 같다.
  return before.countries.flatMap(({ countryCode }) => {
    const previous = assessCurrentPolicy(before, countryCode);
    return assessCurrentPolicy(after, countryCode).flatMap((item, index) =>
      canonicalJson(item) === canonicalJson(previous[index])
        ? []
        : [
            {
              countryCode,
              medicationId: item.medicationId,
              before: previous[index],
              after: item,
            },
          ]
    );
  });
}
