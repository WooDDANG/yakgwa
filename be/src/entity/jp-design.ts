import { z } from "zod";

/**
 * 일본 판정 설계·검수 기록(#460, ADR-0017)의 정책 원본 형식. `data/policies/jp-reference/<테이블 이름>.json`이
 * 일본 참조 데이터(#458)와 같은 모양(`{ "rows": [...] }`)이고 같은 묶음으로 적재된다. 열 이름과 키는
 * yakgwa_docs의 규칙 DB(`jp_rules.sqlite`)와 같다. 판정 엔진은 이 기록을 읽지 않는다. patcher와 검수가
 * "어떤 결정이 어떤 규칙을 묶는지", "초안이 어디로 갔는지"를 볼 때 쓴다.
 */

const str = z.string();
const text = z.string().nullable();
const int = z.number().int();
const intOrNull = int.nullable();
/** DB의 0/1 열(불리언) */
const flag = z.union([z.literal(0), z.literal(1)]);
/** DB에서는 문자열이지만 안에 든 것이 JSON인 열(문서다) */
const json = z.json().refine((value) => value !== null, {
  message: "null일 수 없음",
});
const jsonOrNull = z.json().nullable();

export const jpDesignRows = {
  evaluation_stages: z.strictObject({
    stage: str.min(1),
    seq: int,
    description_ko: str,
  }),
  verdict_vocabulary: z.strictObject({
    verdict: str.min(1),
    description_ko: str,
  }),
  verdict_precedence: z.strictObject({
    verdict: str.min(1),
    precedence: int,
    description_ko: str,
    new_in_engine: flag,
  }),
  verdict_engine_mapping: z.strictObject({
    verdict: str.min(1),
    engine_status: str.min(1),
    required_procedure: text,
    note_ko: text,
  }),
  canonical_logic_types: z.strictObject({
    canonical_id: str.min(1),
    stage: str.min(1),
    eval_order: int,
    name_ko: str,
    description_ko: str,
    inputs_json: json,
    outcomes_json: json,
    existing_engine_rule_type: text,
    engine_support: z.enum(["supported", "partial", "missing"]),
    engine_gap_ko: text,
    engine_plan: str.min(1),
    engine_plan_note_ko: text,
  }),
  decisions: z.strictObject({
    decision_id: z.string().regex(/^D\d+$/),
    title_ko: str,
    decision: str,
    rationale_ko: str,
    /** 1이면 원문에 명시가 없어 정책으로 정한 것이라 patcher가 자동으로 고치지 않는다 */
    is_interpretation: flag,
    question_ids_json: json,
    canonical_ids_json: json,
    parameters_json: json,
    decided_at: str,
    decided_by: str,
  }),
  draft_logic_types: z.strictObject({
    logic_type_id: str.min(1),
    name_ko: str,
    description_ko: str,
    applies_when: text,
    inputs_json: json,
    evaluation_steps_json: json,
    possible_verdicts_json: json,
    domains: text,
    variants_json: jsonOrNull,
  }),
  draft_logic_type_basis: z.strictObject({
    logic_type_id: str.min(1),
    basis_id: str.min(1),
  }),
  draft_logic_type_canonical_map: z.strictObject({
    logic_type_id: str.min(1),
    canonical_id: str.min(1),
    role: text,
  }),
  draft_rules: z.strictObject({
    rule_id: str.min(1),
    domain: text,
    logic_type_id: str.min(1),
    target_kind: text,
    target_ref: text,
    target_note: text,
    parameters_json: jsonOrNull,
    verdict: str.min(1),
    verdict_otherwise: text,
    documents_required_json: jsonOrNull,
    priority_note: text,
    effective_from: text,
    confidence: text,
    notes_ko: text,
    verified: flag,
    basis_verified: flag.nullable(),
    strongest_authority: text,
  }),
  draft_rule_basis: z.strictObject({
    rule_id: str.min(1),
    basis_id: str.min(1),
    role: str.min(1),
  }),
  draft_rule_exceptions: z.strictObject({
    rule_id: str.min(1),
    seq: int,
    description_ko: text,
    basis_ids_json: jsonOrNull,
  }),
  draft_decision_rules: z.strictObject({
    decision_id: str.min(1),
    rule_id: str.min(1),
  }),
  draft_rule_parameter_overrides: z.strictObject({
    rule_id: str.min(1),
    decision_id: str.min(1),
    parameters_json: jsonOrNull,
  }),
  curated_rules: z.strictObject({
    rule_id: str.min(1),
    canonical_id: str.min(1),
    scope: z.enum(["in_scope", "out_of_scope"]),
    release_scope: z.enum(["release", "deferred_D21", "out_of_scope"]),
    title_ko: text,
    summary_ko: text,
    target_kind: text,
    target_product_class: text,
    verdict: str.min(1),
    verdict_otherwise: text,
    parameters_json: jsonOrNull,
    required_procedure_json: jsonOrNull,
    user_notice_ko: text,
    confidence: z.enum(["high", "medium", "low"]).nullable(),
    review_outcome: text,
    review_status: text,
    review_notes: text,
  }),
  curated_rule_decisions: z.strictObject({
    rule_id: str.min(1),
    decision_id: str.min(1),
  }),
  curated_rule_merges: z.strictObject({
    rule_id: str.min(1),
    draft_rule_id: str.min(1),
  }),
  curated_dropped: z.strictObject({
    draft_rule_id: str.min(1),
    reason: text,
    moved_to: text,
  }),
  curated_open_items: z.strictObject({
    item_id: int,
    rule_id: text,
    question_ko: str,
  }),
  open_questions: z.strictObject({
    id: int,
    domain: text,
    question_ko: str,
    why_it_matters_ko: text,
    related_rule_ids_json: jsonOrNull,
    status: text,
    decision_id: text,
    resolution_ko: text,
  }),
  data_requirements: z.strictObject({
    requirement_id: int,
    domain: text,
    field: str,
    why: text,
    logic_type_ids_json: jsonOrNull,
  }),
  table_provenance: z.strictObject({
    table_name: str.min(1),
    kind: str.min(1),
    verification: text,
    status: str.min(1),
    note_ko: text,
  }),
  /**
   * ChEMBL INN·ATC 후보. 모두 미검증(`verified` 0)이라 판정에 쓰지 않는다. ChEMBL은 CC BY-SA 3.0이라
   * ChEMBL ID와 릴리스(`chembl_release`, 내보낼 때 더한 열)를 함께 표기한다.
   */
  substance_chembl_candidates: z.strictObject({
    candidate_id: int,
    substance_id: intOrNull,
    ncd_limit_id: intOrNull,
    query: text,
    match_type: text,
    n_hits: intOrNull,
    chembl_id: text,
    pref_name: text,
    inn: text,
    atc: text,
    max_phase: text,
    verified: z.literal(0),
    chembl_release: str.min(1),
  }),
} as const;

export type JpDesignTable = keyof typeof jpDesignRows;
export type JpDesignTables = {
  [T in JpDesignTable]: z.infer<(typeof jpDesignRows)[T]>[];
};

/** 테이블의 기본 키 열 */
export const jpDesignPrimaryKeys: { [T in JpDesignTable]: string[] } = {
  evaluation_stages: ["stage"],
  verdict_vocabulary: ["verdict"],
  verdict_precedence: ["verdict"],
  verdict_engine_mapping: ["verdict"],
  canonical_logic_types: ["canonical_id"],
  decisions: ["decision_id"],
  draft_logic_types: ["logic_type_id"],
  draft_logic_type_basis: ["logic_type_id", "basis_id"],
  draft_logic_type_canonical_map: ["logic_type_id", "canonical_id"],
  draft_rules: ["rule_id"],
  draft_rule_basis: ["rule_id", "basis_id", "role"],
  draft_rule_exceptions: ["rule_id", "seq"],
  draft_decision_rules: ["decision_id", "rule_id"],
  draft_rule_parameter_overrides: ["rule_id", "decision_id"],
  curated_rules: ["rule_id"],
  curated_rule_decisions: ["rule_id", "decision_id"],
  curated_rule_merges: ["rule_id", "draft_rule_id"],
  curated_dropped: ["draft_rule_id"],
  curated_open_items: ["item_id"],
  open_questions: ["id"],
  data_requirements: ["requirement_id"],
  table_provenance: ["table_name"],
  substance_chembl_candidates: ["candidate_id"],
};

/** 외래 키: [자식 테이블, 자식 열, 부모 테이블, 부모 열]. 부모는 일본 참조 데이터 테이블일 수도 있다. */
export const jpDesignForeignKeys: [
  JpDesignTable,
  string[],
  string,
  string[],
][] = [
  ["verdict_precedence", ["verdict"], "verdict_vocabulary", ["verdict"]],
  ["verdict_engine_mapping", ["verdict"], "verdict_vocabulary", ["verdict"]],
  ["canonical_logic_types", ["stage"], "evaluation_stages", ["stage"]],
  [
    "draft_logic_type_basis",
    ["logic_type_id"],
    "draft_logic_types",
    ["logic_type_id"],
  ],
  ["draft_logic_type_basis", ["basis_id"], "legal_basis", ["basis_id"]],
  [
    "draft_logic_type_canonical_map",
    ["logic_type_id"],
    "draft_logic_types",
    ["logic_type_id"],
  ],
  [
    "draft_logic_type_canonical_map",
    ["canonical_id"],
    "canonical_logic_types",
    ["canonical_id"],
  ],
  ["draft_rules", ["logic_type_id"], "draft_logic_types", ["logic_type_id"]],
  ["draft_rule_basis", ["rule_id"], "draft_rules", ["rule_id"]],
  ["draft_rule_basis", ["basis_id"], "legal_basis", ["basis_id"]],
  ["draft_rule_exceptions", ["rule_id"], "draft_rules", ["rule_id"]],
  ["draft_decision_rules", ["decision_id"], "decisions", ["decision_id"]],
  ["draft_decision_rules", ["rule_id"], "draft_rules", ["rule_id"]],
  ["draft_rule_parameter_overrides", ["rule_id"], "draft_rules", ["rule_id"]],
  [
    "draft_rule_parameter_overrides",
    ["decision_id"],
    "decisions",
    ["decision_id"],
  ],
  [
    "curated_rules",
    ["canonical_id"],
    "canonical_logic_types",
    ["canonical_id"],
  ],
  ["curated_rules", ["verdict"], "verdict_vocabulary", ["verdict"]],
  ["curated_rules", ["verdict_otherwise"], "verdict_vocabulary", ["verdict"]],
  ["curated_rule_decisions", ["rule_id"], "curated_rules", ["rule_id"]],
  ["curated_rule_decisions", ["decision_id"], "decisions", ["decision_id"]],
  ["curated_rule_merges", ["rule_id"], "curated_rules", ["rule_id"]],
  ["curated_rule_merges", ["draft_rule_id"], "draft_rules", ["rule_id"]],
  ["curated_dropped", ["draft_rule_id"], "draft_rules", ["rule_id"]],
  ["curated_open_items", ["rule_id"], "curated_rules", ["rule_id"]],
  ["open_questions", ["decision_id"], "decisions", ["decision_id"]],
  [
    "substance_chembl_candidates",
    ["substance_id"],
    "substances",
    ["substance_id"],
  ],
  [
    "substance_chembl_candidates",
    ["ncd_limit_id"],
    "psychotropic_carry_limits_ncd",
    ["limit_id"],
  ],
];

/** 초안 규칙이 간 곳 */
export type DraftPlace = "curated" | "merged" | "dropped";

/**
 * 초안 규칙마다 확정 규칙으로 남음(`curated`)·다른 규칙에 흡수됨(`merged`)·삭제됨(`dropped`) 중 어디에
 * 있는지 센다. 초안에 없는 ID를 가리키는 흡수·삭제 행은 외래 키 검사가 따로 잡는다.
 */
export function draftPlaces(design: JpDesignTables) {
  const places = new Map<string, DraftPlace[]>(
    design.draft_rules.map((draft) => [draft.rule_id, []])
  );
  const put = (draftId: string, place: DraftPlace) =>
    places.get(draftId)?.push(place);
  for (const rule of design.curated_rules) put(rule.rule_id, "curated");
  for (const merge of design.curated_rule_merges)
    put(merge.draft_rule_id, "merged");
  for (const dropped of design.curated_dropped)
    put(dropped.draft_rule_id, "dropped");
  return places;
}

/** 설계·검수 기록의 교차 검사(기본 키·외래 키는 참조 데이터 검사가 함께 한다). 문제는 문장으로 돌려준다. */
export function jpDesignProblems(design: JpDesignTables) {
  const problems: string[] = [];
  // 초안 71개는 각각 확정 규칙·흡수·삭제 중 정확히 한 곳에만 있다.
  for (const [draftId, where] of draftPlaces(design)) {
    if (where.length !== 1)
      problems.push(
        `초안 규칙 ${draftId}가 ${where.length === 0 ? "확정 규칙·흡수·삭제 어디에도 없음" : `여러 곳에 있음(${where.join(", ")})`}`
      );
  }
  for (const row of design.substance_chembl_candidates) {
    if ((row.substance_id === null) === (row.ncd_limit_id === null))
      problems.push(
        `substance_chembl_candidates ${row.candidate_id}: substance_id와 ncd_limit_id 중 하나만 있어야 함`
      );
  }
  return problems;
}

/** 해석에 기댄 결정과 그에 묶인 확정 규칙 */
export interface InterpretationBinding {
  ruleId: string;
  decisionIds: string[];
}

/** (규칙, 결정) 연결을 규칙 ID 순의 규칙별 결정 목록으로 묶는다. */
export function bindingsByRule(
  links: { ruleId: string; decisionId: string }[]
): InterpretationBinding[] {
  const byRule = new Map<string, string[]>();
  for (const { ruleId, decisionId } of links)
    byRule.set(ruleId, [...(byRule.get(ruleId) ?? []), decisionId]);
  return [...byRule]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([ruleId, decisionIds]) => ({
      ruleId,
      decisionIds: decisionIds.sort(),
    }));
}

/**
 * 해석에 기댄 결정(`is_interpretation = 1`)에 묶인 확정 규칙을 규칙 ID 순으로 돌려준다. patcher는 이 규칙을
 * 자동으로 고치지 않고 사람 확인으로 넘긴다. 정책 원본(JSON)에서 읽는 경로이고, MySQL 경로는
 * `findInterpretationBoundRules`(repositories/jp-reference)이며 둘의 결과가 같다.
 */
export function interpretationBoundRules(
  design: Pick<JpDesignTables, "decisions" | "curated_rule_decisions">
): InterpretationBinding[] {
  const interpretation = new Set(
    design.decisions
      .filter((decision) => decision.is_interpretation === 1)
      .map((decision) => decision.decision_id)
  );
  return bindingsByRule(
    design.curated_rule_decisions
      .filter((link) => interpretation.has(link.decision_id))
      .map((link) => ({ ruleId: link.rule_id, decisionId: link.decision_id }))
  );
}
